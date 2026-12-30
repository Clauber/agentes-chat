import { describe, expect, test } from "bun:test";
import { contrastRatio, opaque } from "../src/sky/math";
import { DARK_TONE_ATTR, DARK_TONES } from "../src/theme";

/**
 * The themes' colours, measured from the stylesheets, the dark one in each of its tones: words 4.5:1 and strong edges
 * and keyboard focus 3:1 on every surface. Dark fields have a soft rim by default and a strong one when the person asks
 * for more contrast.
 */

const sheets = await Promise.all(
  ["tokens.css", "components.css"].map((name) =>
    Bun.file(new URL(`../src/styles/${name}`, import.meta.url).pathname).text(),
  ),
);

const LOOKS = ["light", ...DARK_TONES] as const;
type Look = (typeof LOOKS)[number];
// Where each look's variables are declared, with each selector's weight (`:not()` adds its argument's, `:where()` none).
const inTone = (tone: string) =>
  `[data-theme="dark"]:where([${DARK_TONE_ATTR}="${tone}"], [${DARK_TONE_ATTR}="${tone}"] *)`;
const matches = (look: Look): Record<string, number> =>
  look === "light"
    ? { ":root": 1, "[data-theme]": 1, '[data-theme="light"]': 1, ':root:not([data-theme="dark"])': 2 }
    : { ":root": 1, "[data-theme]": 1, '[data-theme="dark"]': 1, [inTone(look)]: 1 };

function variables(look: Look, moreContrast = false): Map<string, string> {
  const weights = matches(look);
  const won = new Map<string, { value: string; weight: number }>();
  for (const sheet of sheets) {
    // Only include the theme overrides inside this media query when measuring the higher contrast palette.
    const css = sheet
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@media\s*\(prefers-contrast:\s*more\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g, moreContrast ? "$1" : "");
    for (const [, selectors = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const weight = Math.max(0, ...args(selectors).map((s) => weights[s.replace(/\s+/g, " ")] ?? 0));
      if (!weight) continue;
      for (const [, name = "", value = ""] of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
        const before = won.get(name);
        if (!before || weight >= before.weight) won.set(name, { value: value.trim(), weight });
      }
    }
  }
  return new Map([...won].map(([name, { value }]) => [name, value]));
}

type Rgba = [number, number, number, number];

/** Splits a function's arguments, or a rule's selectors, on the top-level commas. */
const args = (inner: string) => {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  [...inner].forEach((ch, i) => {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  });
  return [...out, inner.slice(start).trim()];
};

function color(value: string, vars: Map<string, string>): Rgba {
  const v = value.trim();
  const ref = /^var\(--([\w-]+)(?:,\s*(.+))?\)$/.exec(v);
  if (ref) return color(vars.get(ref[1] ?? "") ?? ref[2] ?? "", vars);
  if (v === "transparent") return [0, 0, 0, 0];
  if (v === "white") return [255, 255, 255, 1];
  if (v.startsWith("#")) {
    const h = v.length === 4 ? [...v.slice(1)].map((x) => x + x).join("") : v.slice(1);
    return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  const rgb = /^rgba?\((.*)\)$/.exec(v);
  if (rgb) {
    const [r = 0, g = 0, b = 0, a = 1] = (rgb[1] ?? "").split(/[\s,/]+/).map(Number);
    return [r, g, b, a];
  }
  const mix = /^color-mix\(in srgb,(.*)\)$/.exec(v);
  if (mix) {
    // Interpolated premultiplied, as the browser does: a share of a translucent colour weighs by its alpha.
    const [a = "", b = ""] = args(mix[1] ?? "");
    // `4%`, or `calc(4% + var(--tint-lift))` with what the look adds to it.
    const SHARE = /\s(?:([\d.]+)%|calc\(([\d.]+)% \+ var\(--tint-lift\)\))$/;
    const share = (s: string) => {
      const [, plain, lifted] = SHARE.exec(s) ?? [];
      if (lifted) return (Number(lifted) + Number.parseFloat(vars.get("tint-lift") ?? "")) / 100;
      return plain ? Number(plain) / 100 : null;
    };
    const pa = share(a) ?? 1 - (share(b) ?? Number.NaN);
    const [ca, cb] = [color(a.replace(SHARE, ""), vars), color(b.replace(SHARE, ""), vars)];
    const alpha = ca[3] * pa + cb[3] * (1 - pa);
    const channel = (i: number) => (alpha ? ((ca[i] ?? 0) * ca[3] * pa + (cb[i] ?? 0) * cb[3] * (1 - pa)) / alpha : 0);
    return [channel(0), channel(1), channel(2), alpha];
  }
  throw new Error(`no colour in "${v}"`);
}

const css = ([r, g, b, a]: Rgba) => `rgba(${[r, g, b].map(Math.round).join(", ")}, ${a})`;
/** `top` as it shows over `under` (each a token or a colour), as one solid colour. */
const over = (top: string, under: string, vars: Map<string, string>) =>
  opaque(css(color(top, vars)), opaque(css(color(under, vars)), "#000000"));

/** What is measured, its colour and the colour behind it. */
type Pair = [string, string, string];

const SURFACES = ["bg", "raised", "raised-2", "sunken", "side", "pane", "glass-solid", "chosen-bg", "field-bg"];

describe.each(LOOKS)("the %s look", (look) => {
  const vars = variables(look);
  const token = (name: string) => `var(--${name})`;
  const ground = (name: string) => over(token(name), "#000000", vars);
  // A row's hover plate on a card, and on a card inside a dialog.
  const hovered = ["raised", "raised-2"].map((card) => over(token("plate"), ground(card), vars));
  // A small neutral fill (a count, a token, an icon's tile) on the page, the work area, the sidebar, a card and a card
  // inside a dialog: the apps' chips and tiles sit on all of them.
  const TRAY_GROUNDS = ["bg", "pane", "side", "raised", "raised-2"];
  const trays = TRAY_GROUNDS.map((card) => over("var(--tray, var(--sunken))", ground(card), vars));
  const short = (pairs: Pair[], min: number) =>
    pairs
      .map(([what, fg, bg]) => ({ what, ratio: Math.round(contrastRatio(fg, bg) * 100) / 100 }))
      .filter((p) => p.ratio < min);

  test("words keep 4.5:1 on every surface, a hover plate and a tray", () => {
    const words = ["ink", "ink2", "muted", "faint"];
    const pairs = words.flatMap((w): Pair[] => [
      ...[...SURFACES.map(ground), ...hovered].map(
        (bg, i): Pair => [`${w} on ${SURFACES[i] ?? "a hover plate"}`, over(token(w), bg, vars), bg],
      ),
      ...trays.filter(() => w !== "faint").map((bg): Pair => [`${w} on a tray`, over(token(w), bg, vars), bg]),
    ]);
    expect(short(pairs, 4.5)).toEqual([]);
  });

  test("status words keep 4.5:1, on the page and on their own tints", () => {
    const status = ["ok", "warn", "danger", "info", "agent"];
    const pairs = status.flatMap((s) =>
      ["bg", "raised", "raised-2", "sunken", "side", "pane"].map(
        (bg): Pair => [`${s} on ${bg}`, ground(s), ground(bg)],
      ),
    );
    for (const [fg, bg] of [
      ["on-action", "action"],
      ["on-agent", "agent"],
      ["on-warn", "warn"],
      ["warn", "warn-soft"],
      ["agent", "agent-soft"],
    ])
      pairs.push([`${fg} on ${bg}`, ground(fg ?? ""), ground(bg ?? "")]);
    expect(short(pairs, 4.5)).toEqual([]);
  });

  test("strong edges and the focus ring keep 3:1 on every surface and on a hover plate", () => {
    const pairs = ["line-strong", "focus-color"].flatMap((edge): Pair[] =>
      [...SURFACES.map(ground), ...hovered].map(
        (bg, i): Pair => [`${edge} on ${SURFACES[i] ?? "a hover plate"}`, over(token(edge), bg, vars), bg],
      ),
    );
    expect(short(pairs, 3)).toEqual([]);
  });

  // The darker the page, the less light a share of ink gives it: a list's rows light up on every one all the same.
  test("a row's lightest tint of ink shows on the page", () => {
    const page = ground("pane");
    const lit = over("color-mix(in srgb, var(--ink) calc(4% + var(--tint-lift)), transparent)", page, vars);
    expect(contrastRatio(lit, page)).toBeGreaterThanOrEqual(1.09);
  });

  if (look !== "light") {
    const pages = ["bg", "pane", "side", "raised", "raised-2", "glass-solid"];

    test("a field has a soft rim, a lighter top and a darker shadow", () => {
      const face = ground("field-bg");
      const edge = over(token("field-line"), face, vars);
      const highlight = over(token("field-highlight"), face, vars);
      const shade = over(token("field-shade"), face, vars);
      const brightness = (color: string) => contrastRatio(color, "#000000");
      expect(brightness(shade)).toBeLessThan(brightness(face));
      expect(brightness(highlight)).toBeGreaterThan(brightness(face));
      expect(brightness(edge)).toBeGreaterThan(brightness(highlight));
      expect(contrastRatio(edge, face)).toBeGreaterThanOrEqual(1.15);
      expect(contrastRatio(edge, face)).toBeLessThan(contrastRatio(over(token("line"), face, vars), face));
    });

    test("with more contrast a field's edge, the message field's too, keeps 3:1 against its own face and the surface around it", () => {
      const strong = variables(look, true);
      const pairs = ["field-line", "composer-edge"].flatMap((line) => {
        const edge = over(token(line), token("field-bg"), strong);
        return ["field-bg", "bg", "pane", "raised", "raised-2", "glass-solid"].map(
          (bg): Pair => [`${line} on ${bg}`, edge, over(token(bg), "#000000", strong)],
        );
      });
      expect(short(pairs, 3)).toEqual([]);
    });

    test("hairlines and separators stay visible on every surface", () => {
      const pairs = (line: string) =>
        pages.map((bg): Pair => [`${line} on ${bg}`, over(token(line), ground(bg), vars), ground(bg)]);
      expect([...short(pairs("line"), 1.4), ...short(pairs("line2"), 1.9)]).toEqual([]);
    });

    test("a tray stands off every surface it sits on", () => {
      const pairs = TRAY_GROUNDS.map((bg, i): Pair => [`tray on ${bg}`, trays[i] ?? "", ground(bg)]);
      expect(short(pairs, 1.2)).toEqual([]);
    });

    // A hover lights up: over a tray (a chip, a clear button, a [[link]]) it is one more step of ink, never the
    // surface's own hover plate, which is darker than the tray here; a field's hover edge is a step past its rest.
    test("a hover is a visible step off its rest, over a tray and on a field's edge", () => {
      const pairs = TRAY_GROUNDS.map(
        (bg, i): Pair => [`tray hover on ${bg}`, over("var(--tray-hover)", ground(bg), vars), trays[i] ?? ""],
      );
      const face = ground("field-bg");
      pairs.push([
        "field hover edge",
        over(token("field-line-hover"), face, vars),
        over(token("field-line"), face, vars),
      ]);
      expect(short(pairs, 1.3)).toEqual([]);
    });
  }
});

test("the dark theme's tones go from the lightest page to the darkest, each its own", () => {
  const pages = DARK_TONES.map((tone) => contrastRatio(over("var(--pane)", "#000000", variables(tone)), "#000000"));
  expect(new Set(pages).size).toBe(DARK_TONES.length);
  expect(pages).toEqual([...pages].sort((a, b) => b - a));
});

/** A hover or a highlight painted with the sunken tone sinks below its surface in dark: the kit's go through the tray. */
test("no hover or highlight in the kit paints the bare sunken tone", () => {
  const css = (sheets[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
  const holes = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector = ""]) =>
      /:hover|:focus-visible|:focus-within|\[data-highlighted\]|\[data-active\]/.test(selector),
    )
    .filter(([, , body = ""]) =>
      [...body.matchAll(/background(?:-color)?\s*:\s*([^;]+)/g)].some(
        ([, value = ""]) => /--(surface-)?sunken\b/.test(value) && !value.includes("--tray"),
      ),
    )
    .map(([, selector = ""]) => selector.trim().replace(/\s+/g, " "));
  expect(holes).toEqual([]);
});
