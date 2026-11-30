import "server-only";

// Letras cirílicas/griegas idénticas a latinas que se cuelan al copiar en el móvil.
const LOOKALIKES: Record<string, string> = {
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", У: "Y",
  Ѕ: "S", І: "I", Ј: "J", Ԁ: "d", Ԛ: "Q", Ԝ: "W",
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", ѕ: "s", і: "i", ј: "j", һ: "h", ԁ: "d", ԛ: "q", ԝ: "w",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  ο: "o", ν: "v",
};

/**
 * Limpia una clave pegada a mano: normaliza caracteres de ancho completo, cambia
 * letras "gemelas" por las latinas y elimina todo lo que no puede ir en un token.
 */
export function readKey(name: string): string | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const clean = raw
    .normalize("NFKC")
    .replace(/./gsu, (ch) => LOOKALIKES[ch] ?? ch)
    .replace(/[^A-Za-z0-9._\-]/g, "");
  return clean || undefined;
}
