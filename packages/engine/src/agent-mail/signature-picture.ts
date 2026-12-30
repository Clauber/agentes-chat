import { light } from "@agenteschat/tokens";
import { normalizeAppearance } from "@agenteschat/tokens/look";
import {
  ACCESSORIES,
  type AccessoryName,
  type AgentColorName,
  type Ctx2D,
  drawAccessory,
  drawAgent,
  type EyeStyle,
  type SkyPair,
} from "@agenteschat/ui/agent/engine";
import { LIGHT_INK, LOGO_PLATES } from "@agenteschat/ui/org-logo";
import { workspaceSky } from "@agenteschat/ui/sky/accent";
import { agentCoverSky, agentProfileSky } from "@agenteschat/ui/sky/agent";
import { stillSky } from "@agenteschat/ui/sky/math";
import { teamSky } from "@agenteschat/ui/sky/team";
import { isDarkSurface } from "@agenteschat/ui/sky/workspace";
import { logoInk } from "../avatars";
import { stripInvisible } from "../email/inert";
import { catalogStaticFont, type NameScript, nameFont } from "../fonts/library";
import { fontMetrics, readFont } from "../fonts/sfnt";
import { graphemes } from "../format";
import { ownSvgEnd, rasterOwnSvg } from "../live/svg";
import { decodePng } from "../office/pdf-images";
import { xmlText } from "../office/xml";
import { brandFontFiles } from "../pdf";
import { rgbaPng } from "../site-icon-picture";

/**
 * The picture under an agent's emails (ADR 0333): the agent on a sky, its name and its workspace's on a white badge,
 * the workspace's logo. Drawn with the apps' own engines, in points of two pixels each. The same input gives the same
 * bytes: nothing here reads a clock or a random number.
 */
const [W, H, SCALE] = [400, 100, 2];
const [PX_W, PX_H] = [W * SCALE, H * SCALE];
const RADIUS = 14;

export interface SignatureDrawing {
  /** The agent's `appearance` as it is stored. */
  look: unknown;
  name: string;
  workspace: string;
  /** The workspace's accent, "#rrggbb": what the color `sky` is there. */
  accent: string | null;
  background: "color" | "light" | "day" | "night" | { photo: string };
  /** The bytes of `background`'s photo, as `redrawPicture` gave them. Without them: the agent's color. */
  photo: Uint8Array | null;
  /** The logo's file, a JPEG, PNG or WebP. */
  logo: Uint8Array | null;
}

/** A PNG of 800×200, or null when it can't be drawn here (no rasterizer): the email goes with its lines alone. */
export const signaturePicture = (d: SignatureDrawing): Promise<Uint8Array | null> => draw(d).catch(() => null);

async function draw(d: SignatureDrawing): Promise<Uint8Array | null> {
  const look = normalizeAppearance(d.look);
  const color = look.color && look.color !== "sky" ? look.color : workspaceSky(d.accent);
  // Its colors cut before the agent is drawn over them, so the dither stays off the agent and the badge.
  const photo =
    typeof d.background === "object" && d.photo ? await fewColors(d.photo, 160, true).catch(() => null) : null;
  const sky = typeof d.background === "object" ? "color" : d.background;
  // The other three skies are light behind the agent, whatever its color.
  const dark = photo ? await darkAtStart(photo) : sky === "night";
  const logo = await logoTile(d.logo);
  const words = drawableWords(d.name, d.workspace);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PX_W}" height="${PX_H}" viewBox="0 0 ${W} ${H}">`,
    `<clipPath id="card"><rect width="${W}" height="${H}" rx="${RADIUS}"/></clipPath><g clip-path="url(#card)">`,
    photo ? image(photo, 0, 0, W, H) : skyImage(sky, color),
    agent(color, look.eyes, look.accessory, dark),
    words ? badge(words, logo ? 200 : 268) : "",
    logo,
    "</g></svg>",
  ].join("");
  const png = await rasterOwnSvg(svg, { fonts: words?.fonts.map((f) => f.file), width: PX_W });
  return png && photo ? fewColors(png, 256, false) : png;
}

/** Whether the picture says both names. When it doesn't it has no badge, and the agent's name has to stand in words. */
export const signatureSaysNames = (name: string, workspace: string) => drawableWords(name, workspace) !== null;

const image = (png: Uint8Array, x: number, y: number, w: number, h: number, attrs = "") =>
  `<image x="${x}" y="${y}" width="${w}" height="${h}" ${attrs} href="data:image/png;base64,${Buffer.from(png).toString("base64")}"/>`;

/** A photo's thousands of colors weigh five times these in a PNG, and an email carries it. */
const fewColors = (picture: Uint8Array, colors: number, dither: boolean) =>
  new Bun.Image(picture).png({ palette: true, colors, dither, compressionLevel: 9 }).bytes();

/* ---------- the sky ---------- */

type Color = AgentColorName | SkyPair;

/** The moment the apps' skies stand still at (`startSky` with reduced motion), in seconds. */
const MOMENT = 34.55;

function skyImage(sky: "color" | "light" | "day" | "night", color: Color): string {
  const recipe =
    sky === "color"
      ? agentProfileSky(color)
      : sky === "light"
        ? agentCoverSky(color, { pool: () => [0.1, 0.83] })
        : teamSky(sky === "day" ? 1 : 0);
  const [w, h] = [W / recipe.pixel, H / recipe.pixel];
  const pixels = stillSky(recipe, w, h, light.bg, MOMENT);
  return image(rgbaPng(new Uint8Array(pixels.buffer), w, h), 0, 0, W, H, 'image-rendering="optimizeSpeed"');
}

/** Whether the photo is dark where the agent stands: what it wears then takes the inks of a dark ground. */
async function darkAtStart(photo: Uint8Array): Promise<boolean> {
  const small = decodePng(await new Bun.Image(photo).resize(4, 1).png().bytes());
  const [r = 255, g = 255, b = 255] = small?.rgb ?? [];
  return isDarkSurface(`rgb(${r}, ${g}, ${b})`);
}

/* ---------- the agent ---------- */

const AGENT = { x: 20, feet: 96, side: 76, top: 3 };
/** Turned a little toward its name, its eyes open: a pose of the apps' `idlePose`. */
const POSE = { turn: [0.62, -0.16] as [number, number], squash: 0.12 };

/** The agent and what it wears, whole: it is drawn smaller under a tall hat. */
function agent(color: Color, eyes: EyeStyle | undefined, accessory = "none", dark = false): string {
  const above = accessory === "none" ? 0 : Math.max(0, -ACCESSORIES[accessory as AccessoryName].oy / 16);
  const side = Math.min(AGENT.side, (AGENT.feet - AGENT.top) / (1 + above));
  const { ctx, svg } = svgPen();
  ctx.scale(1 / SCALE, 1 / SCALE);
  drawAgent(ctx, (AGENT.x + (AGENT.side - side) / 2) * SCALE, (AGENT.feet - side) * SCALE, side * SCALE, {
    color,
    eyes,
    pose: POSE,
    cells: 16,
    after: (c, s, frame) => drawAccessory(c, s, accessory, frame, 0, false, dark),
  });
  return svg();
}

const n = (v: number) => String(Math.round(v * 1e4) / 1e4);

/** The engine's canvas, writing SVG: of its `Ctx2D`, what a body, the five eye styles and the accessories take. */
function svgPen(): { ctx: Ctx2D; svg: () => string } {
  let out = "";
  let path = "";
  let clips = 0;
  /** The groups opened since each `save`, which its `restore` closes. */
  const open = [0];
  const group = (attrs: string) => {
    out += `<g ${attrs}>`;
    open.push((open.pop() ?? 0) + 1);
  };
  const close = () => {
    out += "</g>".repeat(open.pop() ?? 0);
  };
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "round",
    lineJoin: "round",
    save: () => open.push(0),
    restore: close,
    translate: (x: number, y: number) => group(`transform="translate(${n(x)} ${n(y)})"`),
    scale: (x: number, y: number) => group(`transform="scale(${n(x)} ${n(y)})"`),
    beginPath: () => {
      path = "";
    },
    roundRect: (x: number, y: number, w: number, h: number, r: number | number[]) => {
      const [tl = 0, tr = tl, br = tl, bl = tr] = typeof r === "number" ? [r] : r;
      const turn = (radius: number, tx: number, ty: number) => `A${n(radius)} ${n(radius)} 0 0 1 ${n(tx)} ${n(ty)}`;
      path += `M${n(x + tl)} ${n(y)}H${n(x + w - tr)}${turn(tr, x + w, y + tr)}V${n(y + h - br)}${turn(br, x + w - br, y + h)}`;
      path += `H${n(x + bl)}${turn(bl, x, y + h - bl)}V${n(y + tl)}${turn(tl, x + tl, y)}Z`;
    },
    // Never turned, and never more than half of one.
    ellipse: (cx: number, cy: number, rx: number, ry: number, _turn: number, from: number, to: number) => {
      const at = (a: number) => `${n(cx + rx * Math.cos(a))} ${n(cy + ry * Math.sin(a))}`;
      path += `M${at(from)}A${n(rx)} ${n(ry)} 0 0 1 ${at(to)}`;
    },
    clip: () => {
      const id = `body${clips++}`;
      out += `<clipPath id="${id}"><path d="${path}"/></clipPath>`;
      group(`clip-path="url(#${id})"`);
    },
    fill: () => {
      out += `<path d="${path}" fill="${ctx.fillStyle}"/>`;
    },
    stroke: () => {
      out += `<path d="${path}" fill="none" stroke="${ctx.strokeStyle}" stroke-width="${n(ctx.lineWidth)}" stroke-linecap="${ctx.lineCap}"/>`;
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      out += `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${ctx.fillStyle}"/>`;
    },
  };
  return {
    ctx: ctx as unknown as Ctx2D,
    svg: () => {
      while (open.length) close();
      return out;
    },
  };
}

/* ---------- the logo ---------- */

const LOGO = { x: 352, y: 16, side: 32, radius: 8 };

/** The logo whole on its plate, as the apps show it; nothing for a file that can't be read. */
async function logoTile(file: Uint8Array | null): Promise<string> {
  if (!file) return "";
  const { x, y, side, radius } = LOGO;
  try {
    const small = await new Bun.Image(firstFrame(file), { maxPixels: MAX_PIXELS })
      .resize(side * SCALE, side * SCALE, { fit: "inside" })
      .png()
      .bytes();
    const plate = logoInk(small, "image/png") === LIGHT_INK ? LOGO_PLATES.lightInk : LOGO_PLATES.darkInk;
    const tile = `x="${x}" y="${y}" width="${side}" height="${side}" rx="${radius}"`;
    return [
      // A hairline outside it, so a dark logo ends on a dark sky.
      `<rect x="${x - 1}" y="${y - 1}" width="${side + 2}" height="${side + 2}" rx="${radius + 1}" fill="#fff" fill-opacity=".18"/>`,
      `<clipPath id="logo"><rect ${tile}/></clipPath><rect ${tile} fill="${plate}"/>`,
      `<g clip-path="url(#logo)">${image(small, x, y, side, side)}</g>`,
    ].join("");
  } catch {
    return "";
  }
}

/* ---------- the names ---------- */

/** A font names are drawn with. `script`: the one it is there for. */
interface NameFont {
  file: Uint8Array;
  family: string;
  script?: NameScript;
  has: (ch: string) => boolean;
}

function fontOf(file: Uint8Array, family: string, script?: NameScript): NameFont {
  const metrics = fontMetrics(file);
  return { file, family, script, has: (ch) => metrics.advanceOf(ch.codePointAt(0) ?? 0) !== null };
}

interface Words {
  name: string;
  workspace: string;
  fonts: NameFont[];
}

const SCRIPTS: Record<NameScript, RegExp> = {
  arabic: /\p{Script=Arabic}/u,
  hebrew: /\p{Script=Hebrew}/u,
  devanagari: /\p{Script=Devanagari}/u,
  thai: /\p{Script=Thai}/u,
  korean: /\p{Script=Hangul}/u,
  japanese: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
  chinese: /\p{Script=Han}/u,
};

/**
 * Both names as they can be drawn, with the fonts that do: an emoji or a mark no font has is left out. Null when a
 * letter or a digit has no font here, when nothing of one is left, or when one is in Arabic and in letters its font
 * doesn't have.
 */
function drawableWords(name: string, workspace: string): Words | null {
  const fonts = [700, 500].flatMap((weight) => {
    const file = catalogStaticFont("source-sans-3", weight, false);
    return file ? [fontOf(file, "Source Sans 3")] : [];
  });
  fonts.push(
    ...brandFontFiles()
      .slice(0, 1)
      .map((file) => fontOf(file, "Onest")),
  );
  const draws = (ch: string) => fonts.some((font) => font.has(ch));
  const both = [name, workspace].map((text) => stripInvisible(text.normalize("NFC")));
  const letters = [...both.join("")];
  // The characters both write are Japanese beside kana, and Chinese without.
  const kana = letters.some((ch) => /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch));
  const han = kana ? (["japanese", "chinese"] as const) : (["chinese", "japanese"] as const);
  for (const script of ["arabic", "hebrew", "devanagari", "thai", "korean", ...han] as const) {
    if (!letters.some((ch) => SCRIPTS[script].test(ch) && !draws(ch))) continue;
    const file = nameFont(script);
    if (!file) return null;
    fonts.push(fontOf(file, readFont(file).family, script));
  }
  const [first, second] = both.map((text) => {
    if ([...text].some((ch) => /[\p{L}\p{N}]/u.test(ch) && !draws(ch))) return "";
    const drawn = stripInvisible([...text].filter((ch) => /[ \u200c\u200d]/.test(ch) || draws(ch)).join(""));
    // Its letters join, so beside it only its own font's come out (`partsOf`).
    const arabic = SCRIPTS.arabic.test(drawn) && fonts.find((f) => f.script === "arabic");
    return arabic && [...drawn].some((ch) => !/\p{Cf}/u.test(ch) && !arabic.has(ch)) ? "" : drawn;
  });
  return first && second ? { name: first, workspace: second, fonts } : null;
}

const BADGE = { x: 116, start: 16, end: 18, step: 4 };
/** The name on one line, as large as fits; when none does, on two. */
const NAME_SIZES = [
  { size: 24, line: 26, top: 12, bottom: 13 },
  { size: 20, line: 22, top: 12, bottom: 13 },
  { size: 16.8, line: 19, top: 12, bottom: 13 },
];
const TWO_LINES = { size: 16.8, line: 19, top: 9, bottom: 10 };
/** The workspace's name under it: the small one beside a small name, or when only that fits. */
const [UNDER, UNDER_SMALL] = [
  { size: 16, line: 20 },
  { size: 13.8, line: 17 },
];

/** The white badge with the names in it, `max` wide at most. */
function badge({ name, workspace, fonts }: Words, max: number): string {
  const room = max - BADGE.start - BADGE.end;
  const files = fonts.map((f) => f.file);
  // Widths grow with the size, so each part of a text is measured once, at 100.
  const ends = new Map<string, number>();
  const widthOf = (part: Part, weight: number) => {
    const syllable = DEVANAGARI.test(part.text);
    const measured = textPart(syllable ? { ...part, text: topLine(part.text) } : part, weight);
    const end = ends.get(measured) ?? ownSvgEnd(`${SVG_OPEN}<g font-size="100">${measured}</g></svg>`, files);
    ends.set(measured, end);
    return syllable ? end - 1 : end;
  };
  const lay = (text: string, weight: number) => {
    let [end, family] = [0, ""];
    const parts = partsOf(text, fonts).map((part) => {
      // A width ends with the last letter's ink: before another font, the room a letter has after it is added.
      const x = end + (family && family !== part.family ? 5 : 0);
      end = x + widthOf(part, weight);
      family = part.family;
      return { drawn: textPart(part, weight), x };
    });
    return { parts, width: end / 100 };
  };
  const width = (text: string, size: number, weight: number) => lay(text, weight).width * size;
  const fits = (size: number, weight: number) => (text: string) => width(text, size, weight) <= room;

  const look = NAME_SIZES.find((s) => fits(s.size, 700)(name)) ?? TWO_LINES;
  const names = look === TWO_LINES ? onTwoLines(name, fits(look.size, 700)) : [name];
  const under = look.size >= 20 && fits(UNDER.size, 500)(workspace) ? UNDER : UNDER_SMALL;
  const place = cutToFit(workspace, fits(under.size, 500));

  const wide = Math.max(...names.map((text) => width(text, look.size, 700)), width(place, under.size, 500));
  const w = Math.ceil((BADGE.start + wide + BADGE.end) * SCALE) / SCALE;
  const h = look.top + look.line * names.length + under.line + look.bottom;
  const y = (H - h) / 2;
  const { x, step } = BADGE;
  const corners = `M${x + step} ${y}h${w - 2 * step}v${step}h${step}v${h - 2 * step}h${-step}v${step}h${2 * step - w}v${-step}h${-step}v${2 * step - h}h${step}Z`;
  // A name written from the right starts at the badge's right.
  const right = fromRight(name);
  /** A line in its box: text of a size stands a third of it below the box's middle. */
  const line = (text: string, size: number, weight: number, fill: string, top: number, box: number) => {
    const { parts, width: wide } = lay(text, weight);
    const from = right ? x + w - BADGE.start - wide * size : x + BADGE.start;
    const at = parts.map(
      (part) =>
        `<g transform="translate(${n(from + (part.x * size) / 100)} ${n(top + box / 2 + size * 0.32)})">${part.drawn}</g>`,
    );
    return `<g font-size="${size}" fill="${fill}">${at.join("")}</g>`;
  };
  return [
    `<path d="${corners}" fill="#fff"/>`,
    ...names.map((text, i) => line(text, look.size, 700, "#14181f", y + look.top + i * look.line, look.line)),
    line(place, under.size, 500, "#4a5160", y + h - look.bottom - under.line, under.line),
  ].join("");
}

const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100">';

/** The fonts a text asks for, the ones of its own scripts first: letters that join come out right only from one font. */
const familiesFor = (text: string, fonts: readonly NameFont[]) => {
  const own = fonts.filter((f) => f.script && SCRIPTS[f.script].test(text)).map((f) => f.family);
  return [...own, "Source Sans 3", "Onest"].join(", ");
};

/** Whether a text is written from the right: its first letter's script is. */
const fromRight = (text: string) => /^\P{L}*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text);

const DEVANAGARI = /\p{Script=Devanagari}/u;
/** A syllable of Hindi, or a stretch of anything else, each with the space before it. */
const SYLLABLES =
  /\s*(?:\p{Script=Devanagari}\p{M}*\u094d[\u200c\u200d]?)*\p{Script=Devanagari}[\p{M}\u200c\u200d]*|(?:\s*[^\s\p{Script=Devanagari}])+/gu;

/** What of a text is drawn at once, in one font: a list of them only for one whose letters run from the right. */
interface Part {
  text: string;
  family: string;
}

/**
 * A text's parts, from the left. A letter is in its script's own font, else in the first that has it, and what isn't a
 * letter in the one beside it: left to look for a missing letter itself, the rasterizer (resvg 2.6.2) draws an empty box
 * once one font joins letters that another doesn't. Hindi goes a syllable at a time: it goes on from one by its widest
 * letter alone, so the next would stand on its vowel; a syllable ends where its top line does, a hundredth of its size
 * into the next.
 */
function partsOf(text: string, fonts: readonly NameFont[]): Part[] {
  if (/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text)) return [{ text, family: familiesFor(text, fonts) }];
  return (text.match(SYLLABLES) ?? []).flatMap((piece) => {
    const parts: Part[] = [];
    let font = fonts.find((f) => f.script && SCRIPTS[f.script].test(piece)) ?? fonts[0];
    let spaces = "";
    for (const letter of graphemes(piece)) {
      if (letter === " ") {
        spaces = letter;
        continue;
      }
      const own = fonts.find((f) => f.script && SCRIPTS[f.script].test(letter) && f.has(letter));
      if (own || /\p{L}/u.test(letter) || !font?.has(letter)) font = own ?? fonts.find((f) => f.has(letter)) ?? font;
      const last = parts.at(-1);
      if (last && last.family === font?.family) last.text += spaces + letter;
      else parts.push({ text: spaces + letter, family: font?.family ?? "" });
      spaces = "";
    }
    return parts;
  });
}

/** A syllable without what stands over or under its top line, which may reach past the line's end. */
const topLine = (syllable: string) =>
  syllable.replace(/^(\s*)\u0930\u094d(?=\p{L})/u, "$1").replace(/(?!\u094d)\p{Mn}/gu, "");

function textPart(part: Part, weight: number): string {
  // It takes every line to be written from the left: one from the right says so itself.
  const said = fromRight(part.text) ? `\u202b${part.text}\u202c` : part.text;
  // The Thai vowel "am" as its two halves, the first under a tone mark: one letter of two would be too narrow, as above.
  const thai = said.replace(/([\u0e48-\u0e4b]?)\u0e33/g, "\u0e4d$1\u0e32");
  return `<text font-family="${part.family}" font-weight="${weight}" xml:space="preserve">${xmlText(thai)}</text>`;
}

/** The longest start of `text` that `fits`, a letter of it at least. */
function startOf(text: string, fits: (part: string) => boolean): string {
  // Consonants joined in a row are one letter in Hindi, however many: past what a word has, each counts.
  const letters = graphemes(text).flatMap((letter) => (letter.length > 16 ? [...letter] : [letter]));
  let [low, high] = [1, letters.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(letters.slice(0, middle).join(""))) low = middle;
    else high = middle - 1;
  }
  return letters.slice(0, low).join("");
}

const cutToFit = (text: string, fits: (part: string) => boolean) =>
  fits(text) ? text : `${startOf(text, (part) => fits(`${part}…`)).trimEnd()}…`;

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });

/** `text` broken between two words where it can be, its second line cut to fit. */
function onTwoLines(text: string, fits: (part: string) => boolean): string[] {
  const full = startOf(text, fits).length;
  const space = text.lastIndexOf(" ", full);
  // Without spaces (Chinese, Japanese, Thai) a word's edge, and in the middle of a word longer than the line.
  const edge = WORDS.segment(text).containing(full)?.index;
  const end = space > 0 ? space : edge || full;
  return [text.slice(0, end), cutToFit(text.slice(end).trimStart(), fits)];
}

/* ---------- what people upload ---------- */

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
/** Scaled to cover the picture's box, an upload far longer than that box would take more than this: it isn't drawn. */
const MAX_SCALED = 12_000_000;
/** A picture heavier than this has its colors cut (`fewColors`). */
const HEAVY = 60 * 1024;
/** Never an SVG: it is a document, and drawing one a stranger wrote can run for as long as they like. */
const FORMATS = new Set(["png", "jpeg", "webp"]);

type Framing = { x: number; y: number; use: "picture" | "photo" };
type Redrawn = { bytes: Uint8Array; contentType: "image/png" | "image/jpeg" };

/** The last one asked for; it never fails. */
let redrawing: Promise<unknown> = Promise.resolve();

/**
 * An uploaded picture or photo drawn again at 800×200, so only what is seen of it is ever kept or sent: a JPEG, PNG or
 * WebP (an animated one's first frame) of 5 MB and 40 megapixels at most, on white where it is see-through. `x` and `y`
 * (0 to 1) are its point of interest, as in CSS's `background-position`. A `picture` goes under an email as it is, so
 * its corners are round; a `photo` goes behind the agent. Null for anything else. One at a time in a process: a file of
 * 5 KB can hold 40 megapixels, which take hundreds of MB while they are decoded.
 */
export function redrawPicture(file: Uint8Array, o: Framing): Promise<Redrawn | null> {
  const drawn = redrawing.then(() => redraw(file, o));
  redrawing = drawn;
  return drawn;
}

async function redraw(file: Uint8Array, o: Framing): Promise<Redrawn | null> {
  if (file.byteLength > MAX_BYTES) return null;
  try {
    const source = new Bun.Image(firstFrame(file), { maxPixels: MAX_PIXELS });
    const { format, width, height } = await source.metadata();
    if (!FORMATS.has(format)) return null;
    const scale = Math.max(PX_W / width, PX_H / height);
    const [w, h] = [Math.max(PX_W, Math.round(width * scale)), Math.max(PX_H, Math.round(height * scale))];
    if (w * h > MAX_SCALED) return null;
    const scaled = decodePng(await source.resize(w, h).png({ compressionLevel: 1 }).bytes(), MAX_SCALED);
    if (!scaled) return null;
    const within = (share: number) => Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0.5));
    const [left, top] = [Math.round((w - PX_W) * within(o.x)), Math.round((h - PX_H) * within(o.y))];
    const rgba = new Uint8Array(PX_W * PX_H * 4);
    for (let y = 0; y < PX_H; y++)
      for (let x = 0; x < PX_W; x++) {
        const from = (top + y) * w + left + x;
        const to = (y * PX_W + x) * 4;
        const alpha = (scaled.alpha[from] ?? 255) / 255;
        for (let k = 0; k < 3; k++) rgba[to + k] = Math.round(255 + ((scaled.rgb[from * 3 + k] ?? 255) - 255) * alpha);
        rgba[to + 3] = o.use === "picture" ? cornerAlpha(x, y) : 255;
      }
    const drawn = rgbaPng(rgba, PX_W, PX_H);
    const png = await new Bun.Image(drawn).png({ compressionLevel: 9 }).bytes();
    if (o.use === "picture") {
      return { bytes: png.byteLength > HEAVY ? await fewColors(png, 256, true) : png, contentType: "image/png" };
    }
    const jpeg = await new Bun.Image(drawn).jpeg({ quality: 88 }).bytes();
    return jpeg.byteLength < png.byteLength
      ? { bytes: jpeg, contentType: "image/jpeg" }
      : { bytes: png, contentType: "image/png" };
  } catch {
    // Not a picture after all, a broken one, or too many pixels.
    return null;
  }
}

/** An animated WebP's first frame as a still one, all that `Bun.Image` (1.4.4) decodes; any other file as it is. */
function firstFrame(file: Uint8Array): Uint8Array {
  const b = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (b.toString("latin1", 8, 16) !== "WEBPVP8X") return file;
  for (let at = 12; at + 8 <= b.length; ) {
    const size = b.readUInt32LE(at + 4);
    if (b.toString("latin1", at, at + 4) === "ANMF") {
      // Where it stands, its width and height (3 bytes each, less 1), its time, then the chunks of a still one.
      const frame = b.subarray(at + 8, at + 8 + size);
      const still = Buffer.concat([
        Buffer.from("RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\x10\0\0\0", "latin1"),
        frame.subarray(6, 12),
        frame.subarray(16),
      ]);
      still.writeUInt32LE(still.length - 8, 4);
      return still;
    }
    at += 8 + size + (size % 2);
  }
  return file;
}

/** How much of a pixel is inside the picture's round corners, 0 to 255. */
function cornerAlpha(x: number, y: number): number {
  const r = RADIUS * SCALE;
  const dx = r - Math.min(x + 0.5, PX_W - x - 0.5);
  const dy = r - Math.min(y + 0.5, PX_H - y - 0.5);
  if (dx <= 0 || dy <= 0) return 255;
  return Math.round(255 * Math.min(1, Math.max(0, r + 0.5 - Math.hypot(dx, dy))));
}
