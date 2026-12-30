import { darkTones, light } from "./generated";

/**
 * Other companies' marks on our surfaces. A mark with no ground of its own can be the color of what it stands on (a
 * black cat on a dark card), and it may take no plate, ring or shadow, which redraw it. So it is measured, and only what
 * would vanish, the whole mark or a separate part of it, is drawn in the shade its maker would use there; everything
 * else stays exactly as drawn.
 */
export type MarkSurface = "dark" | "light";

/** An address's `on`, or undefined when it names no surface. */
export const markSurface = (on: string | undefined): MarkSurface | undefined =>
  on === "dark" || on === "light" ? on : undefined;

/** Goes up whenever `turnedMark` draws a mark differently: phones and browsers keep a drawn mark by its address. */
const DRAWN = 3;

/** What an icon's address asks for: the picture for this surface. */
export const markQuery = (on: MarkSurface) => `on=${on}&v=${DRAWN}`;

/**
 * Of the surfaces marks stand on in each theme (page, card, bubble, tile), the one nearest to a mark that vanishes. One
 * picture serves every tone of the dark theme, so there it is the lightest tone's.
 */
const GROUND: Record<MarkSurface, string> = { dark: darkTones.graphite.raised2, light: light.sunken };

/** A pixel stands off its surface from this contrast on. */
const STANDS = 1.8;
/** On a light surface a color this vivid stands whatever its contrast: a yellow is plain on white. */
const VIVID = 0.1;
/**
 * The share of a mark's painted area that must stand off. Over 174 sites' icons, those that vanish have none and the
 * next one has 7%.
 */
const SEEN = 0.05;
/** Below this mean chroma a mark is one gray, which its maker also draws in white or in black. */
const GRAY = 0.05;
/** From this chroma on, a spot in a gray mark is an accent in a color of its own. */
const ACCENT = 0.07;
/** Two neighbors this close in color are one part, so a gradient is never cut where it starts to sink. */
const STEP = 0.08;
/** Under this lightness two colors are one black to the eye, however far apart OKLab has them. */
const BLACK = 0.2;
/** A part this small, of all that is painted, is a speck: it isn't moved, and doesn't make a ground of what is under it. */
const SPECK = 0.02;
/** A part is loose with this much of its outline on see-through ground; the shadow along a shape's edge has half. */
const LOOSE = 0.6;
/** A fringe is this much less solid than what it runs around: a pixel all but solid is a part's own edge. */
const FAINTER = 0.05;
/** From this alpha on a pixel is its part's ink, smoothed at its edge, and no halo around it. */
const SOLID = 0.7;
/** A part stays as its maker drew it when its new shade would hide this much of its outline from a part it touches. */
const HIDDEN = 0.1;
/** What a one-color mark needs to read as a graphic (WCAG 1.4.11). */
const FLAT = 3;

type Lab = [L: number, a: number, b: number];

const LINEAR = Array.from({ length: 256 }, (_, v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
/** Of a byte. */
const linear = (v: number) => LINEAR[v] as number;
const gamma = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
};
const luminance = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** sRGB bytes to OKLab and back: lightness moves alone there, so a mark keeps its hue. */
function toLab(r8: number, g8: number, b8: number): Lab {
  const r = linear(r8);
  const g = linear(g8);
  const b = linear(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7825717662 * m - 0.808675766 * s,
  ];
}
function fromLab(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const bytes = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Lab;
const groundLuminance = (on: MarkSurface) => luminance(...bytes(GROUND[on]));

/**
 * A picture's pixels (`rgb`, with `alpha` apart, in rows of `width`) for a surface it would vanish on, whole or in a
 * loose part, or null when it stands there as its maker drew it. What vanishes in gray is turned end for end, near white
 * on dark and near black on light, its accents kept; in color it keeps its hue and only gets lighter or darker.
 */
export function turnedMark(rgb: Uint8Array, alpha: Uint8Array, width: number, on: MarkSurface): Uint8Array | null {
  const ground = groundLuminance(on);
  const under = bytes(GROUND[on]);
  const standsOff = (color: Lab, lab?: Lab) =>
    contrast(luminance(...color), ground) >= STANDS || (on === "light" && chromaOf(lab ?? toLab(...color)) >= VIVID);
  const laid = (color: Lab, w: number) =>
    color.map((v, c) => Math.round((under[c] as number) * (1 - w) + v * w)) as Lab;
  const weight = (i: number) => (alpha[i] as number) / 255;
  const labs: Lab[] = [];
  const stands: boolean[] = [];
  // Whether it still does laid on the surface: a soft gray edge there is nearly the surface itself.
  const shows: boolean[] = [];
  const painted: number[] = [];
  for (let i = 0; i < alpha.length; i++) {
    const own = at(rgb, i);
    const lab = toLab(...own);
    labs.push(lab);
    stands.push(standsOff(own, lab));
    shows.push(stands[i] === true && (weight(i) === 1 || standsOff(laid(own, weight(i)))));
    if (weight(i) >= 0.1) painted.push(i);
  }
  const areaOf = (pixels: number[]) => pixels.reduce((sum, i) => sum + weight(i), 0);
  const least = areaOf(painted) * SEEN;
  // A light surface sinks no part with a color: a pale one is plain there.
  const sinks = (i: number) => !stands[i] && (on === "dark" || chromaOf(labs[i] as Lab) < GRAY);
  // What is around a part: no paint, or a fringe too faint to be seen, fainter than the part's own pixel beside it.
  const clear = (i: number, beside: number) =>
    !(weight(i) >= 0.5) || (!shows[i] && weight(i) < weight(beside) - FAINTER);
  const parts =
    areaOf(painted.filter((i) => shows[i])) < least ? [painted] : looseParts(painted, labs, sinks, clear, alpha, width);
  const moved = areaOf(parts.flat());
  if (moved === 0 || moved < least) return null;
  const out = rgb.slice();
  // Whether a part's new shade is that of a standing one it touches: a black half turned beside a white one.
  const blends = (part: number[]) => {
    const own = new Set(part);
    let [outline, hidden] = [0, 0];
    for (const i of part)
      near(i, width).forEach((next, side) => {
        if (own.has(next)) return;
        outline++;
        // Past the smoothed pixels between the two, whose color is neither's.
        let past = -1;
        for (let n = 0, j = next; n < 3 && !own.has(j) && (alpha[j] as number) >= 128; n++) {
          if (shows[j]) past = j;
          j = near(j, width)[side] as number;
        }
        if (past < 0) return;
        const [p, q] = [at(out, i), at(rgb, past)];
        const [[, a, b], [, c, d]] = [toLab(...p), toLab(...q)];
        if (contrast(luminance(...p), luminance(...q)) < STANDS && Math.hypot(a - c, b - d) < VIVID) hidden++;
      });
    return hidden >= outline * HIDDEN;
  };
  let turned = false;
  for (const part of parts) {
    // A faint halo says nothing of how far the ink in it must move, unless it is all there is.
    const solid = part.filter((i) => shows[i] || !stands[i] || weight(i) >= SOLID);
    const ink = solid.length ? solid : part;
    const area = areaOf(ink);
    const shades = ink.map((i) => [labs[i]?.[0] as number, weight(i)] as const).sort((x, y) => x[0] - y[0]);
    const shadeAt = (share: number) => {
      let left = share * area;
      for (const [L, w] of shades) {
        left -= w;
        if (left <= 0) return L;
      }
      return 0;
    };
    const [low, middle, high] = [shadeAt(0.03), shadeAt(0.5), shadeAt(0.97)];
    const gray = ink.reduce((sum, i) => sum + weight(i) * chromaOf(labs[i] as Lab), 0) / area < GRAY;
    // An accent is at least two pixels wide and high: smoothing alone leaves a thinner edge of color.
    const vivid = new Set(part.filter((i) => chromaOf(labs[i] as Lab) >= ACCENT));
    const accent = part.some((i) => (i + 1) % width && [i, i + 1, i + width, i + width + 1].every((j) => vivid.has(j)));
    const turn = (L: number) => (on === "dark" ? 0.97 - (L - low) : 0.2 + (high - L));
    const shift = (L: number) =>
      on === "dark" ? Math.max(0.5, L + Math.max(0, 0.66 - middle)) : Math.min(0.65, L + Math.min(0, 0.55 - middle));
    // A gray mark is turned with its soft edges; around a colored one the halo is as drawn, or its hue would go.
    for (const i of gray ? part : ink) {
      const [L, A, B] = labs[i] as Lab;
      // Where an accent meets the gray, the smoothed pixels between them go from one to the other.
      const color = !gray ? 1 : accent ? Math.min(1, Math.hypot(A, B) / ACCENT) : 0;
      const kept = gray && stands[i] ? L : shift(L);
      const drawn = Math.min(0.97, Math.max(0.15, turn(L) * (1 - color) + kept * color));
      out.set(fromLab(drawn, color && A, color && B), i * 3);
    }
    if (blends(part)) for (const i of part) out.set(at(rgb, i), i * 3);
    else turned = true;
  }
  return turned ? out : null;
}

const at = (rgb: Uint8Array, i: number) => [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]] as [number, number, number];
const chromaOf = ([, a, b]: Lab) => Math.hypot(a, b);
const apart = (p: Lab, q: Lab) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const alike = (p: Lab, q: Lab) => Math.max(p[0], q[0]) < BLACK || apart(p, q) < STEP;
/** The pixels left, right, above and below; none is -1 or past the picture's ends. */
const near = (i: number, width: number) => [i % width ? i - 1 : -1, (i + 1) % width ? i + 1 : -1, i - width, i + width];

/**
 * The parts, as their pixels, that sink into the surface and stand on it alone: most of their outline is see-through, and
 * nothing lies on them. A dark letter on a light disc reads there already, and so does a light one on a dark tile, also
 * where it runs to the tile's edge. The pieces of one ink are one part, or a word would be turned but for a letter.
 */
function looseParts(
  painted: number[],
  labs: Lab[],
  sinks: (i: number) => boolean,
  clear: (i: number, beside: number) => boolean,
  alpha: Uint8Array,
  width: number,
) {
  const areaOf = (pixels: Iterable<number>) => [...pixels].reduce((sum, i) => sum + (alpha[i] as number) / 255, 0);
  const speck = areaOf(painted) * SPECK;
  const paint = new Set(painted);
  const inks: { ink: Lab; pixels: number[]; outline: boolean[] }[] = [];
  const met = new Set<number>();
  for (const start of painted) {
    if (met.has(start)) continue;
    const piece = new Set([start]);
    for (const i of piece)
      for (const j of near(i, width)) if (paint.has(j) && alike(labs[i] as Lab, labs[j] as Lab)) piece.add(j);
    for (const i of piece) met.add(i);
    const area = areaOf(piece);
    // Under half as solid as it is wide: a shadow.
    if (area < piece.size / 2 || areaOf([...piece].filter(sinks)) < area * 0.9) continue;
    const outline = [...piece].flatMap((i) => near(i, width).flatMap((j) => (piece.has(j) ? [] : clear(j, i))));
    // With none of the surface around it, it lies on another part.
    if (!outline.includes(true)) continue;
    // A ground for what lies on it.
    const carried = areaOf(liesOn(piece, clear, width).filter((i) => !sinks(i)));
    if (carried >= Math.min(speck, area * 0.1)) continue;
    const ink = [0, 1, 2].map(
      (c) => [...piece].reduce((sum, i) => sum + (labs[i]?.[c] as number), 0) / piece.size,
    ) as Lab;
    const same = inks.find((one) => alike(one.ink, ink));
    same?.pixels.push(...piece);
    same?.outline.push(...outline);
    if (!same) inks.push({ ink, pixels: [...piece], outline });
  }
  return inks
    .filter(
      ({ pixels, outline }) => areaOf(pixels) >= speck && outline.filter(Boolean).length >= outline.length * LOOSE,
    )
    .map(({ pixels }) => pixels);
}

/** What lies on a piece: the pixels it has on both sides in their row or column with no see-through ground between. */
function liesOn(piece: Set<number>, clear: (i: number, beside: number) => boolean, width: number) {
  const on = new Set<number>();
  let [right, last] = [0, 0];
  for (const i of piece) [right, last] = [Math.max(right, i % width), Math.max(last, i)];
  for (const i of piece)
    for (const side of [1, 3]) {
      const across: number[] = [];
      let j = near(i, width)[side] as number;
      while (j <= last && j % width <= right && !piece.has(j) && !clear(j, i)) {
        across.push(j);
        j = near(j, width)[side] as number;
      }
      if (piece.has(j)) for (const over of across) on.add(over);
    }
  return [...on];
}

/**
 * A one-color mark's `#rrggbb` on a dark surface: itself when it reads there, else its hue lifted just until it does.
 * A light surface needs none: a brand's color is vivid, and a near-white one has no color here (it takes the ink).
 */
export function markOnDark(color: string): string {
  const ground = groundLuminance("dark");
  const [r, g, b] = bytes(color);
  if (contrast(luminance(r, g, b), ground) >= FLAT) return color;
  const [L, A, B] = toLab(r, g, b);
  for (let lift = L; lift < 1; lift += 0.01) {
    const at = fromLab(lift, A, B);
    if (contrast(luminance(...at), ground) >= FLAT) {
      return `#${at.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return color;
}
