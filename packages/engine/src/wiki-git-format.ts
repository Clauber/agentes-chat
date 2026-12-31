import { WIKI_LIMITS } from "./wiki";
import { wikiSlug } from "./wiki-links";

/**
 * How a page is written as a Markdown file, and read back (ADR 0319, addendum of 2026-12-28): the title and the tags
 * in the file's header, the YAML between two `---` that Obsidian, GitHub and GBrain read, and links by the file's
 * path. A file keeps every other line of the header it had, and the page's text never shows it.
 */

/** The lines of a header: what it says under each key, where, and how its lines end. */
interface Header {
  lines: string[];
  eol: string;
  /** Each key in lower case, with its first line and the line after its last. */
  keys: Map<string, { from: number; to: number }>;
}

export interface WikiGitNote {
  /** The header as written, to the first line of the text. Null: the file has none. */
  header: string | null;
  /** What it says, when it says it. */
  title: string | null;
  tags: string[] | null;
  aliases: string[];
  body: string;
}

const FENCE = /^---[ \t]*$/;
const KEY = /^(?:"([^"]{1,100})"|'([^']{1,100})'|([\p{L}_][\p{L}\p{N}_ -]{0,99})):(?=\s|$)/u;
const MAX_HEADER_LINES = 1_000;

/** Every line with its own ending, so what isn't changed is written as it was. */
function* linesOf(text: string, from: number): Generator<{ text: string; end: number }> {
  let at = from;
  while (at < text.length) {
    const next = text.indexOf("\n", at);
    const end = next < 0 ? text.length : next + 1;
    yield { text: text.slice(at, next < 0 ? end : next).replace(/\r$/, ""), end };
    at = end;
  }
}

/** The header at the top of a text and where the text after it starts. A rule (`---`) over plain words isn't one. */
function headerOf(text: string): { header: Header; bom: string; end: number } | null {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const lines: string[] = [];
  const keys: Header["keys"] = new Map();
  let open: { from: number; to: number } | null = null;
  let end = -1;
  let first = true;
  for (const line of linesOf(text, bom.length)) {
    if (first) {
      if (!FENCE.test(line.text)) return null;
      first = false;
      continue;
    }
    if (end >= 0) {
      // The empty lines under a header go with it.
      if (line.text.trim()) break;
      end = line.end;
      continue;
    }
    if (FENCE.test(line.text)) {
      if (!keys.size) return null;
      end = line.end;
      continue;
    }
    if (lines.length >= MAX_HEADER_LINES) return null;
    const key = KEY.exec(line.text);
    const at = lines.push(line.text);
    if (key) {
      open = { from: at - 1, to: at };
      keys.set((key[1] ?? key[2] ?? key[3] ?? "").toLowerCase(), open);
    } else if (/^\s*(#|$)/.test(line.text)) {
      if (!line.text.trim()) open = null;
    } else if (open && /^(\s|- |-$)/.test(line.text)) open.to = at;
    else return null;
  }
  if (end < 0) return null;
  const eol = text.slice(0, end).includes("\r\n") ? "\r\n" : "\n";
  return { header: { lines, eol, keys }, bom, end };
}

/** One YAML value on one line, without its quotes or the comment after it. */
function scalar(raw: string): string {
  const value = raw.trim();
  if (value.startsWith('"')) {
    const closing = /^"(?:[^"\\]|\\.)*"/.exec(value)?.[0];
    try {
      return closing ? String(JSON.parse(closing)) : "";
    } catch {
      return closing?.slice(1, -1) ?? "";
    }
  }
  if (value.startsWith("'")) return /^'((?:[^']|'')*)'/.exec(value)?.[1]?.replaceAll("''", "'") ?? "";
  const comment = value.search(/\s#/);
  const plain = (comment >= 0 ? value.slice(0, comment) : value).trim();
  // A value written over several lines, an anchor or nothing: there is no single text to read.
  return /^([|>&*!{]|~$|null$)/i.test(plain) || plain.startsWith("#") ? "" : plain;
}

/** The items of `[a, "b, c"]`. */
function flowItems(raw: string) {
  const inner = raw
    .trim()
    .slice(1, 8_000)
    .replace(/\][^\]]*$/, "");
  return (inner.match(/\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+)/g) ?? []).map(scalar).filter(Boolean);
}

function listOf(header: Header, ...names: string[]): string[] | null {
  const at = names.map((name) => header.keys.get(name)).find(Boolean);
  if (!at) return null;
  const [first = "", ...rest] = header.lines.slice(at.from, at.to);
  const value = first.replace(KEY, "").trim();
  if (value.startsWith("[")) return flowItems([value, ...rest].join(" "));
  if (value && !value.startsWith("#"))
    return scalar(value)
      .split(/[,\s]+/)
      .filter(Boolean);
  return rest.flatMap((line) => {
    const item = /^\s*-\s(.*)$/.exec(line)?.[1];
    return item === undefined ? [] : [scalar(item)].filter(Boolean);
  });
}

/** A title as a page can have it, or null when nothing of it can name one. */
export function wikiGitTitle(raw: string): string | null {
  const title = raw
    .replaceAll("/", "\u2215")
    .replace(/[[\]|#]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, WIKI_LIMITS.title)
    .trim();
  return wikiSlug(title) ? title : null;
}

export const wikiGitTags = (tags: string[]) =>
  [...new Set(tags.map((tag) => tag.trim().replace(/^#/, "").toLowerCase().slice(0, 40)).filter(Boolean))].slice(
    0,
    WIKI_LIMITS.tags,
  );

export function readWikiGitNote(text: string): WikiGitNote {
  const found = headerOf(text);
  if (!found) return { header: null, title: null, tags: null, aliases: [], body: text };
  const { header, end } = found;
  const at = header.keys.get("title");
  const line = at && at.to === at.from + 1 ? (header.lines[at.from] ?? "") : "";
  const tags = listOf(header, "tags", "tag");
  return {
    header: text.slice(0, end),
    title: wikiGitTitle(scalar(line.replace(KEY, ""))),
    tags: tags && wikiGitTags(tags),
    aliases: (listOf(header, "aliases", "alias") ?? []).slice(0, WIKI_LIMITS.tags),
    body: text.slice(end),
  };
}

/** A text as YAML reads it back: plain when nothing in it means something else there. */
function yaml(value: string) {
  const plain =
    /^[\p{L}][\p{L}\p{M}\p{N} _./()+-]*$/u.test(value) && !/^(true|false|yes|no|on|off|null|y|n)$/i.test(value);
  return plain && value === value.trim() ? value : JSON.stringify(value);
}

/**
 * The file's text: the header it had with these lines changed and all the others as they were, then the body. What is
 * null stays as it is, and a file that had no header gets one only when there is something to say.
 */
export function writeWikiGitNote(
  had: string | null,
  change: { title: string | null; tags: string[] | null },
  body: string,
): string {
  const found = had ? headerOf(had) : null;
  const { lines, keys, eol }: Header = found?.header ?? { lines: [], keys: new Map(), eol: "\n" };
  if (change.title === null && change.tags === null) {
    return !had || !body || had.endsWith("\n") ? `${had ?? ""}${body}` : `${had}${eol}${body}`;
  }
  const set = new Map<string, string[]>();
  if (change.title !== null) set.set("title", [`title: ${yaml(change.title.replaceAll("\u2215", "/"))}`]);
  if (change.tags !== null) {
    const name = keys.has("tags") || !keys.has("tag") ? "tags" : "tag";
    const at = keys.get(name);
    // A list written one item a line stays that way.
    const byLine = at && at.to > at.from + 1 && !lines[at.from]?.includes("[");
    const items = change.tags.map(yaml);
    set.set(
      name,
      byLine && items.length ? [`${name}:`, ...items.map((item) => `  - ${item}`)] : [`${name}: [${items.join(", ")}]`],
    );
  }
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const [name, at] = [...keys].find(([key, range]) => range.from === i && set.has(key)) ?? [];
    if (!name || !at) out.push(lines[i] ?? "");
    else {
      out.push(...(set.get(name) ?? []));
      set.delete(name);
      i = at.to - 1;
    }
  }
  const added = [...set.values()].flat();
  const header = [...(found ? out : []), ...added];
  // The empty lines the file had under its header, or one.
  const under = had && found ? had.slice(had.lastIndexOf("---") + 3) : `${eol}${eol}`;
  return `${found?.bom ?? ""}---${eol}${header.join(eol)}${eol}---${under || (body ? eol : "")}${body}`;
}
