import * as FLAGS from "country-flag-icons/string/3x2";

/**
 * Every country's flag as a standalone SVG 3 by 2, about 180 KB together: only for a screen that loads by itself, else
 * `flags.ts`. Drawn and never an emoji, which Windows shows as two letters. Null for a code that has none.
 */
export const anyFlagSvg = (country: string | null | undefined): string | null =>
  (country && (FLAGS as Record<string, string>)[country]) || null;

/** The same as an `<img>`'s address. */
export function anyFlagUrl(country: string | null | undefined): string | null {
  const svg = anyFlagSvg(country);
  return svg && `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
