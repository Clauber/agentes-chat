import { and, type Database, eq, inArray, isNotNull, schema, sql } from "@agenteschat/db";
import { ConflictError, ForbiddenError } from "./errors";
import { createWikiPage, renameWikiPage, updateWikiPage, type WikiDeps } from "./wiki";
import { planWikiGit, type WikiGitMapping, type WikiGitOutgoing, type WikiGitPage } from "./wiki-git-plan";
import type { GitNote, GitSnapshot } from "./wiki-git-repository";
import { wikiGitScope } from "./wiki-git-scope";

const { wikiPages: pages, wikiGitSyncFiles: files } = schema;
type Sync = typeof schema.wikiGitSyncs.$inferSelect;

export const clearedConflict = {
  conflictAt: null,
  conflictRemote: null,
  conflictBase: null,
  conflictKind: null,
  conflictBy: null,
};
export const fileOf = (sync: Pick<Sync, "id" | "orgId">, path: string) =>
  and(eq(files.orgId, sync.orgId), eq(files.syncId, sync.id), eq(files.filePath, path));

const pageChanged = () => new ConflictError("A wiki page changed during sync", "wiki.git_page_changed");

/** Pull and record the observed remote bases together. A rejected push can then be retried without reapplying a merge. */
export async function reconcileWiki(wiki: WikiDeps, sync: Sync, userId: string, repo: GitSnapshot, now: Date) {
  const { db } = wiki;
  const { orgId } = sync;
  const actor = { type: "person" as const, userId };
  /** The pages this run changed, each with its file. */
  const pulled = new Map<string, string>();
  let plan = await planWikiGit(db, sync, repo);
  if (plan.renames.length) {
    // The pages that link to a renamed one change with it, so everything is compared again.
    for (const { page, path, title } of plan.renames) {
      await renameWikiPage(wiki, actor, orgId, page.id, { title });
      pulled.set(page.id, path);
    }
    plan = await planWikiGit(db, sync, repo);
  }
  // A page this sync still may send is back in place, or never left it: what is done to it there later is no move.
  await db
    .update(files)
    .set({ movedAt: null })
    .where(
      and(
        eq(files.orgId, orgId),
        eq(files.syncId, sync.id),
        isNotNull(files.movedAt),
        inArray(files.pageId, db.select({ id: pages.id }).from(pages).where(plan.scope.shown)),
      ),
    );

  for (const { page, path, ...change } of plan.edits) {
    const [current] = await db
      .select({ id: pages.id })
      .from(pages)
      .where(and(eq(pages.id, page.id), plan.scope.pages, eq(pages.version, page.version)))
      .for("update");
    if (!current) throw pageChanged();
    const saved = await updateWikiPage(wiki, actor, orgId, page.id, {
      baseVersion: page.version,
      ...change,
      note: "Synced from Git",
    });
    page.version = saved.version;
    pulled.set(page.id, path);
  }

  const keep = async (
    page: WikiGitPage,
    path: string,
    remote: GitNote,
    pageVersion: number,
    prior?: WikiGitMapping,
  ) => {
    const common = { commonBody: remote.body, blobSha: remote.sha, pageVersion, updatedAt: now };
    const same =
      prior &&
      !prior.conflictKind &&
      prior.blobSha === remote.sha &&
      prior.commonBody === remote.body &&
      prior.pageVersion === pageVersion;
    if (same) return;
    if (prior)
      await db
        .update(files)
        .set({ ...clearedConflict, ...common })
        .where(fileOf(sync, path));
    else await db.insert(files).values({ orgId, syncId: sync.id, pageId: page.id, filePath: path, ...common });
  };
  for (const { page, path, remote, prior } of plan.settled) await keep(page, path, remote, page.version, prior);
  // Until the push goes through, the page is still to send.
  for (const { page, path, remote, prior } of plan.outgoing) if (remote) await keep(page, path, remote, 0, prior);

  for (const { page, path, remote, prior, known } of plan.conflicts) {
    if (known && prior?.pageVersion !== null) continue;
    const base = prior?.conflictAt ? prior.conflictBase : prior?.conflictKind ? null : (prior?.commonBody ?? null);
    const state = {
      conflictKind: remote ? "content" : "deleted",
      conflictRemote: remote?.body ?? null,
      conflictAt: known ? (prior?.conflictAt ?? now) : now,
      conflictBase: base,
      pageVersion: 0,
      updatedAt: now,
    };
    if (prior) await db.update(files).set(state).where(fileOf(sync, path));
    else await db.insert(files).values({ orgId, syncId: sync.id, pageId: page.id, filePath: path, ...state });
  }

  for (const { path, remote, ...page } of plan.imports) {
    try {
      const created = await createWikiPage(
        wiki,
        actor,
        orgId,
        { ...page, note: "Imported from Git" },
        { allowDuplicate: true, within: plan.scope.within },
      );
      await db.insert(files).values({
        orgId,
        syncId: sync.id,
        pageId: created.id,
        filePath: path,
        commonBody: remote.body,
        blobSha: remote.sha,
        pageVersion: created.version,
        updatedAt: now,
      });
      pulled.set(created.id, path);
    } catch (error) {
      if (!(error instanceof ForbiddenError && error.code === "wiki.git_folder_limited")) throw error;
    }
  }
  return {
    outgoing: plan.outgoing,
    leaving: plan.leaving,
    pulled,
    conflicts: plan.conflicts.length,
    /** The differences nobody had been told of. */
    found: plan.conflicts.flatMap(({ page, path, known }) => (known ? [] : [{ pageId: page.id, path }])),
  };
}

export async function checkOutgoing(db: Database, sync: Sync, outgoing: WikiGitOutgoing[]) {
  if (!outgoing.length) return;
  const scope = await wikiGitScope(db, sync);
  const rows = await db
    .select({ id: pages.id, version: pages.version })
    .from(pages)
    .where(
      and(
        scope.pages,
        inArray(
          pages.id,
          outgoing.map(({ page }) => page.id),
        ),
      ),
    );
  const versions = new Map(rows.map((row) => [row.id, row.version]));
  if (outgoing.some(({ page }) => versions.get(page.id) !== page.version)) throw pageChanged();
}

export async function recordPublished(
  db: Database,
  sync: Sync,
  repo: GitSnapshot,
  { outgoing, leaving }: { outgoing: WikiGitOutgoing[]; leaving: { path: string }[] },
  now: Date,
) {
  for (const { path } of leaving) await db.delete(files).where(fileOf(sync, path));
  if (!outgoing.length) return;
  const records = outgoing.map(({ page, path, text }) => ({
    orgId: sync.orgId,
    syncId: sync.id,
    pageId: page.id,
    filePath: path,
    commonBody: text,
    blobSha: repo.files.get(path)?.sha ?? null,
    pageVersion: page.version,
    updatedAt: now,
  }));
  await db
    .insert(files)
    .values(records)
    .onConflictDoUpdate({
      target: [files.syncId, files.filePath],
      set: {
        ...clearedConflict,
        commonBody: sql`excluded.common_body`,
        blobSha: sql`excluded.blob_sha`,
        pageVersion: sql`excluded.page_version`,
        updatedAt: now,
      },
      setWhere: eq(files.orgId, sync.orgId),
    });
}
