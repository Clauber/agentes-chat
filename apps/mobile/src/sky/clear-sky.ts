import { type Cells, put } from "./pixel-sky";

/**
 * What lights a clear sky, in the sky's own cells: the sun over a light page, the moon over a dark one, both in the same
 * room. A digit is one of its tones: 1 the light about it, 2 its face, 3 its shade.
 */
export const LIGHT_ART = {
  sun: [
    ".....1......",
    "..1.....1...",
    "....222.....",
    "...22222..1.",
    "..2222333...",
    "1.2222333...",
    "..2223333.1.",
    "...33333....",
    ".1..333.....",
    "........1...",
    "....1.......",
  ],
  moon: [
    "............",
    "....222.....",
    "..2222......",
    ".2222.......",
    ".2223.....1.",
    "22223.......",
    "22223.......",
    ".22233....2.",
    ".222333.223.",
    "..22233333..",
    "...33333....",
  ],
} as const;
export type SkyLightName = keyof typeof LIGHT_ART;

const LIGHT_TONES: Record<SkyLightName, readonly [string, string, string]> = {
  sun: ["#f3b13f", "#ffc94d", "#f3a62a"],
  moon: ["#8f96c9", "#d9ddff", "#a7adde"],
};

/** How many cells it takes, the sun and the moon alike. */
export const LIGHT_CELLS = { columns: LIGHT_ART.sun[0].length, rows: LIGHT_ART.sun.length } as const;

export function lightCells(name: SkyLightName): Cells {
  const { columns, rows } = LIGHT_CELLS;
  const cells = new Uint8Array(columns * rows * 4);
  LIGHT_ART[name].forEach((row, y) => {
    for (let x = 0; x < columns; x++) {
      const tone = LIGHT_TONES[name][row.charCodeAt(x) - 49];
      if (tone) put(cells, y * columns + x, tone);
    }
  });
  return { columns, cells };
}
