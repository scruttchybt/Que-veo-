import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "¿Qué veo?",
  description: "Recomendaciones de películas disponibles en Netflix en tu país, según tu situación.",
  appleWebApp: { capable: true, title: "¿Qué veo?", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#0b0b10", viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
