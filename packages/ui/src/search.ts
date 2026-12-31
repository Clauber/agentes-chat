/**
 * Lowercase and without accents ("São Paulo" → "sao paulo"): what a search compares. A title keeps a typed "/" as the
 * division slash ∕ (a wiki page "Ata de 05/12"), so either one finds it.
 */
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll("\u2215", "/")
    .toLowerCase();

/** Whether every word of `query` is in `text`, ignoring case and accents ("glm flash" finds "GLM 5.3 Flash"). */
export function matchesWords(text: string, query: string): boolean {
  const hay = fold(text);
  return fold(query)
    .split(/\s+/)
    .every((word) => hay.includes(word));
}
