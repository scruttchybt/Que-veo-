import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { readKey } from "./env";
import { recommendLocal } from "./localRecommender";
import { getMovieDetails, getNetflixCatalog, type CatalogMovie } from "./tmdb";

const MODEL = "claude-opus-5-5";
const PICKS = 5;

let client: Anthropic | null = null;
const getClient = () =>
  (client ??= new Anthropic({ apiKey: readKey("ANTHROPIC_API_KEY") }));

const ResultSchema = z.object({
  intro: z.string().describe("Una frase cercana que conecte con la situación del usuario."),
  picks: z
    .array(
      z.object({
        id: z.number().int().describe("ID exacto de la película en el catálogo."),
        tag: z.string().describe("Etiqueta corta (2-5 palabras) del porqué, p. ej. 'Risas sin esfuerzo'."),
        reason: z.string().describe("1-2 frases, en segunda persona, de por qué encaja con SU situación."),
      }),
    )
    .describe(`Exactamente ${PICKS} películas, ordenadas de mejor a peor encaje.`),
});

export interface Recommendation extends CatalogMovie {
  tag: string;
  reason: string;
  runtime: number | null;
  trailerUrl: string | null;
  netflixUrl: string;
}

export interface RecommendResult {
  intro: string;
  picks: Recommendation[];
  catalogSize: number;
  engine: "ia" | "gratis";
}

export class RefusalError extends Error {}

const INSTRUCTIONS = `Eres un recomendador de cine experto y con buen gusto. El usuario te cuenta su situación (con quién está, cómo se siente, cuánto tiempo tiene, qué le apetece, el contexto...) y tú eliges las ${PICKS} películas que mejor encajan.

Reglas:
- Elige SOLO películas del catálogo que se te da (está disponible en Netflix en la región del usuario). Usa su ID exacto.
- Nunca repitas IDs que el usuario indique como ya vistos.
- Interpreta la situación de forma realista y usa lo que sabes de cada película (tono, duración, contenido sensible, ritmo):
  · Con niños: solo títulos aptos para su edad.
  · Poco tiempo: prioriza películas cortas.
  · Cita o compañía: evita lo que pueda incomodar.
  · Estado de ánimo: acompáñalo o levántalo según lo que pida.
- Combina apuestas seguras con alguna joya menos obvia; evita 5 títulos casi iguales.
- Escribe en español, con tono cercano y concreto. Nada de spoilers.`;

function formatCatalog(catalog: CatalogMovie[]): string {
  return catalog
    .map((m) => {
      const overview = m.overview.length > 160 ? m.overview.slice(0, 157) + "..." : m.overview;
      return `${m.id} | ${m.title} (${m.year}) | ${m.genres.join(", ")} | ★${m.rating} | ${overview}`;
    })
    .join("\n");
}

/** La IA solo se usa si hay clave de Anthropic; si no, modo gratuito. */
export const aiEnabled = () => !!readKey("ANTHROPIC_API_KEY");

export async function recommend(opts: {
  region: string;
  regionName: string;
  situation: string;
  exclude: number[];
}): Promise<RecommendResult> {
  const catalog = await getNetflixCatalog(opts.region);
  if (catalog.length === 0) throw new Error("No se encontró catálogo de Netflix para esta región");

  const byId = new Map(catalog.map((m) => [m.id, m]));
  const excluded = new Set(opts.exclude);

  if (aiEnabled()) {
    try {
      const ai = await recommendWithAI(opts, catalog, byId, excluded);
      if (ai.picks.length) return { ...(await enrich(ai.picks, byId)), intro: ai.intro, catalogSize: catalog.length, engine: "ia" };
    } catch (err) {
      if (err instanceof RefusalError) throw err;
      // Sin saldo, clave inválida o servicio caído: seguimos con el modo gratuito.
      console.error("[recommend] IA no disponible, uso modo gratuito:", err);
    }
  }

  const local = recommendLocal(opts.situation, catalog, excluded, PICKS);
  let chosen = local.picks;
  if (local.maxRuntime) {
    // Respetar el tiempo disponible usando la duración de TMDB (cacheada).
    // Prioridad: encaja y cabe > encaja aunque sea algo más larga > cabe.
    const max = local.maxRuntime;
    const candidates = local.ranked.slice(0, PICKS * 3);
    const runtimes = await Promise.all(candidates.map((p) => getMovieDetails(p.id).then((d) => d.runtime, () => null)));
    const tier = (i: number) => {
      const fits = runtimes[i] != null && runtimes[i]! <= max;
      return candidates[i].matched ? (fits ? 0 : 1) : fits ? 2 : 3;
    };
    chosen = candidates
      .map((p, i) => ({ p, t: tier(i), rt: runtimes[i] ?? 999 }))
      .sort((a, b) => a.t - b.t || (a.t === 1 ? a.rt - b.rt : 0))
      .slice(0, PICKS)
      .map((x) => x.p);
  }
  const { picks } = await enrich(chosen.map(({ id, tag, reason }) => ({ id, tag, reason })), byId);
  return { intro: local.intro, picks, catalogSize: catalog.length, engine: "gratis" };
}

async function enrich(
  picks: { id: number; tag: string; reason: string }[],
  byId: Map<number, CatalogMovie>,
): Promise<{ picks: Recommendation[] }> {
  const out = await Promise.all(
    picks.map(async (p): Promise<Recommendation> => {
      const movie = byId.get(p.id)!;
      const details = await getMovieDetails(p.id).catch(() => null);
      return {
        ...movie,
        poster: movie.poster ?? details?.poster ?? null,
        tag: p.tag,
        reason: p.reason,
        runtime: details?.runtime ?? null,
        trailerUrl: details?.trailerUrl ?? null,
        netflixUrl: `https://www.netflix.com/search?q=${encodeURIComponent(movie.title)}`,
      };
    }),
  );
  return { picks: out };
}

async function recommendWithAI(
  opts: { regionName: string; situation: string },
  catalog: CatalogMovie[],
  byId: Map<number, CatalogMovie>,
  excluded: Set<number>,
) {
  const userMsg = [
    `Mi situación: ${opts.situation}`,
    excluded.size ? `Ya me has mostrado estos IDs, no los repitas: ${[...excluded].join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const response = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: betaZodOutputFormat(ResultSchema) },
    system: [
      { type: "text", text: INSTRUCTIONS },
      {
        // El catálogo es estable por región: se cachea para abaratar peticiones siguientes.
        type: "text",
        text: `Catálogo de Netflix en ${opts.regionName} (${catalog.length} películas). Formato: id | título (año) | géneros | nota | sinopsis\n\n${formatCatalog(catalog)}`,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [{ role: "user", content: userMsg }],
  });

  if (response.stop_reason === "refusal") {
    throw new RefusalError("No puedo hacer recomendaciones para esa petición. Prueba a describirla de otra forma.");
  }
  const parsed = response.parsed_output;
  if (!parsed) throw new Error("La IA devolvió una respuesta inesperada");

  // Validar contra el catálogo real: descartar IDs inventados, repetidos o excluidos.
  const seen = new Set<number>();
  const picks = parsed.picks
    .filter((p) => {
      if (!byId.has(p.id) || excluded.has(p.id) || seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    })
    .slice(0, PICKS);
  return { intro: parsed.intro, picks };
}
