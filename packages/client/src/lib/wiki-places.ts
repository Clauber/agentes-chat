import { fold } from "@agenteschat/ui/search";
import type { Member, OrgRole, WikiFolderState, WikiPageSummary } from "../api/types";
import { administers } from "./roles";
import { OPEN_WIKI_ACCESS, type WikiAccess, type WikiFolder, wikiAccessLimited, wikiTree } from "./wiki";

/**
 * Where the wiki's pages are and who opens each place, for the web and the phone: the folders with what is in them, the
 * search over both, and the access of a page or a folder in a few words. Pure: the screens draw it.
 */

/** A folder's name, without where it is. */
export const folderName = (folder: string) => folder.split("/").pop() ?? folder;

/** The folder a folder is in; "" = the wiki's root. */
export const parentFolder = (folder: string) => folder.split("/").slice(0, -1).join("/");

/** A folder's path as it is read: "Processos/Vendas" → "Processos / Vendas". */
export const pathSaid = (folder: string) => folder.split("/").filter(Boolean).join(" / ");

/** A folder as typed, as the server keeps it: one space between words, no empty level. */
export const cleanFolder = (folder: string) =>
  folder
    .split("/")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("/");

/** The folder and each one over it, nearest first, without the root: "A/B" → "A/B", "A". */
export const folderChain = (folder: string): string[] => {
  const parts = folder.split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, parts.length - i).join("/"));
};

/** Whether a page is in a folder, or in one inside it. */
export const inFolder = (p: Pick<WikiPageSummary, "folder">, folder: string) =>
  folder === "" || p.folder === folder || p.folder.startsWith(`${folder}/`);

/**
 * The wiki's folders with their pages, the ones made by hand that have none too. An access left behind by a folder that
 * is gone is no folder.
 */
export const wikiPlaces = (pages: WikiPageSummary[], folders: readonly WikiFolderState[] = []) =>
  wikiTree(
    pages,
    folders.filter((f) => f.made).map((f) => f.folder),
  );

/** A folder of the tree by its path ("" = the root); undefined when nothing is there any more. */
export function folderAt<T>(root: WikiFolder<T>, path: string): WikiFolder<T> | undefined {
  let node: WikiFolder<T> | undefined = root;
  for (const part of path.split("/").filter(Boolean)) node = node?.folders.find((f) => f.name === part);
  return node;
}

/** Every page of a folder: its own, then those of the folders in it, in the tree's order. */
export const pagesIn = <T>(f: WikiFolder<T>): T[] => [...f.pages, ...f.folders.flatMap((sub) => pagesIn(sub))];

/** Every folder under this one, each before the ones in it. */
export const foldersIn = <T>(f: WikiFolder<T>): WikiFolder<T>[] => f.folders.flatMap((sub) => [sub, ...foldersIn(sub)]);

export type WikiSort = "recent" | "name";
type Sorted = Pick<WikiPageSummary, "title" | "updatedAt">;
export const sortPages = <T extends Sorted>(pages: readonly T[], by: WikiSort): T[] =>
  [...pages].sort((a, b) =>
    by === "name"
      ? a.title.localeCompare(b.title)
      : b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title),
  );

const wordsOf = (q: string) => fold(q).split(/\s+/).filter(Boolean);

/**
 * Pages whose title, folder, tags or opening text have every word typed (case and accents ignored), those whose title
 * does first. A word that starts with "#" is a tag, or the start of one.
 */
export function searchWiki(pages: WikiPageSummary[], q: string): WikiPageSummary[] {
  const words = wordsOf(q);
  if (words.length === 0) return [];
  const titled = (p: WikiPageSummary) => words.every((w) => fold(p.title).includes(w));
  return pages
    .filter((p) => {
      const said = fold([p.title, p.folder, p.tags.join(" "), p.excerpt ?? ""].join(" "));
      const tags = p.tags.map(fold);
      return words.every((w) => (w[0] === "#" ? tags.some((tag) => tag.startsWith(w.slice(1))) : said.includes(w)));
    })
    .sort((a, b) => Number(titled(b)) - Number(titled(a)) || a.title.localeCompare(b.title));
}

/** The folders whose own name has every word typed. */
export function searchFolders<T>(root: WikiFolder<T>, q: string): WikiFolder<T>[] {
  const words = wordsOf(q);
  return words.length === 0 ? [] : foldersIn(root).filter((f) => words.every((w) => fold(f.name).includes(w)));
}

// ── Who opens it ─────────────────────────────────────────────────────────────

/** An access and where it comes from: a folder's path, "" for the wiki, or null for one of the page's or folder's own. */
export interface WikiAccessFrom {
  access: WikiAccess;
  from: string | null;
}

const lists = (a: Partial<WikiAccess>): WikiAccess => ({
  audience: a.audience ?? null,
  agentIds: a.agentIds ?? null,
  editors: a.editors ?? null,
  agentEditorIds: a.agentEditorIds ?? null,
});

/** The access over a folder: the nearest one that has its own, else the open wiki. */
export function accessOver(folders: readonly WikiFolderState[], folder: string): WikiAccessFrom {
  for (const path of [...folderChain(folder).slice(1), ""]) {
    const set = folders.find((f) => f.folder === path)?.access;
    if (set) return { access: lists(set), from: path };
  }
  return { access: OPEN_WIKI_ACCESS, from: "" };
}

/** A folder's access ("" = the wiki's). The wiki's is always its own: nothing is over it. */
export function folderAccess(folders: readonly WikiFolderState[], folder: string): WikiAccessFrom {
  const set = folders.find((f) => f.folder === folder)?.access;
  if (set) return { access: lists(set), from: null };
  return folder ? accessOver(folders, folder) : { access: OPEN_WIKI_ACCESS, from: null };
}

/** What is in `folder` has when it follows it, and the folder ("" = the wiki) that decides it. */
export const accessIn = (folders: readonly WikiFolderState[], folder: string): WikiAccessFrom & { from: string } => {
  const { access, from } = folderAccess(folders, folder);
  return { access, from: from ?? folder };
};

/** A page's access: its own, or its folder's. A page nobody limited, in a folder nobody limited, follows the wiki. */
export function pageAccess(page: WikiPageSummary, folders: readonly WikiFolderState[]): WikiAccessFrom {
  const access = lists(page);
  if (page.audienceFolder !== null && page.audienceFolder !== undefined) return { access, from: page.audienceFolder };
  return wikiAccessLimited(access) ? { access, from: null } : accessIn(folders, page.folder);
}

export interface WikiTeam {
  members: readonly Pick<Member, "userId" | "role" | "roleIds">[];
  roles: readonly OrgRole[];
  agents: readonly { id: string }[];
}

/** Who opens it, by id: whoever administers the workspace always does, the rest by the access's lists. */
export function wikiReach(access: WikiAccess, { members, roles, agents }: WikiTeam) {
  const { audience, agentIds } = access;
  return {
    people: members
      .filter(
        (m) =>
          !audience ||
          audience.userIds.includes(m.userId) ||
          audience.roleIds.some((id) => (m.roleIds ?? []).includes(id)) ||
          administers(m, roles),
      )
      .map((m) => m.userId),
    agents: agents.filter((a) => !agentIds || agentIds.includes(a.id)).map((a) => a.id),
  };
}

/**
 * An access in one word: `restricted`: only some people open it. `view`: everyone opens it, some edit. `people`: every
 * person edits, not every agent. `open`: everyone edits.
 */
export type WikiAccessKind = "open" | "people" | "view" | "restricted";
export const wikiAccessKind = (a: WikiAccess): WikiAccessKind =>
  a.audience ? "restricted" : a.editors ? "view" : a.agentIds || a.agentEditorIds ? "people" : "open";
