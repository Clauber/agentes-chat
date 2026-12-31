import { wikiSlug } from "./wiki-links";

/**
 * Links in a page and in its file (ADR 0319, addendum of 2026-12-28). A page names another by its title,
 * `[[Release notes]]`, which only means something inside the wiki. A file names it by where it is,
 * `[[wiki/Team/release-notes|Release notes]]`, from the repository's root down: Obsidian and GBrain open the whole
 * repository, and GBrain finds no page by less than its full path. Files also link the way GitHub shows,
 * `[notes](../Team/release-notes.md)`. The three say the same thing, so they are compared in one form in between,
 * and each side keeps the links it already had written its own way.
 */
export interface WikiGitLinkTarget {
  path: string;
  title: string;
  slug: string;
  /** Earlier addresses of the page, and other names its file gives it. */
  aliases: string[];
}

type Side = "wiki" | "file";
interface Link {
  target: WikiGitLinkTarget;
  section: string;
  /** What it shows, or "" when that is the page's own title. */
  label: string;
}

/** Never in a text a sync reads: a link in the form in between is wrapped in it. */
const MARK = "\u0001";
const WIKI_LINK = /(?<!!)\[\[([^[\]\n]+)\]\]/g;
const MARKDOWN_LINK = /(?<!!)\[([^[\]\n]+)\]\(([^()\s]+)\)/g;
const MARKED = new RegExp(
  `\\[\\[${MARK}([^${MARK}\\n]*)${MARK}([^${MARK}\\n]*)${MARK}([^${MARK}\\n]*)${MARK}\\]\\]`,
  "g",
);

/** Changes what is outside code: a link inside a code block or `inline code` is an example, never a link. */
function outsideCode(text: string, change: (part: string) => string): string {
  if (!text.includes("`")) return change(text);
  const out: string[] = [];
  let from = 0;
  let at = text.indexOf("`");
  let fences = true;
  while (at >= 0) {
    let end = -1;
    if (fences && text.startsWith("```", at)) {
      const close = text.indexOf("```", at + 3);
      if (close < 0) fences = false;
      else end = close + 3;
    }
    if (end < 0) {
      const close = text.indexOf("`", at + 1);
      const line = text.indexOf("\n", at + 1);
      if (close > 0 && (line < 0 || close < line)) end = close + 1;
    }
    if (end < 0) {
      at = text.indexOf("`", at + 1);
      continue;
    }
    out.push(change(text.slice(from, at)), text.slice(at, end));
    from = end;
    at = text.indexOf("`", end);
  }
  out.push(change(text.slice(from)));
  return out.join("");
}

const withoutExtension = (path: string) => path.replace(/\.(md|markdown)$/i, "");
const pathKey = (path: string) => withoutExtension(path).normalize("NFC").toLowerCase();

/** `../Team/notes` from `People/ana.md` → `Team/notes`. Null when it leaves the folder that syncs. */
function resolvePath(from: string, target: string): string | null {
  const parts = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join("/");
}

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * @param targets The pages that have a file.
 * @param others Addresses of the pages that don't travel: a link to one of them stays as it is written.
 * @param directory The folder of the repository that syncs, which a link may name too.
 */
export function wikiGitLinks(targets: WikiGitLinkTarget[], others: Iterable<string>, directory: string) {
  const byPath = new Map<string, WikiGitLinkTarget>();
  /** By the file's own name, as Obsidian opens a link with no folder. Null when two files have it. */
  const byLeaf = new Map<string, WikiGitLinkTarget | null>();
  const bySlug = new Map<string, WikiGitLinkTarget | null>();
  const byAlias = new Map<string, WikiGitLinkTarget>();
  for (const slug of others) bySlug.set(slug, null);
  for (const target of targets) {
    const key = pathKey(target.path);
    const leaf = key.slice(key.lastIndexOf("/") + 1);
    byPath.set(key, target);
    byLeaf.set(leaf, byLeaf.has(leaf) ? null : target);
    bySlug.set(target.slug, target);
    for (const alias of target.aliases) {
      const slug = wikiSlug(alias);
      if (slug && !byAlias.has(slug)) byAlias.set(slug, target);
    }
  }
  const root = directory === "." ? "" : `${directory}/`;
  const prefix = root && `${pathKey(directory)}/`;

  const named = (title: string) => {
    const slug = wikiSlug(title);
    const page = bySlug.get(slug);
    return page === undefined ? byAlias.get(slug) : (page ?? undefined);
  };
  /** A path may start at the repository's root or at the folder that syncs: which one is tried first. */
  const placed = (path: string, first: "root" | "folder") => {
    const key = pathKey(path.replace(/^\.?\//, ""));
    const fromRoot = prefix && key.startsWith(prefix) ? byPath.get(key.slice(prefix.length)) : undefined;
    return first === "root" ? (fromRoot ?? byPath.get(key)) : (byPath.get(key) ?? fromRoot);
  };
  const find = (side: Side, name: string) =>
    side === "wiki"
      ? named(name)
      : (placed(name, "root") ?? (name.includes("/") ? undefined : byLeaf.get(pathKey(name))) ?? named(name));

  function wikiLink(side: Side, inner: string): Link | null {
    const bar = inner.indexOf("|");
    const written = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
    const hash = written.indexOf("#");
    const name = (hash >= 0 ? written.slice(0, hash) : written).trim();
    const target = name ? find(side, name) : undefined;
    if (!target) return null;
    const label = bar >= 0 ? inner.slice(bar + 1).trim() : "";
    // With no words of its own, a link in a page shows the name as written, and one in a file shows a path.
    const shown = label || (side === "wiki" ? name : target.title);
    return {
      target,
      section: hash >= 0 ? written.slice(hash + 1).trim() : "",
      label: shown === target.title ? "" : shown,
    };
  }

  function markdownLink(path: string, label: string, address: string): Link | null {
    const href = address.replace(/^<|>$/g, "");
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) return null;
    const hash = href.indexOf("#");
    const file = decoded(hash >= 0 ? href.slice(0, hash) : href);
    if (!/\.(md|markdown)$/i.test(file)) return null;
    const at = resolvePath(path, file);
    const target = at === null ? undefined : placed(at, file.startsWith("/") ? "root" : "folder");
    if (!target) return null;
    const shown = label.trim();
    return {
      target,
      section: hash >= 0 ? decoded(href.slice(hash + 1)) : "",
      label: shown === target.title ? "" : shown,
    };
  }

  const mark = ({ target, section, label }: Link) => `[[${MARK}${target.path}${MARK}${section}${MARK}${label}${MARK}]]`;

  /** Each link of a text, with what it says in the form in between. */
  function read(text: string, path: string, side: Side, seen?: (link: string, raw: string) => void) {
    if (!text.includes("](") && !text.includes("[[")) return text;
    const replace = (raw: string, link: Link | null) => {
      if (!link) return raw;
      const marked = mark(link);
      seen?.(marked, raw);
      return marked;
    };
    return outsideCode(text, (part) =>
      part
        .replace(MARKDOWN_LINK, (raw, label: string, address: string) =>
          replace(raw, markdownLink(path, label, address)),
        )
        .replace(WIKI_LINK, (raw, inner: string) =>
          inner.startsWith(MARK) ? raw : replace(raw, wikiLink(side, inner)),
        ),
    );
  }

  function written(side: Side, target: WikiGitLinkTarget, section: string, label: string) {
    const at = section ? `#${section}` : "";
    const path = `${root}${withoutExtension(target.path)}`;
    // A path with one of these can't be told apart inside a link: the title still finds the page.
    if (side === "file" && !/[[\]|#]/.test(path)) return `[[${path}${at}|${label || target.title}]]`;
    // Two pages may have one title: only the first is found by it.
    const name = wikiSlug(target.title) === target.slug ? target.title : target.slug;
    const words = label || target.title;
    return words === name ? `[[${name}${at}]]` : `[[${name}${at}|${words}]]`;
  }

  return {
    /** A text with its links in the form in between, to compare or merge with the other side's. */
    read: (text: string, path: string, side: Side) => read(text, path, side),
    /** The text for one side: a link it already had in `source` stays as it was written there. */
    write(marked: string, path: string, side: Side, source = "") {
      if (!marked.includes(MARK)) return marked;
      const kept = new Map<string, string>();
      read(source, path, side, (link, raw) => {
        if (!kept.has(link)) kept.set(link, raw);
      });
      return marked.replace(MARKED, (link, at: string, section: string, label: string) => {
        const target = byPath.get(pathKey(at));
        return kept.get(link) ?? (target ? written(side, target, section, label) : link);
      });
    },
  };
}
export type WikiGitLinks = ReturnType<typeof wikiGitLinks>;
