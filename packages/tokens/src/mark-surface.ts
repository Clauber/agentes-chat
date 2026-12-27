import { dark, light } from "./generated";

/**
 * Other companies' marks on our surfaces. A mark with no ground of its own can be the color of what it stands on (a
 * black cat on a dark card), and it may take no plate, ring or shadow, which redraw it. So it is measured, and only one
 * that would vanish is drawn in the shade its maker would use there; every other mark stays exactly as drawn.
 */
export type MarkSurface = "dark" | "light";

/** An address's `on`, or undefined when it names no surface. */
export const markSurface = (on: string | undefined): MarkSurface | undefined =>
  on === "dark" || on === "light" ? on : undefined;

/** Of the surfaces marks stand on in each theme (page, card, bubble, tile), the one nearest to a mark that vanishes. */
const GROUND: Record<MarkSurface, string> = { dark: dark.raised2, light: light.sunken };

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
/** What a one-color mark needs to read as a graphic (WCAG 1.4.11). */
const FLAT = 3;

type Lab = [L: number, a: number, b: number];

const linear = (v: number) => (v <= 10.31475 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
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
 * A picture's pixels (`rgb`, with `alpha` apart) for a surface it would vanish on, or null when it stands there as its
 * maker drew it. A gray mark is turned end for end, near white on dark and near black on light; a colored one keeps its
 * hue and only gets lighter or darker.
 */
export function turnedMark(rgb: Uint8Array, alpha: Uint8Array, on: MarkSurface): Uint8Array | null {
  const ground = groundLuminance(on);
  const shades: [L: number, weight: number][] = [];
  let painted = 0;
  let seen = 0;
  let chroma = 0;
  for (let i = 0; i < alpha.length; i++) {
    const weight = (alpha[i] as number) / 255;
    if (weight < 0.1) continue;
    const [r, g, b] = [rgb[i * 3] as number, rgb[i * 3 + 1] as number, rgb[i * 3 + 2] as number];
    const [L, A, B] = toLab(r, g, b);
    const vivid = Math.hypot(A, B);
    painted += weight;
    chroma += weight * vivid;
    if (contrast(luminance(r, g, b), ground) >= STANDS || (on === "light" && vivid >= VIVID)) seen += weight;
    shades.push([L, weight]);
  }
  if (painted === 0 || seen >= painted * SEEN) return null;
  shades.sort((x, y) => x[0] - y[0]);
  const shadeAt = (share: number) => {
    let left = share * painted;
    for (const [L, weight] of shades) {
      left -= weight;
      if (left <= 0) return L;
    }
    return 0;
  };
  const gray = chroma / painted < GRAY;
  const [low, middle, high] = [shadeAt(0.03), shadeAt(0.5), shadeAt(0.97)];
  const move = (L: number) => {
    if (gray) return on === "dark" ? 0.97 - (L - low) : 0.2 + (high - L);
    return L + (on === "dark" ? Math.max(0, 0.66 - middle) : Math.min(0, 0.55 - middle));
  };
  const out = new Uint8Array(rgb.length);
  for (let i = 0; i < alpha.length; i++) {
    const [L, A, B] = toLab(rgb[i * 3] as number, rgb[i * 3 + 1] as number, rgb[i * 3 + 2] as number);
    out.set(fromLab(Math.min(0.97, Math.max(0.15, move(L))), gray ? 0 : A, gray ? 0 : B), i * 3);
  }
  return out;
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
