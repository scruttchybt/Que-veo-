import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { z } from "zod";
import { recommend, RefusalError } from "@/lib/recommender";
import { ConfigError, getNetflixRegions } from "@/lib/tmdb";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  region: z.string().regex(/^[A-Z]{2}$/),
  situation: z.string().trim().min(3, "Cuéntame un poco más").max(500, "Máximo 500 caracteres"),
  exclude: z.array(z.number().int().positive()).max(60).default([]),
});

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Petición inválida", 400);
  const { region, situation, exclude } = parsed.data;

  try {
    const regions = await getNetflixRegions();
    const match = regions.find((r) => r.code === region);
    if (!match) return fail("Netflix no está disponible en esa región", 400);

    const result = await recommend({ region, regionName: match.name, situation, exclude });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[recommend]", err);
    if (err instanceof ConfigError) return fail(err.message, 500);
    if (err instanceof RefusalError) return fail(err.message, 422);
    if (err instanceof Anthropic.AuthenticationError) return fail("Falta o no es válida ANTHROPIC_API_KEY", 500);
    if (err instanceof Anthropic.RateLimitError) return fail("Demasiadas peticiones, espera unos segundos", 429);
    if (err instanceof Anthropic.APIError) return fail("El servicio de IA no está disponible ahora mismo", 502);
    return fail("Algo salió mal al generar las recomendaciones", 500);
  }
}
