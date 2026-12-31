import { and, type Database, desc, eq, inArray, isNotNull, lt, or, schema, sql } from "@agenteschat/db";
import type { GitAuthor } from "./wiki-git-repository";
import { wikiPageVisibleSql } from "./wiki-links";

const { users, organizationMembers, wikiGitRuns: runs, wikiPages: pages } = schema;
type RunRow = typeof runs.$inferSelect;
export type WikiGitRunFile = RunRow["files"][number];

/** Runs kept for one sync, and files kept of one run: enough to answer "what happened", never a second history. */
const MAX_RUNS = 200;
const MAX_FILES = 100;
const PAGE = 30;

/** Who a commit names, and the member with that email when there is one. */
export async function withMembers(db: Database, orgId: string, authors: Map<string, GitAuthor>) {
  const emails = [...new Set([...authors.values()].map(({ email }) => email.toLowerCase()))];
  const members = emails.length
    ? await db
        .select({ id: users.id, email: sql<string>`lower(${users.email})` })
        .from(users)
        .innerJoin(organizationMembers, eq(organizationMembers.userId, users.id))
        .where(and(eq(organizationMembers.orgId, orgId), inArray(sql`lower(${users.email})`, emails)))
    : [];
  const byEmail = new Map(members.map(({ id, email }) => [email, id]));
  return new Map(
    [...authors].map(([path, { name, email, at }]) => {
      const userId = byEmail.get(email.toLowerCase());
      return [path, { name, at, ...(userId ? { userId } : {}) }];
    }),
  );
}

interface Run {
  orgId: string;
  syncId: string;
  /** Who asked for it, or null when it ran by the clock. */
  userId: string | null;
  at: Date;
}

/** A run that changed something. One with nothing to do leaves no line. */
export async function recordRun(
  db: Database,
  run: Run & { pulled: number; pushed: number; moved: number; commit: string | null; files: WikiGitRunFile[] },
) {
  const conflicts = run.files.filter(({ way }) => way === "differs").length;
  if (!run.pulled && !run.pushed && !run.moved && !conflicts) return;
  await db.insert(runs).values({ ...run, conflicts, files: run.files.slice(0, MAX_FILES), lastAt: run.at });
  const kept = db
    .select({ id: runs.id })
    .from(runs)
    .where(eq(runs.syncId, run.syncId))
    .orderBy(desc(runs.lastAt), desc(runs.id))
    .limit(MAX_RUNS);
  await db
    .delete(runs)
    .where(and(eq(runs.orgId, run.orgId), eq(runs.syncId, run.syncId), sql`${runs.id} not in (${kept})`));
}

/** A run that failed. The same failure over and over is one line that says since when. */
export async function recordFailure(db: Database, { userId, ...run }: Run & { error: string }) {
  const [last] = await db
    .select({ id: runs.id, error: runs.error })
    .from(runs)
    .where(and(eq(runs.orgId, run.orgId), eq(runs.syncId, run.syncId)))
    .orderBy(desc(runs.lastAt), desc(runs.id))
    .limit(1);
  if (last?.error === run.error) {
    await db
      .update(runs)
      .set({ times: sql`${runs.times} + 1`, lastAt: run.at })
      .where(eq(runs.id, last.id));
  } else await db.insert(runs).values({ ...run, userId, lastAt: run.at });
}

/** Since when the sync has been failing the way it fails now. */
export async function failingSince(db: Database, syncId: string) {
  const [last] = await db
    .select({ at: runs.at, error: runs.error })
    .from(runs)
    .where(eq(runs.syncId, syncId))
    .orderBy(desc(runs.lastAt), desc(runs.id))
    .limit(1);
  return last?.error ? last.at.toISOString() : null;
}

/**
 * What the sync did, newest first. A file is named only while its page is there and the reader may open it: the run
 * still counts the others.
 */
export async function listRuns(
  db: Database,
  userId: string,
  sync: { id: string; orgId: string },
  { failed, cursor }: { failed?: boolean; cursor?: string },
) {
  const [from] = cursor
    ? await db
        .select({ at: runs.lastAt, id: runs.id })
        .from(runs)
        .where(and(eq(runs.syncId, sync.id), eq(runs.id, cursor)))
    : [];
  const rows = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.orgId, sync.orgId),
        eq(runs.syncId, sync.id),
        failed ? isNotNull(runs.error) : undefined,
        from ? or(lt(runs.lastAt, from.at), and(eq(runs.lastAt, from.at), lt(runs.id, from.id))) : undefined,
      ),
    )
    .orderBy(desc(runs.lastAt), desc(runs.id))
    .limit(PAGE + 1);
  const shown = rows.slice(0, PAGE);
  const ids = [...new Set(shown.flatMap((run) => run.files.map(({ pageId }) => pageId)))];
  const visible = ids.length
    ? await db
        .select({ id: pages.id, slug: pages.slug, title: pages.title })
        .from(pages)
        .where(and(eq(pages.orgId, sync.orgId), inArray(pages.id, ids), wikiPageVisibleSql(userId)))
    : [];
  const byId = new Map(visible.map((page) => [page.id, page]));
  return {
    runs: shown.map(({ files, at, lastAt, orgId: _, syncId: __, ...run }) => ({
      ...run,
      at: at.toISOString(),
      lastAt: lastAt.toISOString(),
      files: files.flatMap(({ way, path, pageId, by }) => {
        const page = byId.get(pageId);
        return page ? [{ way, path, slug: page.slug, title: page.title, by: by ?? null }] : [];
      }),
    })),
    nextCursor: rows.length > PAGE ? (shown.at(-1)?.id ?? null) : null,
  };
}
export type WikiGitRunView = Awaited<ReturnType<typeof listRuns>>["runs"][number];
