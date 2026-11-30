import "server-only";
import type { CatalogMovie } from "./tmdb";

/**
 * Recomendador gratuito sin IA: detecta señales en el texto del usuario
 * (compañía, ánimo, géneros, tiempo) y puntúa el catálogo por géneros y nota.
 */

export interface LocalPick {
  id: number;
  tag: string;
  reason: string;
  /** Encaja con al menos una señal detectada en la situación. */
  matched: boolean;
}

export interface LocalResult {
  intro: string;
  picks: LocalPick[];
  /** Si el usuario tiene poco tiempo, el llamador filtra por duración. */
  maxRuntime: number | null;
  /** Candidatos extra ordenados, por si hay que descartar por duración. */
  ranked: LocalPick[];
}

interface Signal {
  key: string;
  label: string;
  patterns: RegExp;
  boost: Record<string, number>;
  /** Géneros que se excluyen por completo (p. ej. terror con niños). */
  exclude?: string[];
  /** Si está activa, solo valen películas que encajen con esta señal. */
  required?: boolean;
  intro: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

// Nombres de géneros de TMDB en es-ES (normalizados sin tildes).
const SIGNALS: Signal[] = [
  {
    key: "kids",
    label: "Para toda la familia",
    patterns: /\b(nin[oa]s?|hij[oa]s?|crio|crios|peques?|familia|chiquill|sobrin)/,
    boost: { familia: 5, animacion: 4, aventura: 2, comedia: 1.5, fantasia: 1.5 },
    exclude: ["terror", "crimen", "belica", "suspense", "thriller"],
    required: true,
    intro: "Pensando en los peques, solo títulos aptos para ver en familia.",
  },
  {
    key: "laugh",
    label: "Para reír",
    patterns: /(reir|risa|comedia|divertid|gracios|bajon|triste|animarme|animo|depre)/,
    boost: { comedia: 5, animacion: 1.5, familia: 1, romance: 0.5 },
    intro: "Toca reírse un rato: comedia y buen rollo.",
  },
  {
    key: "romance",
    label: "En pareja",
    patterns: /(pareja|cita|romantic|novi[oa]|mujer|marido|espos[oa]|amor|san valentin)/,
    boost: { romance: 3.5, comedia: 1.5, drama: 1.5 },
    intro: "Plan en pareja: historias para disfrutar juntos.",
  },
  {
    key: "fear",
    label: "Para pasar miedo",
    patterns: /(miedo|terror|susto|gritar|asustar|escalofri)/,
    boost: { terror: 5, suspense: 2.5, misterio: 1.5 },
    intro: "Luces apagadas: terror y suspense para pasarlo mal (del bueno).",
  },
  {
    key: "action",
    label: "Acción",
    patterns: /(accion|adrenalina|tiros|peleas|explosion|persecuc)/,
    boost: { accion: 4.5, aventura: 2, suspense: 1, "ciencia ficcion": 1 },
    intro: "Ritmo alto y adrenalina.",
  },
  {
    key: "tension",
    label: "Tensión",
    patterns: /(tension|intriga|enganch|thriller|suspense|nervios)/,
    boost: { suspense: 4.5, misterio: 3, crimen: 2, accion: 1 },
    intro: "Para estar con el corazón en un puño.",
  },
  {
    key: "drama",
    label: "Drama",
    patterns: /(drama|llorar|emocion|conmover|historia real|basada en hechos)/,
    boost: { drama: 4.5, historia: 1.5, romance: 1 },
    intro: "Historias con peso emocional.",
  },
  {
    key: "think",
    label: "Para pensar",
    patterns: /(pensar|reflexi|profund|inteligente|cerebro|mente|filosof)/,
    boost: { drama: 2, misterio: 2.5, "ciencia ficcion": 3, documental: 2.5 },
    intro: "Películas que se quedan dando vueltas en la cabeza.",
  },
  {
    key: "light",
    label: "Plan ligero",
    patterns: /(ligero|ligera|resaca|relajad|cansad|sin pensar|tranqui|desconectar|sofa|manta)/,
    boost: { comedia: 3, animacion: 2, aventura: 1.5, familia: 1, drama: -2, terror: -3 },
    intro: "Algo fácil de ver, sin complicarse.",
  },
  {
    key: "friends",
    label: "Con amigos",
    patterns: /(amig[oa]s|colegas|grupo|quedada)/,
    boost: { comedia: 2, accion: 1.5, terror: 1.5, aventura: 1 },
    intro: "Para verla en grupo y comentarla.",
  },
  {
    key: "scifi",
    label: "Ciencia ficción",
    patterns: /(ciencia ficcion|espacio|futur|alien|robot)/,
    boost: { "ciencia ficcion": 5, aventura: 1.5 },
    intro: "Mundos y futuros por descubrir.",
  },
  {
    key: "docu",
    label: "Documental",
    patterns: /(documental|aprender algo)/,
    boost: { documental: 5, historia: 1.5 },
    intro: "Para aprender algo mientras ves la tele.",
  },
];

function detectMaxRuntime(text: string): number | null {
  if (/(hora y media|90 ?min)/.test(text)) return 105;
  if (/(una hora|60 ?min|poco tiempo|corta|rapida|rapidito)/.test(text)) return 95;
  if (/(dos horas|2 horas|120 ?min)/.test(text)) return 125;
  const m = text.match(/(\d{2,3}) ?min/);
  return m ? Number(m[1]) + 5 : null;
}

const fmtList = (items: string[]) =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;

export function recommendLocal(situation: string, catalog: CatalogMovie[], exclude: Set<number>, count = 5): LocalResult {
  const text = norm(situation);
  const active = SIGNALS.filter((s) => s.patterns.test(text));
  const excludedGenres = new Set(active.flatMap((s) => s.exclude ?? []));
  const maxRuntime = detectMaxRuntime(text);

  const scored = catalog
    .filter((m) => !exclude.has(m.id))
    .map((m, index) => {
      const genres = m.genres.map(norm);
      if (genres.some((g) => excludedGenres.has(g))) return null;

      let score = 0;
      const matched: Signal[] = [];
      for (const s of active) {
        const gain = genres.reduce((acc, g) => acc + (s.boost[g] ?? 0), 0);
        score += gain;
        if (gain > 1) matched.push(s);
      }
      // Encaja con varias señales a la vez (p. ej. acción + drama): gran bonus.
      if (matched.length >= 2) score += 3 * (matched.length - 1);
      score += (m.rating - 6) * 1.2; // calidad
      score += Math.max(0, 2 - index / 60); // popularidad (el catálogo viene ordenado)
      score += Math.random() * 1.5; // variedad entre peticiones
      if (active.some((s) => s.required && !matched.includes(s))) return null;
      if (active.length && !matched.length) score -= 4;
      return { m, score, matched };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score);

  // Diversidad: no más de 2 con el mismo género principal.
  const perGenre = new Map<string, number>();
  const ranked: LocalPick[] = [];
  for (const { m, matched } of scored) {
    const main = m.genres[0] ?? "otros";
    if ((perGenre.get(main) ?? 0) >= 2 && scored.length > count * 3) continue;
    perGenre.set(main, (perGenre.get(main) ?? 0) + 1);
    ranked.push({ id: m.id, tag: buildTag(matched), reason: buildReason(m, matched), matched: matched.length > 0 });
    if (ranked.length >= count * 3) break;
  }

  const intro = active.length
    ? active
        .slice(0, 2)
        .map((s) => s.intro)
        .join(" ")
    : "Una selección de lo mejor valorado y más popular ahora mismo en Netflix en tu país.";

  return { intro, picks: ranked.slice(0, count), ranked, maxRuntime };
}

function buildTag(matched: Signal[]): string {
  if (matched.length >= 2) return `${matched[0].label} + ${matched[1].label.toLowerCase()}`;
  if (matched.length === 1) return matched[0].label;
  return "Muy valorada";
}

function buildReason(m: CatalogMovie, matched: Signal[]): string {
  const genres = fmtList(m.genres.slice(0, 2).map((g) => g.toLowerCase()));
  const rating = m.rating >= 7.5 ? ` y una nota de ★${m.rating}, de las mejores del catálogo` : m.rating ? ` con ★${m.rating} en TMDB` : "";
  const keys = new Set(matched.map((s) => s.key));

  if (keys.has("kids")) return `Apta para ver en familia: ${genres}${rating}.`;
  const multi = m.genres.length >= 2;
  if (multi && keys.has("romance") && (keys.has("action") || keys.has("drama")) && matched.length >= 2)
    return `Mezcla ${genres}: un punto de encuentro para que os guste a los dos${rating}.`;
  if (multi && matched.length >= 2) return `Combina ${genres}, justo lo que buscas${rating}.`;
  if (matched.length === 1) return `${capitalize(genres)} que encaja con tu plan${rating}.`;
  return `${capitalize(genres)}${rating}.`;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
