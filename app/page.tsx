"use client";

import { useEffect, useRef, useState } from "react";

interface Region {
  code: string;
  name: string;
}

interface Pick {
  id: number;
  title: string;
  year: string;
  genres: string[];
  rating: number;
  poster: string | null;
  tag: string;
  reason: string;
  runtime: number | null;
  trailerUrl: string | null;
  netflixUrl: string;
}

interface Result {
  intro: string;
  picks: Pick[];
  catalogSize: number;
  engine: "ia" | "gratis";
}

const SUGGESTIONS = [
  "Cita en casa, algo romántico pero nada cursi",
  "Domingo de resaca, quiero algo ligero",
  "Noche de peli con niños de 8 años",
  "Solo tengo hora y media y quiero tensión",
  "Estoy de bajón y necesito reírme",
  "Con amigos, terror para pasar miedo juntos",
  "Quiero algo que me haga pensar",
];

const REGION_KEY = "queveo:region";

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

function formatRuntime(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h ${m.toString().padStart(2, "0")} min` : `${m} min`;
}

export default function Home() {
  const [regions, setRegions] = useState<Region[]>([]);
  const [region, setRegion] = useState("");
  const [situation, setSituation] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [shown, setShown] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resultsRef = useRef<HTMLElement>(null);

  // Cargar regiones y preseleccionar la guardada o la del navegador.
  useEffect(() => {
    fetch("/api/regions")
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error);
        const list: Region[] = data.regions;
        setRegions(list);
        const saved = readStorage(REGION_KEY);
        const fromLocale = navigator.language.split("-")[1]?.toUpperCase();
        const pick =
          [saved, fromLocale, "ES", "US"].find((c) => c && list.some((r) => r.code === c)) ?? list[0]?.code ?? "";
        setRegion(pick);
      })
      .catch((e: Error) => setError(e.message || "No se pudieron cargar las regiones"));
  }, []);

  async function ask(more: boolean) {
    if (!region || situation.trim().length < 3 || loading) return;
    setLoading(true);
    setError(null);
    const exclude = more ? shown : [];
    try {
      const res = await fetch("/api/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ region, situation, exclude }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setResult(data);
      setShown([...exclude, ...data.picks.map((p: Pick) => p.id)]);
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (e) {
      setError((e as Error).message || "Algo salió mal");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="wrap">
      <header className="hero">
        <span className="logo" aria-hidden>
          🍿
        </span>
        <h1>¿Qué veo?</h1>
        <p>Cuéntame tu situación y te recomiendo películas que puedes ver ahora mismo en Netflix en tu país.</p>
      </header>

      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          ask(false);
        }}
      >
        <label className="field">
          <span>País</span>
          <select
            value={region}
            onChange={(e) => {
              setRegion(e.target.value);
              writeStorage(REGION_KEY, e.target.value);
              setShown([]);
            }}
            disabled={!regions.length}
          >
            {!regions.length && <option>Cargando…</option>}
            {regions.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>¿En qué situación estás?</span>
          <textarea
            value={situation}
            onChange={(e) => {
              setSituation(e.target.value);
              setShown([]);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ask(false);
            }}
            maxLength={500}
            rows={3}
            placeholder="Ej.: Viernes por la noche con mi pareja, estamos cansados y queremos algo divertido que no dure más de dos horas"
          />
        </label>

        <div className="chips" role="list">
          {SUGGESTIONS.map((s) => (
            <button
              type="button"
              role="listitem"
              key={s}
              className={`chip ${situation === s ? "active" : ""}`}
              onClick={() => {
                setSituation(s);
                setShown([]);
              }}
            >
              {s}
            </button>
          ))}
        </div>

        <button className="cta" type="submit" disabled={loading || !region || situation.trim().length < 3}>
          {loading ? "Buscando…" : "Recomiéndame"}
        </button>
      </form>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section ref={resultsRef} className="results" aria-live="polite" aria-busy={loading}>
        {loading && (
          <div className="grid">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="card skeleton" />
            ))}
          </div>
        )}

        {!loading && result && (
          <>
            <p className="intro">{result.intro}</p>
            <div className="grid">
              {result.picks.map((p, i) => (
                <article key={p.id} className="card" style={{ animationDelay: `${i * 70}ms` }}>
                  <div className="poster">
                    {p.poster ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.poster}
                        alt={`Póster de ${p.title}`}
                        loading="lazy"
                        onError={(e) => e.currentTarget.replaceWith(Object.assign(document.createElement("div"), { className: "noposter", textContent: p.title }))}
                      />
                    ) : (
                      <div className="noposter">{p.title}</div>
                    )}
                    <span className="badge">{p.tag}</span>
                  </div>
                  <div className="body">
                    <h2>{p.title}</h2>
                    <p className="meta">
                      {[p.year, p.runtime ? formatRuntime(p.runtime) : null, p.rating ? `★ ${p.rating}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="genres">{p.genres.slice(0, 3).join(" · ")}</p>
                    <p className="reason">{p.reason}</p>
                    <div className="actions">
                      <a href={p.netflixUrl} target="_blank" rel="noopener noreferrer" className="btn primary">
                        Buscar en Netflix
                      </a>
                      {p.trailerUrl && (
                        <a href={p.trailerUrl} target="_blank" rel="noopener noreferrer" className="btn">
                          Tráiler
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <div className="more">
              <button className="btn" onClick={() => ask(true)} disabled={loading}>
                Dame otras opciones
              </button>
              <small>
                Elegidas entre {result.catalogSize} películas del catálogo de tu país ·{" "}
                {result.engine === "ia" ? "con IA" : "modo gratuito"}
              </small>
            </div>
          </>
        )}
      </section>

      <footer className="foot">
        Datos de disponibilidad: TMDB / JustWatch. Este producto usa la API de TMDB pero no está avalado ni
        certificado por TMDB. No está afiliado a Netflix.
      </footer>
    </main>
  );
}
