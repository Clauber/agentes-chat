import type { WikiPageSummary } from "@agenteschat/client";
import {
  type Callout,
  calloutOf,
  headingOf,
  indentOf,
  nestLevel,
  parseWikiToken,
  TABLE_FILL_MAX,
  type TableAlign,
  tableAt,
  tableFill,
} from "@agenteschat/client/lib/markdown";
import { type WikiFolder, wikiTree } from "@agenteschat/client/lib/wiki";
import { type Replaced, replacedOf } from "@agenteschat/ui/replaced";
import { fold } from "@agenteschat/ui/search";
import { type Inline, parseInline } from "../chat/logic";

/**
 * The wiki on the phone: its pages by folder, the search, and a page's text split into blocks with its `[[links]]` and
 * tasks. Pure: the screens draw it.
 */

/** Pages of the wiki's list that stand together. */
export interface WikiGroup {
  /**
   * `pinned`: the ones the workspace pinned. `pages`: the ones right here, in no folder of their own. `folder`: what one
   * of the folders here holds. `read`: the ones last opened on this phone. `found`: what the words typed find.
   */
  kind: "pinned" | "pages" | "folder" | "read" | "found";
  /** The folder's path; the others have only their kind. */
  key: string;
  /** The folder's name, "" for the others. */
  name: string;
  /** How many pages there are in all, a folder's own folders' too. */
  count: number;
  items: WikiPageSummary[];
  /** How many more a folder has than it shows here. */
  more: number;
}

/** As many of a folder's pages as stand under its name, among other folders. The folder itself has them all. */
export const FOLDER_SHOWS = 5;

/** As many letters as a page's title takes (the server's own limit). */
export const WIKI_TITLE = { max: 200 };

/** A title as typed, as the server keeps it: one space between words. */
export const cleanTitle = (typed: string) => typed.replace(/\s+/g, " ").trim();

/** Whether a title has what means something else in a link to it (`[[title#part|words]]`): the server refuses it. */
export const brokenTitle = (title: string) => /[[\]|#]/.test(title);

/** Whether a page may be called that. */
export const goodTitle = (title: string) => title !== "" && title.length <= WIKI_TITLE.max && !brokenTitle(title);

/** Every page of a folder: its own by name, then those of the folders in it, in the tree's order. */
const allIn = (f: WikiFolder<WikiPageSummary>): WikiPageSummary[] => [...f.pages, ...f.folders.flatMap(allIn)];

/** A folder of the tree by its path ("" = the root), or null when no page lives there any more. */
function folderAt(pages: WikiPageSummary[], path: string): WikiFolder<WikiPageSummary> | null {
  let node: WikiFolder<WikiPageSummary> | undefined = wikiTree(pages);
  for (const part of path.split("/").filter(Boolean)) {
    node = node?.folders.find((f) => f.name === part);
  }
  return node ?? null;
}

/**
 * The wiki's pages, or a folder's (`folder`), by where they are: the pinned ones, the pages right here, then each folder
 * with the first of its pages, or with all of them (`whole`, by its path). Pages here that are more than a folder shows
 * come after the folders, so none of these is far from the top. A pinned page isn't said again in its folder, unless
 * the folder has no other. Null: no page is here any more.
 */
export function wikiGroups(
  pages: WikiPageSummary[],
  folder = "",
  whole: (folder: string) => boolean = () => false,
): WikiGroup[] | null {
  const node = pages.length > 0 ? folderAt(pages, folder) : null;
  if (!node) return null;
  const pinned = folder ? [] : pages.filter((p) => p.pinned).sort(byTitle);
  const said = new Set(pinned.map((p) => p.id));
  const here = node.pages.filter((p) => !said.has(p.id));
  const own = wholeGroup("pages", here);
  const folders = node.folders.map((f): WikiGroup => {
    const all = allIn(f);
    const others = all.filter((p) => !said.has(p.id));
    const its = others.length > 0 ? others : all;
    const items = whole(f.path) ? its : its.slice(0, FOLDER_SHOWS);
    return { kind: "folder", key: f.path, name: f.name, count: all.length, items, more: its.length - items.length };
  });
  return [wholeGroup("pinned", pinned), ...(here.length > FOLDER_SHOWS ? [...folders, own] : [own, ...folders])].filter(
    (g) => g.items.length > 0,
  );
}

const wholeGroup = (kind: Exclude<WikiGroup["kind"], "folder">, items: WikiPageSummary[]): WikiGroup => ({
  kind,
  key: kind,
  name: "",
  count: items.length,
  items,
  more: 0,
});

/** A wiki with more pages than this begins with the ones last read: in a smaller one they are in sight anyway. */
const BIG = 12;

/**
 * What the wiki's list, or a folder's, shows: what the words typed (`q`) find there, else its pages by where they are
 * (`wikiGroups`), a big wiki's after the ones last read on this phone (`read`: their slugs, newest first). Those are a
 * short way back to them: they stand in their own group too. Empty: nothing was found.
 */
export function wikiList(
  pages: WikiPageSummary[],
  {
    folder = "",
    q = "",
    read = [],
    whole,
  }: { folder?: string; q?: string; read?: string[]; whole?: (folder: string) => boolean },
): WikiGroup[] | null {
  const groups = wikiGroups(pages, folder, whole);
  if (!groups) return null;
  if (q.trim()) {
    const found = searchWiki(
      pages.filter((p) => inFolder(p, folder)),
      q,
    );
    return found.length > 0 ? [wholeGroup("found", found)] : [];
  }
  const unpinned = !folder && pages.length > BIG ? pages.filter((p) => !p.pinned) : [];
  const lately = continueReading(unpinned, read);
  return lately.length > 0 ? [wholeGroup("read", lately), ...groups] : groups;
}

/** Whether a page is in a folder, or in one inside it. */
export const inFolder = (p: Pick<WikiPageSummary, "folder">, folder: string) =>
  folder === "" || p.folder === folder || p.folder.startsWith(`${folder}/`);

/** Where a page is, seen from a list of `at`'s pages: "" for one right there. */
export function elsewhere(p: Pick<WikiPageSummary, "folder">, at: string): string {
  if (p.folder === at) return "";
  return at && inFolder(p, at) ? p.folder.slice(at.length + 1) : p.folder;
}

/**
 * Whether a page's own list of who edits it, if it has one, takes me: by name or by a role. Whoever administers the
 * workspace edits every page, so that is asked apart.
 */
export const onEditors = (p: Pick<WikiPageSummary, "editors">, meId: string | null, roleIds: readonly string[]) =>
  !p.editors ||
  (meId !== null && p.editors.userIds.includes(meId)) ||
  p.editors.roleIds.some((id) => roleIds.includes(id));

/** A folder's path as it is read: "Processos/Vendas" → "Processos / Vendas". */
export const pathSaid = (folder: string) => folder.split("/").filter(Boolean).join(" / ");

/** A folder's name, without where it is. */
export const folderName = (folder: string) => folder.split("/").pop() ?? folder;

/** A folder as typed, as the server keeps it: one space between words, no empty level. */
export const cleanFolder = (folder: string) =>
  folder
    .split("/")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("/");

const byTitle = (a: WikiPageSummary, b: WikiPageSummary) => a.title.localeCompare(b.title);

/** Pages whose title, folder, tags or opening text have every word typed (case and accents ignored). */
export function searchWiki(pages: WikiPageSummary[], q: string): WikiPageSummary[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const hay = (p: WikiPageSummary) => fold([p.title, p.folder, p.tags.join(" "), p.excerpt ?? ""].join(" "));
  const titleHit = (p: WikiPageSummary) => words.every((w) => fold(p.title).includes(w));
  return pages
    .filter((p) => {
      const h = hay(p);
      return words.every((w) => h.includes(w));
    })
    .sort((a, b) => Number(titleHit(b)) - Number(titleHit(a)) || byTitle(a, b));
}

/** Pages whose title starts with (then contains) what follows `[[`, for the editor's suggestions. */
export function suggestPages(pages: WikiPageSummary[], query: string, limit = 5): WikiPageSummary[] {
  const q = fold(query.trim());
  const starts = pages.filter((p) => fold(p.title).startsWith(q));
  const has = q ? pages.filter((p) => !fold(p.title).startsWith(q) && fold(p.title).includes(q)) : [];
  return [...starts.sort(byTitle), ...has.sort(byTitle)].slice(0, limit);
}

/**
 * A run of a line: words with the chat's marks, or a `[[link]]` with its target and its
 * label, in the emphasis around it.
 */
export type DocRun = { kind: "text"; inline: Inline[] } | { kind: "link"; title: string; label: Inline };

/** A block of a page as the reader draws it; `line` is where a task sits in the text (to check it). */
export type DocBlock =
  | { kind: "heading"; level: number; runs: DocRun[] }
  | { kind: "paragraph"; runs: DocRun[] }
  /** `level`: how deep it is nested under the items above it (0 at its list's own depth). */
  | { kind: "bullet"; runs: DocRun[]; ordinal: string | null; level: number }
  | { kind: "task"; runs: DocRun[]; done: boolean; line: number; level: number }
  | { kind: "quote"; runs: DocRun[] }
  /** A quote that says what it is (`> [!tip] Title`): its title and the lines under it, either of them empty. */
  | { kind: "callout"; look: Callout["look"]; title: DocRun[]; runs: DocRun[] }
  /** What says that another page holds instead of this one, or of a part of it. */
  | { kind: "replaced"; replaced: Replaced }
  | { kind: "code"; text: string }
  /** `fill`, only when the page's tables share what they may fill in (`tableFill`). */
  | { kind: "table"; header: string[]; rows: string[][]; align: TableAlign[]; fill?: number }
  | { kind: "rule" };

/**
 * Holds a `[[link]]`'s place while the marks around it are read: no space at its ends, so a mark opens and closes right
 * beside it, and `<` ends an address.
 */
const HELD = "<\v>";

/** A line's `[[links]]` apart from its words; an embed (`![[foto.png]]`) stays as its name, in italics. */
export function docRuns(text: string): DocRun[] {
  const links: string[] = [];
  const held = text
    .replaceAll("\v", " ")
    .replace(/!\[\[([^[\]\n]+)\]\]/g, (tok) => `_${parseWikiToken(tok.slice(1)).label}_`)
    .replace(/\[\[([^[\]\n]+)\]\]/g, (tok) => {
      links.push(tok);
      return HELD;
    });
  const out: DocRun[] = [];
  const words = (span: Inline) => {
    const prev = out.at(-1);
    if (prev?.kind === "text") prev.inline.push(span);
    else out.push({ kind: "text", inline: [span] });
  };
  // Nothing opens inside code or a link's own words: a `[[link]]` there stays as typed.
  const typed = (piece: string) => piece.replaceAll(HELD, () => links.shift() ?? "");
  for (const span of parseInline(held)) {
    if (span.kind === "link" && span.words) {
      const own = span.words.map((w) => ({ ...w, text: typed(w.text) }));
      words({ ...span, text: own.map((w) => w.text).join(""), words: own });
      continue;
    }
    if (span.kind === "code" || span.kind === "link") {
      words({ ...span, text: typed(span.text) });
      continue;
    }
    for (const [i, piece] of span.text.split(HELD).entries()) {
      if (i > 0) {
        const { title, label } = parseWikiToken(links.shift() ?? "");
        const shown = label === title ? label.replace(/#.*$/, "").trim() : label;
        out.push({ kind: "link", title, label: { ...span, text: shown } });
      }
      if (piece) words({ ...span, text: piece });
    }
  }
  return out;
}

/** What a quote's line begins with. */
const QUOTED = /^\s*>\s?/;

/** The lines of one quote, without their marks. */
function quoteOf(said: string[]): DocBlock {
  const replaced = replacedOf(said);
  if (replaced) return { kind: "replaced", replaced };
  const callout = calloutOf(said[0] ?? "");
  if (!callout) return { kind: "quote", runs: docRuns(said.join("\n")) };
  return {
    kind: "callout",
    look: callout.look,
    title: docRuns(callout.title),
    runs: docRuns(said.slice(1).join("\n").trim()),
  };
}

/** A page's text as blocks: headings, paragraphs, lists, tasks, quotes, code (fenced), tables and rules. */
export function docBlocks(body: string): DocBlock[] {
  const out: DocBlock[] = [];
  const lines = body.split("\n");
  let para: string[] = [];
  // The indents of the list levels open above the line (`nestLevel`).
  let open: number[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "paragraph", runs: docRuns(para.join("\n")) });
    para = [];
  };
  for (let n = 0; n < lines.length; n++) {
    const line = (lines[n] ?? "").trimEnd();
    const fence = /^```/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      n++;
      while (n < lines.length && !/^```/.test(lines[n] ?? "")) code.push(lines[n++] ?? "");
      out.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const table = tableAt(lines, n);
    if (table) {
      flush();
      out.push({ ...table.table, kind: "table" });
      n = table.next - 1;
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flush();
      out.push({ kind: "rule" });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const task = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s?(.*)$/.exec(line);
    const bullet = /^\s*(?:[-*+•]|(\d+)[.)])\s+(.*)$/.exec(line);
    const level = task || bullet ? nestLevel(indentOf(line), open) : 0;
    // Words at the margin end the list; indented ones are an item's own lines.
    if (!task && !bullet && indentOf(line) === 0) open = [];
    if (heading) {
      flush();
      out.push({ kind: "heading", level: heading[1]?.length ?? 2, runs: docRuns(heading[2] ?? "") });
    } else if (task) {
      flush();
      out.push({ kind: "task", runs: docRuns(task[2] ?? ""), done: task[1] !== " ", line: n, level });
    } else if (bullet) {
      flush();
      out.push({ kind: "bullet", runs: docRuns(bullet[2] ?? ""), ordinal: bullet[1] ?? null, level });
    } else if (QUOTED.test(line)) {
      flush();
      const said: string[] = [];
      for (; QUOTED.test(lines[n] ?? ""); n++) said.push((lines[n] ?? "").replace(QUOTED, "").trimEnd());
      n--;
      out.push(quoteOf(said));
    } else para.push(line);
  }
  flush();
  const fill = tableFill([body], () => out);
  return fill === TABLE_FILL_MAX ? out : out.map((b) => (b.kind === "table" ? { ...b, fill } : b));
}

/** A slug from a link or the route (URL keys only: letters, digits, dots, dashes and slashes). */
export const isWikiSlug = (s: unknown): s is string =>
  typeof s === "string" && s.length > 0 && s.length <= 300 && /^[\p{L}\p{N}./_-]+$/u.test(s);

/** The route's slug, decoded, or null when it isn't one. */
export function wikiSlugOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const slug = decodeURIComponent(raw);
    return isWikiSlug(slug) ? slug : null;
  } catch {
    return null;
  }
}

/** Every folder there is, as a tree read from its top: how deep each stands. A page's folder is picked from it. */
export function folderOutline(pages: WikiPageSummary[]): { path: string; name: string; depth: number }[] {
  const under = (f: WikiFolder<WikiPageSummary>, depth: number): ReturnType<typeof folderOutline> =>
    f.folders.flatMap((sub) => [{ path: sub.path, name: sub.name, depth }, ...under(sub, depth + 1)]);
  return under(wikiTree(pages), 0);
}

/** How many pages "Continuar lendo" shows, and how many this phone remembers per workspace. */
export const CONTINUE_COUNT = 3;
const RECENT_KEPT = 12;

/** The remembered recents (org id → slugs, newest first), from what storage holds; anything else reads as none. */
export function parseRecents(raw: string | null): Record<string, string[]> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([org, slugs]) => [
        org,
        Array.isArray(slugs) ? slugs.filter((s): s is string => typeof s === "string") : [],
      ]),
    );
  } catch {
    return {};
  }
}

/** The recents after opening `slug` in `orgId`: first, once, the oldest let go past what is kept. */
export function withRecent(recents: Record<string, string[]>, orgId: string, slug: string) {
  const list = [slug, ...(recents[orgId] ?? []).filter((s) => s !== slug)].slice(0, RECENT_KEPT);
  return { ...recents, [orgId]: list };
}

/** "Continuar lendo": the pages last opened that still exist, newest first. */
export function continueReading(pages: WikiPageSummary[], slugs: string[], count = CONTINUE_COUNT) {
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  return slugs.flatMap((s) => bySlug.get(s) ?? []).slice(0, count);
}

/** The line where a page's text begins by saying its title again. -1: it doesn't. */
function titleLine(lines: string[], title: string) {
  const first = lines.findIndex((l) => l.trim() !== "");
  const heading = first >= 0 ? headingOf(lines[first] ?? "") : null;
  if (!heading?.title || heading.level > 2) return -1;
  return heading.title.toLowerCase() === title.trim().toLowerCase() ? first : -1;
}

/**
 * A page's text without its first heading when that heading is only the title again (the title is already above
 * it). The line stays, blank, so a task's line number still points at the same line.
 */
export function withoutTitleHeading(body: string, title: string) {
  const lines = body.split("\n");
  const at = titleLine(lines, title);
  if (at < 0) return body;
  lines[at] = "";
  return lines.join("\n");
}

/**
 * The same text in two, to be written: that heading (`lead`), which isn't shown and goes back before the words as the
 * page is saved, and the words.
 */
export function splitTitleHeading(body: string, title: string): { lead: string; words: string } {
  const lines = body.split("\n");
  const at = titleLine(lines, title);
  if (at < 0) return { lead: "", words: body };
  const next = lines.findIndex((l, i) => i > at && l.trim() !== "");
  if (next < 0) return { lead: `${lines[at]}\n\n`, words: "" };
  return { lead: `${lines.slice(0, next).join("\n")}\n`, words: lines.slice(next).join("\n") };
}
