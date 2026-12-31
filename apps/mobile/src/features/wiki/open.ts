import type { WikiPageSummary } from "@agenteschat/client";
import { router } from "@/ui/navigation";

/** The ways into the wiki's screens, from its own and from whoever leads to one. */

/** A page's own (its slug in the path, encoded: a slug may carry its folder). */
export const wikiPageHref = (slug: string) => `/wiki/${encodeURIComponent(slug)}` as const;

export const openWikiPage = (slug: string) => router.push(wikiPageHref(slug));

/** A folder's pages. */
export const openWikiFolder = (folder: string) => router.push({ pathname: "/wiki", params: { folder } });

/** What a page was, version by version. */
export const openWikiHistory = (slug: string) => router.push({ pathname: "/wiki-history", params: { slug } });

/** "New page", with a title already (a link to a page that doesn't exist yet) or a folder. */
export const newWikiPage = (params: { title?: string; folder?: string } = {}) =>
  router.push({ pathname: "/wiki-new", params });

/** Writing a page: an existing one by slug, or a new one with its title and folder (`who`: the people it is for). */
export const writeWikiPage = (params: { slug: string } | { title: string; folder: string; who?: string }) =>
  router.push({ pathname: "/wiki-write", params });

/** The map of the pages and their links. */
export const openWikiMap = () => router.push("/wiki-map");

export const openWikiTrash = () => router.push("/wiki-trash");

/** A page by the `[[title]]` of a link: opens it, or offers to make it. */
export const openWikiLink = (title: string, page: WikiPageSummary | undefined) =>
  page ? openWikiPage(page.slug) : newWikiPage({ title });

/** The wiki's Git sync, or one folder's of several. */
export const openWikiGitSync = (sync?: string) =>
  router.push({ pathname: "/wiki-git-sync", params: sync ? { sync } : {} });

/** Connecting the wiki or a folder of it to a repository. */
export const openWikiGitConnect = (folder?: string) =>
  router.push({ pathname: "/wiki-git-connect", params: folder ? { folder } : {} });

/** Joining a page's two versions by hand. */
export const openWikiGitJoin = (id: string) => router.push({ pathname: "/wiki-git-join", params: { id } });
