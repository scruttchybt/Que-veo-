import "server-only";

/** ID de Netflix en TMDB/JustWatch. */
export const NETFLIX_PROVIDER_ID = 8;

const BASE_URL = process.env.TMDB_BASE_URL ?? "https://api.themoviedb.org/3";
const IMG_BASE = "https://image.tmdb.org/t/p";
const LANG = "es-ES";

export class ConfigError extends Error {}

export interface CatalogMovie {
  id: number;
  title: string;
  year: string;
  genres: string[];
  rating: number;
  overview: string;
  poster: string | null;
}

export interface MovieDetails {
  runtime: number | null;
  poster: string | null;
  trailerUrl: string | null;
  tagline: string | null;
}

export interface Region {
  code: string;
  name: string;
}

// ---------- HTTP ----------

async function tmdb<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
  // Quitar espacios/saltos de línea que se cuelan al copiar y pegar la clave.
  const token = process.env.TMDB_READ_TOKEN?.replace(/\s+/g, "");
  const apiKey = process.env.TMDB_API_KEY?.replace(/\s+/g, "");
  if (!token && !apiKey) {
    throw new ConfigError("Falta TMDB_READ_TOKEN o TMDB_API_KEY en el archivo .env.local");
  }

  const url = new URL(BASE_URL + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  if (!token && apiKey) url.searchParams.set("api_key", apiKey);

  let res: Response;
  try {
    res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}`, Accept: "application/json" } : { Accept: "application/json" },
    cache: "no-store", // cacheamos nosotros en memoria
    signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`No se pudo conectar con TMDB (${cause}). Revisa que el token no tenga caracteres raros.`);
  }
  if (res.status === 401) throw new ConfigError("TMDB rechaza el token (401): revisa TMDB_READ_TOKEN en Vercel");
  if (!res.ok) throw new ConfigError(`TMDB respondió con error ${res.status} en ${path}`);
  return res.json() as Promise<T>;
}

// ---------- Caché en memoria con deduplicación de peticiones en vuelo ----------

const cache = new Map<string, { expires: number; value: Promise<unknown> }>();

function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as Promise<T>;
  const value = load().catch((err) => {
    cache.delete(key); // no cachear errores
    throw err;
  });
  cache.set(key, { expires: Date.now() + ttlMs, value });
  return value;
}

const HOUR = 3_600_000;

// ---------- Regiones donde está Netflix ----------

interface ProvidersResponse {
  results: { provider_id: number; display_priorities: Record<string, number> }[];
}
interface RegionsResponse {
  results: { iso_3166_1: string; native_name: string; english_name: string }[];
}

export function getNetflixRegions(): Promise<Region[]> {
  return cached("regions", 24 * HOUR, async () => {
    const [providers, regions] = await Promise.all([
      tmdb<ProvidersResponse>("/watch/providers/movie", { language: LANG }),
      tmdb<RegionsResponse>("/watch/providers/regions", { language: LANG }),
    ]);
    const netflix = providers.results.find((p) => p.provider_id === NETFLIX_PROVIDER_ID);
    const available = new Set(Object.keys(netflix?.display_priorities ?? {}));
    return regions.results
      .filter((r) => available.has(r.iso_3166_1))
      .map((r) => ({ code: r.iso_3166_1, name: r.native_name || r.english_name }))
      .sort((a, b) => a.name.localeCompare(b.name, "es"));
  });
}

// ---------- Catálogo de Netflix por región ----------

interface DiscoverResponse {
  results: {
    id: number;
    title: string;
    release_date?: string;
    genre_ids: number[];
    vote_average: number;
    overview: string;
    poster_path: string | null;
  }[];
}
interface GenresResponse {
  genres: { id: number; name: string }[];
}

const POPULAR_PAGES = 8; // ~160 títulos populares
const TOP_RATED_PAGES = 4; // ~80 títulos bien valorados

export function getNetflixCatalog(region: string): Promise<CatalogMovie[]> {
  return cached(`catalog:${region}`, 6 * HOUR, async () => {
    const base = {
      language: LANG,
      watch_region: region,
      with_watch_providers: NETFLIX_PROVIDER_ID,
      with_watch_monetization_types: "flatrate",
      include_adult: "false",
    };
    const pages = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

    const [genres, ...lists] = await Promise.all([
      tmdb<GenresResponse>("/genre/movie/list", { language: LANG }),
      ...pages(POPULAR_PAGES).map((page) =>
        tmdb<DiscoverResponse>("/discover/movie", { ...base, sort_by: "popularity.desc", page }),
      ),
      ...pages(TOP_RATED_PAGES).map((page) =>
        tmdb<DiscoverResponse>("/discover/movie", {
          ...base,
          sort_by: "vote_average.desc",
          "vote_count.gte": 500,
          page,
        }),
      ),
    ]);

    const genreName = new Map(genres.genres.map((g) => [g.id, g.name]));
    const byId = new Map<number, CatalogMovie>();
    for (const list of lists) {
      for (const m of list.results) {
        if (byId.has(m.id)) continue;
        byId.set(m.id, {
          id: m.id,
          title: m.title,
          year: m.release_date?.slice(0, 4) ?? "",
          genres: m.genre_ids.map((id) => genreName.get(id)).filter((g): g is string => !!g),
          rating: Math.round(m.vote_average * 10) / 10,
          overview: m.overview,
          poster: m.poster_path ? `${IMG_BASE}/w500${m.poster_path}` : null,
        });
      }
    }
    return [...byId.values()];
  });
}

// ---------- Detalles (duración, tráiler) ----------

interface DetailsResponse {
  runtime: number | null;
  tagline: string | null;
  poster_path: string | null;
  videos?: { results: { site: string; type: string; key: string; official: boolean }[] };
}

export function getMovieDetails(id: number): Promise<MovieDetails> {
  return cached(`details:${id}`, 24 * HOUR, async () => {
    const d = await tmdb<DetailsResponse>(`/movie/${id}`, {
      language: LANG,
      append_to_response: "videos",
      include_video_language: "es,en,null",
    });
    const trailers = (d.videos?.results ?? []).filter((v) => v.site === "YouTube" && v.type === "Trailer");
    const trailer = trailers.find((v) => v.official) ?? trailers[0];
    return {
      runtime: d.runtime || null,
      tagline: d.tagline || null,
      poster: d.poster_path ? `${IMG_BASE}/w500${d.poster_path}` : null,
      trailerUrl: trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : null,
    };
  });
}
