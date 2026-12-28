import type { PageLine, PageWords } from "./page";

/**
 * The words of a page made in HTML, in their order, to draw the page small (`pageOf`): its headings, its paragraphs
 * and its lists as someone reads them. What comes out goes into a text and never back into a page, so this only reads:
 * it makes no HTML safe to show, and nothing shows it as HTML.
 */

/** How far into the page it looks: a page's first words come long before that. */
const LOOKS_AT = 60_000;

/** What nobody reads on the page: skipped whole, up to its end. */
const UNREAD = new Set(
  "head style script noscript template svg canvas select textarea iframe object audio video math title".split(" "),
);

/** What starts a line of its own. */
const LINES = new Set(
  (
    "address article aside blockquote body button dd details dialog div dl dt fieldset figcaption figure footer form " +
    "h1 h2 h3 h4 h5 h6 header hr legend li main nav ol p pre section summary table tbody tfoot thead tr ul"
  ).split(" "),
);

const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

/** The accents a letter's name ends in ("&ccedil;", "&atilde;"), as the marks that go over it. */
const ACCENTS: Record<string, string> = {
  grave: "\u0300",
  acute: "\u0301",
  circ: "\u0302",
  tilde: "\u0303",
  uml: "\u0308",
  ring: "\u030a",
  cedil: "\u0327",
};

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  shy: "",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  deg: "°",
  ordf: "ª",
  ordm: "º",
  times: "×",
  euro: "€",
  pound: "£",
  larr: "←",
  rarr: "→",
  check: "✓",
  szlig: "ß",
  oslash: "ø",
  Oslash: "Ø",
  aelig: "æ",
  AElig: "Æ",
};

const REFERENCE = /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,15}));/gi;

/** A text's character references as the characters they stand for ("&ccedil;" → "ç"); one it doesn't know stays. */
function decoded(text: string): string {
  return text.replace(REFERENCE, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name === undefined) {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    const known = NAMED[name] ?? NAMED[name.toLowerCase()];
    if (known !== undefined) return known;
    const mark = ACCENTS[name.slice(1).toLowerCase()];
    return mark ? `${name[0]}${mark}`.normalize("NFC") : whole;
  });
}

/** Where the tag that starts at `from` ends: its ">", past any in a quoted value ("a > b"). */
function tagEnd(html: string, from: number): number {
  let quote = "";
  for (let i = from; i < html.length; i++) {
    const at = html[i];
    if (quote) {
      if (at === quote) quote = "";
    } else if (at === '"' || at === "'") quote = at;
    else if (at === ">") return i;
  }
  // A quote left open: the first ">" there is.
  const plain = html.indexOf(">", from);
  return plain < 0 ? html.length : plain;
}

/** Past the closing tag of `name`, looked for from `from`; the page's end when it never closes. */
function pastClosing(html: string, name: string, from: number): number {
  for (let at = html.indexOf("</", from); at >= 0; at = html.indexOf("</", at + 2)) {
    const after = at + 2 + name.length;
    if (html.slice(at + 2, after).toLowerCase() === name && !/[a-z0-9-]/i.test(html[after] ?? ">"))
      return tagEnd(html, after) + 1;
  }
  return html.length;
}

/** The first `most` lines of words of an HTML page; none when its words only come once it runs. */
export function htmlLines(page: string, most: number): PageLine[] {
  const body = page.indexOf("<body");
  const html = page.slice(Math.max(0, body), Math.max(0, body) + LOOKS_AT);
  const out: PageLine[] = [];
  /** The line being read. */
  let line = "";
  let kind: PageWords | "item" = "text";
  let mark = "";
  /** The lists it is inside, each with how many of its items came (null: one with no numbers). */
  const lists: (number | null)[] = [];
  let titled = false;

  const read = (from: number, to: number) => {
    if (to <= from) return;
    const words = decoded(html.slice(from, to));
    line += kind === "code" ? words : words.replace(/\s+/g, " ");
  };
  const end = () => {
    const text = (kind === "code" ? line : line.replace(/ {2,}/g, " ").replace(/ ?\n ?/g, "\n")).trim();
    line = "";
    if (!text) return;
    if (kind === "item") {
      out.push({ kind, mark, level: Math.max(0, lists.length - 1), text });
      // What else the item says stands under it, with no mark of its own.
      kind = "text";
    } else out.push({ kind, text });
  };

  let at = 0;
  while (at < html.length && out.length < most) {
    const tag = html.indexOf("<", at);
    if (tag < 0) {
      read(at, html.length);
      break;
    }
    if (html.startsWith("<!--", tag)) {
      read(at, tag);
      const close = html.indexOf("-->", tag + 4);
      at = close < 0 ? html.length : close + 3;
      continue;
    }
    const named = /^<(\/?)([a-z][a-z0-9-]*)/i.exec(html.slice(tag, tag + 40));
    if (!named) {
      // "a < b", or the page's own "<!doctype html>".
      const aside = html[tag + 1] === "!" || html[tag + 1] === "?";
      read(at, aside ? tag : tag + 1);
      at = aside ? tagEnd(html, tag) + 1 : tag + 1;
      continue;
    }
    read(at, tag);
    const opens = named[1] === "";
    const name = (named[2] ?? "").toLowerCase();
    const close = tagEnd(html, tag + named[0].length);
    at = close + 1;
    if (opens && UNREAD.has(name)) {
      if (html[close - 1] !== "/") at = pastClosing(html, name, at);
      continue;
    }
    if (name === "br") line += "\n";
    else if (name === "td" || name === "th") line += " ";
    if (!LINES.has(name)) continue;

    end();
    if (name === "ul" || name === "ol") {
      if (opens) lists.push(name === "ol" ? 0 : null);
      else lists.pop();
    }
    if (name === "hr") out.push({ kind: "rule" });
    else if (HEADINGS.has(name)) {
      // The page's own name is its first main heading.
      kind = opens ? (name === "h1" && !titled ? "title" : "head") : "text";
      if (opens && name === "h1") titled = true;
    } else if (name === "li") {
      kind = opens ? "item" : "text";
      if (opens) {
        const last = lists.length - 1;
        const count = lists[last];
        if (typeof count === "number") lists[last] = count + 1;
        mark = typeof count === "number" ? `${count + 1}.` : "•";
      }
    } else if (name === "blockquote") kind = opens ? "quote" : "text";
    else if (name === "pre") kind = opens ? "code" : "text";
  }
  end();
  return out.slice(0, most);
}
