# ¿Qué veo? 🍿

Recomienda películas **disponibles en Netflix en tu país** según tu situación ("cita en casa", "con niños", "solo tengo 90 min"...).

## Cómo funciona

1. **Catálogo por región** — TMDB (datos de JustWatch) filtrando por Netflix (`provider 8`) y país: ~240 títulos (populares + mejor valorados). Se cachea en memoria 6 h.
2. **Recomendación** — Claude (`claude-opus-5-5`) recibe el catálogo y tu situación y devuelve 5 películas con salida estructurada (JSON validado con Zod). El catálogo va con *prompt caching* para abaratar peticiones repetidas.
3. **Validación** — se descartan IDs que no estén en el catálogo, repetidos o ya mostrados; después se añaden duración, póster y tráiler desde TMDB.

## Puesta en marcha

```bash
npm install
cp .env.example .env.local   # rellena las claves
npm run dev                  # http://localhost:3000
```

### Claves necesarias

| Variable | Dónde conseguirla |
|---|---|
| `TMDB_READ_TOKEN` (o `TMDB_API_KEY`) | Crea una cuenta gratis en themoviedb.org → Ajustes → API |
| `ANTHROPIC_API_KEY` *(opcional, de pago)* | console.anthropic.com → API Keys |

Las claves solo se usan en el servidor; nunca llegan al navegador.

## Despliegue

[![Desplegar en Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fscruttchybt%2FQue-veo-&env=TMDB_READ_TOKEN,ANTHROPIC_API_KEY&envDescription=Claves%20de%20TMDB%20y%20Anthropic&project-name=que-veo&repository-name=que-veo)

O manualmente: importa el repo en Vercel y añade las variables de entorno. `/api/recommend` tiene `maxDuration = 60`.

## Instalar en el móvil

Abre la URL de Vercel en el teléfono:
- **iPhone (Safari):** Compartir → *Añadir a pantalla de inicio*.
- **Android (Chrome):** menú ⋮ → *Instalar aplicación*.

## Notas

- El enlace "Buscar en Netflix" abre una búsqueda por título (TMDB no expone el ID interno de Netflix).
- La disponibilidad viene de JustWatch y puede tener algún día de retraso respecto al catálogo real.
- **Modo gratuito (por defecto si no hay `ANTHROPIC_API_KEY`)**: recomendador propio sin IA que detecta en tu frase compañía (pareja, niños, amigos), ánimo, géneros y tiempo disponible, y puntúa el catálogo. Coste: 0 €.
- **Modo IA (opcional)**: si defines `ANTHROPIC_API_KEY`, usa Claude (~0,10 € por recomendación). Si la IA falla o no hay saldo, se usa el modo gratuito automáticamente.
