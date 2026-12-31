import { and, type Database, eq, isNull, not, or, type SQL, schema, sql } from "@agenteschat/db";
import { limitedWikiFolders, underWikiFolder } from "./wiki";

const { wikiPages: pages, wikiGitSyncs: syncs } = schema;
type Sync = typeof syncs.$inferSelect;

/** What one sync carries now. Several can share a wiki, and each page has one of them at most. */
export interface WikiGitScope {
  /** Its pages, as a condition over `wiki_pages`. */
  pages: SQL;
  /** Everything in its folder that no other sync has: its pages, and the ones that stay in the wiki. */
  around: SQL;
  /** What of that it may send for who sees it. A locked page is in it: the lock only stops its changes. */
  shown: SQL;
  /** Whether a file whose page would land in this wiki folder is one it brings. */
  takes: (folder: string) => boolean;
  /** The folder whose access its pages may have, when it carries a limited one. */
  within: string | null;
  /** Its folder is limited to part of the workspace. */
  limited: boolean;
  /** The sync that carries pages of this wiki folder, itself or another. */
  ownerOf: (folder: string) => string | null;
}

const inside = (folder: string, parent: string) => !parent || folder === parent || folder.startsWith(`${parent}/`);

/** Of these folders, the closest one over `folder`. */
const closest = <T extends { folder: string }>(all: T[], folder: string) =>
  all.reduce<T | null>(
    (best, one) => (inside(folder, one.folder) && (!best || one.folder.length > best.folder.length) ? one : best),
    null,
  );

/**
 * A page travels when everyone in the workspace sees and edits it, or when it follows the access of the sync's own
 * folder and whoever connected it agreed to send that. A page narrower than its folder, or locked, stays in the wiki.
 */
export async function wikiGitScope(
  db: Database,
  sync: Pick<Sync, "orgId" | "folder" | "sharesLimited"> & { id?: string },
): Promise<WikiGitScope> {
  const { orgId, folder } = sync;
  const others = (
    await db.select({ id: syncs.id, folder: syncs.folder }).from(syncs).where(eq(syncs.orgId, orgId))
  ).filter((other) => other.id !== sync.id && other.folder !== folder);
  const limitOf = await limitedWikiFolders(db, orgId);
  const limit = limitOf(folder);
  const within = sync.sharesLimited ? limit : null;
  const below = others.filter((other) => inside(other.folder, folder));
  const around = and(
    eq(pages.orgId, orgId),
    isNull(pages.deletedAt),
    folder ? underWikiFolder(pages.folder, folder) : undefined,
    ...below.map((other) => not(underWikiFolder(pages.folder, other.folder))),
  ) as SQL;
  const open = and(
    eq(pages.restricted, false),
    eq(pages.agentsLimited, false),
    eq(pages.editorsLimited, false),
    eq(pages.agentEditorsLimited, false),
  );
  const shown = and(
    around,
    within === null ? open : or(open, sql`${pages.audienceFolder} is not distinct from ${within}`),
  ) as SQL;
  return {
    around,
    shown,
    pages: and(shown, eq(pages.locked, false)) as SQL,
    takes: (target) =>
      inside(target, folder) &&
      !below.some((other) => inside(target, other.folder)) &&
      [null, within].includes(limitOf(target)),
    within,
    limited: limit !== null,
    ownerOf: (target) => {
      const owner = closest([...others, { id: sync.id ?? "", folder }], target);
      return owner?.id || null;
    },
  };
}

/** A page's folder as its file's path says it, from the sync's own folder down. */
export const insideSync = (folder: string, sync: Pick<Sync, "folder">) =>
  sync.folder ? folder.slice(sync.folder.length + 1) : folder;

/** The wiki folder of a file's path. */
export const fromSync = (path: string, sync: Pick<Sync, "folder">) => [sync.folder, path].filter(Boolean).join("/");
