import { NextResponse } from "next/server";
import { ConfigError, getNetflixRegions } from "@/lib/tmdb";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const regions = await getNetflixRegions();
    return NextResponse.json({ regions });
  } catch (err) {
    console.error("[regions]", err);
    const message = err instanceof ConfigError ? err.message : "No se pudieron cargar las regiones";
    return NextResponse.json({ error: message }, { status: err instanceof ConfigError ? 500 : 502 });
  }
}
