import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, schema } from "@agenteschat/db";
import { type ConnectorDeps, createApiKeyConnection, setConnectionAudience } from "../src/connectors/connections";
import {
  createWikiPage,
  deleteWikiPage,
  getWikiPage,
  purgeDeletedWikiPages,
  purgeWikiPages,
  setWikiFolderAudience,
  setWikiPageAudience,
  setWikiPageLock,
  updateWikiPage,
} from "../src/wiki";
import { readWikiGitNote } from "../src/wiki-git-format";
import { createGitBranch, gitBranches, gitFolders, withGitIndex } from "../src/wiki-git-repository";
import {
  configureWikiGitSync,
  getWikiGitConflict,
  getWikiGitSync,
  listWikiGitBranches,
  listWikiGitFolders,
  listWikiGitRuns,
  previewWikiGitSync,
  removeWikiGitSync,
  resolveWikiGitConflict,
  runDueWikiGitSyncs,
  setWikiGitSyncEnabled,
  syncWikiGitRepository,
  type WikiGitSyncDeps,
} from "../src/wiki-git-sync";
import { requestReset, resetWorkspace } from "../src/workspace-reset";
import { addMember, type Fixture, setup } from "./fixtures";
import { env, run } from "./wiki-git-fixture";

let f: Fixture;
let root: string;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  await f?.close();
});

async function workspace() {
  f = await setup();
  const { db, pubsub } = f;
  const userId = f.owner.id;
  const orgId = f.org.id;
  root = await mkdtemp(join(tmpdir(), "wiki-sync-test-"));
  const bare = join(root, "notes.git");
  run(root, "init", "-q", "--bare", "-b", "main", bare);
  const connectors: ConnectorDeps = {
    db,
    keyWrappers: [f.keyWrapper],
    publicUrl: "https://chat.example.com",
    http: Object.assign(async () => Response.json({ id: 42, username: "demo" }), { preconnect: () => {} }),
  };
  const key = { connector: "gitlab", apiKey: "glpat-team-000000000000" };
  const connection = await createApiKeyConnection(connectors, userId, orgId, key);
  const wiki = { db, pubsub };
  const actor = { type: "person" as const, userId };
  let time = Date.now();
  const advance = (min: number) => {
    time += min * 60_000;
  };
  const deps: WikiGitSyncDeps = {
    db,
    connectors,
    wiki,
    now: () => new Date(time),
    withRepository: async (target, use) => {
      expect(target.remote).toBe("https://gitlab.com/acme/team/notes.git");
      expect(target.authorization).toBe(`Basic ${Buffer.from(`oauth2:${key.apiKey}`).toString("base64")}`);
      return withGitIndex({ ...target, remote: bare }, env, use);
    },
    remote: {
      branches: () => gitBranches(bare, env),
      folders: (_at, branch) => gitFolders(bare, branch, env),
      createBranch: (_at, branch, from) => createGitBranch(bare, branch, from, env),
    },
  };
  const config = await configureWikiGitSync(deps, userId, orgId, {
    connectionId: connection.id,
    repoPath: "gitlab:acme/team/notes",
    directory: "docs/wiki",
    branch: "main",
  });
  const saved = () => getWikiGitSync(deps, userId, orgId);
  const sync = () => syncWikiGitRepository(deps, userId, orgId);
  const remote = (changes: Record<string, string>) =>
    withGitIndex({ ...config, remote: bare }, env, (repo) =>
      repo.publish(new Map(Object.entries(changes)), async () => {}),
    );
  const file = (path: string, branch = "main") => run(bare, "show", `${branch}:docs/wiki/${path}`);
  /** A file's text, without the header that carries its page's title and tags. */
  const show = (path: string) => readWikiGitNote(file(path)).body;
  const remove = (path: string) => {
    const clone = join(root, crypto.randomUUID());
    run(root, "clone", "-q", bare, clone);
    run(clone, "rm", "-q", `docs/wiki/${path}`);
    run(clone, "commit", "-qm", "Delete file");
    run(clone, "push", "-q", "origin", "main");
  };
  const page = (ref: string) => getWikiPage(db, actor, orgId, ref);
  const create = (title: string, body: string, folder = "") =>
    createWikiPage(wiki, actor, orgId, { title, folder, body }, { allowDuplicate: true });
  const edit = async (ref: string, body: string) =>
    updateWikiPage(wiki, actor, orgId, ref, { baseVersion: (await page(ref)).version, body });
  const detail = async () => {
    const item = (await saved())?.conflicts[0];
    if (!item) throw new Error("Expected a pending conflict");
    return getWikiGitConflict(deps, userId, orgId, item.id);
  };
  const resolve = (item: { id: string; revision: string }, choice: "wiki" | "git" | "merge", body?: string) =>
    resolveWikiGitConflict(deps, userId, orgId, item.id, { choice, revision: item.revision, body });
  return {
    db,
    orgId,
    userId,
    config,
    connection,
    actor,
    key,
    wiki,
    advance,
    deps,
    create,
    edit,
    page,
    remote,
    remove,
    bare,
    file,
    show,
    saved,
    sync,
    detail,
    resolve,
  };
}

test("a real Git branch and the wiki exchange pages, merge independent edits, and leave no empty commits", async () => {
  const w = await workspace();
  await w.remote({ "Team/First draft.markdown": "1\n2\n3\n", "Else/First draft.md": "other" });
  await w.create("Release notes", "ready", "Team");
  expect(await w.saved()).toMatchObject({ pendingCount: 1, pending: [{ title: "Release notes" }] });
  const result = await w.sync();
  expect(result).toMatchObject({ pulled: 2, pushed: 1, conflicts: 0 });
  expect(w.show("Team/release-notes.md")).toBe("ready");
  expect(await w.saved()).toMatchObject({ lastCommit: result.lastCommit, pendingCount: 0 });
  expect(await w.sync()).toEqual({ ...result, pulled: 0, pushed: 0 });
  const [draft] = await w.db
    .select()
    .from(schema.wikiPages)
    .where(
      and(
        eq(schema.wikiPages.orgId, w.orgId),
        eq(schema.wikiPages.folder, "Team"),
        eq(schema.wikiPages.title, "First draft"),
      ),
    );
  if (!draft) throw new Error("Missing draft");
  await w.edit(draft.id, "ONE\n2\n3\n");
  await w.remote({ "Team/First draft.markdown": "1\n2\nTHREE\n" });
  expect(await w.sync()).toMatchObject({ pulled: 1, pushed: 1, conflicts: 0 });
  expect(w.show("Team/First draft.markdown")).toBe("ONE\n2\nTHREE\n");
  expect((await w.page(draft.id)).body).toBe(w.show("Team/First draft.markdown"));
  expect(await w.sync()).toMatchObject({ pulled: 0, pushed: 0, conflicts: 0 });
}, 20_000);

test("first contact never picks a winner, shows all Markdown and rejects review after a new edit", async () => {
  const w = await workspace();
  const local = await w.create("Readme", "local");
  const text = "docs\n".repeat(1_000);
  await w.remote({ "README.md": text, "Notes.md": "changed" });
  expect(await w.sync()).toMatchObject({ conflicts: 1, pushed: 0, pulled: 1 });
  const initial = await w.detail();
  expect(initial).toMatchObject({ wikiBody: "local", gitBody: text, baseBody: null });
  expect(w.show("README.md")).toBe(text);
  expect((await w.page(local.id)).body).toBe("local");
  expect((await w.saved())?.conflicts[0]).not.toHaveProperty("wikiBody");
  await w.edit(local.id, "newer");
  await expect(w.resolve(initial, "git")).rejects.toMatchObject({ code: "wiki.git_conflict_changed" });
  expect((await w.page(local.id)).body).toBe("newer");
  const second = await w.detail();
  await w.remote({ "README.md": "new remote" });
  expect(await w.sync()).toMatchObject({ conflicts: 1, pulled: 0, pushed: 0 });
  await expect(w.resolve(second, "wiki")).rejects.toMatchObject({ code: "wiki.git_conflict_changed" });
  const current = await w.detail();
  expect(current.gitBody).toBe("new remote");
  expect(await w.resolve(current, "merge", "newer\nnew remote")).toMatchObject({ pendingCount: 1, conflicts: [] });
  expect(await w.sync()).toMatchObject({ conflicts: 0, pulled: 0, pushed: 1 });
  expect(w.show("README.md")).toBe("newer\nnew remote");
  expect((await w.page(local.id)).body).toBe("newer\nnew remote");
  await w.edit(local.id, "my edit");
  await w.remote({ "README.md": "their edit" });
  expect(await w.sync()).toMatchObject({ conflicts: 1 });
  const overlap = await w.detail();
  expect(overlap.baseBody).toBe("newer\nnew remote");
  await w.resolve(overlap, "git");
  expect((await w.page(local.id)).body).toBe("their edit");
  expect(await w.sync()).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0 });
}, 20_000);

test("deletions always need review, even for an edited or empty page, and a local trash operation does not erase Git", async () => {
  const w = await workspace();
  const page = await w.create("Empty", "");
  const another = await w.create("Another", "keep my file");
  expect(await w.sync()).toMatchObject({ pushed: 2 });
  w.remove("empty.md");
  expect(await w.sync()).toMatchObject({ conflicts: 1, pushed: 0 });
  const item = await w.detail();
  expect(item.kind).toBe("deleted");
  await w.resolve(item, "wiki");
  expect(await w.sync()).toMatchObject({ pushed: 1, conflicts: 0 });
  expect(w.show("empty.md")).toBe("");
  await w.edit(page.id, "changed locally");
  w.remove("empty.md");
  expect(await w.sync()).toMatchObject({ conflicts: 1, pushed: 0 });
  await w.resolve(await w.detail(), "git");
  await expect(w.page(page.id)).rejects.toThrow();
  await deleteWikiPage(w.wiki, w.actor, w.orgId, another.id);
  expect(await w.sync()).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0 });
  expect(w.show("another.md")).toBe("keep my file");
  await expect(w.page(another.id)).rejects.toThrow();
}, 20_000);

test("manual and scheduled trash purges drop stored Markdown without reimporting the file from Git", async () => {
  const w = await workspace();
  const first = await w.create("Manual", "base one");
  const second = await w.create("Scheduled", "base two");
  expect(await w.sync()).toMatchObject({ pushed: 2 });
  await w.edit(first.id, "local change");
  await w.remote({ "manual.md": "incoming change" });
  expect(await w.sync()).toMatchObject({ conflicts: 1 });
  for (const page of [first, second]) await deleteWikiPage(w.wiki, w.actor, w.orgId, page.id);
  expect(await purgeWikiPages(w.wiki, w.userId, w.orgId, [first.id])).toEqual({ purged: 1, kept: 0 });
  const files = schema.wikiGitSyncFiles;
  const mappings = () => w.db.select().from(files).where(eq(files.orgId, w.orgId)).orderBy(files.filePath);
  const cleared = {
    pageId: null,
    blobSha: null,
    commonBody: "",
    conflictKind: null,
    conflictBase: null,
    conflictRemote: null,
    conflictAt: null,
  };
  expect(await mappings()).toMatchObject([
    { filePath: "manual.md", ...cleared },
    { filePath: "scheduled.md", pageId: second.id, commonBody: w.file("scheduled.md") },
  ]);
  expect(await purgeDeletedWikiPages(w.db, new Date(Date.now() + 31 * 86_400_000))).toBe(1);
  expect(await mappings()).toMatchObject([
    { filePath: "manual.md", ...cleared },
    { filePath: "scheduled.md", ...cleared },
  ]);
  expect(await w.sync()).toMatchObject({ pulled: 0, pushed: 0, conflicts: 0 });
  expect(w.show("manual.md")).toBe("incoming change");
  expect(w.show("scheduled.md")).toBe("base two");
  expect(await w.db.select().from(schema.wikiPages).where(eq(schema.wikiPages.orgId, w.orgId))).toHaveLength(0);
}, 20_000);

test("a limited or locked page is skipped on every run and its conflicts and body cannot be read through sync", async () => {
  const w = await workspace();
  const privatePage = await w.create("Private", "original");
  const locked = await w.create("Lock", "original");
  const limited = await w.create("Limited", "draft");
  const audience = { userIds: [w.userId], roleIds: [] };
  await setWikiPageAudience(w.wiki, w.userId, w.orgId, limited.id, audience);
  await setWikiFolderAudience(w.wiki, w.userId, w.orgId, "Secret", audience, null);
  expect(await w.sync()).toMatchObject({ pushed: 2 });
  await w.edit(privatePage.id, "changed");
  await w.remote({ "private.md": "git", "Secret/Other.md": "not for import" });
  expect(await w.sync()).toMatchObject({ pulled: 0, pushed: 0, conflicts: 1 });
  const prior = await w.detail();
  await setWikiPageAudience(w.wiki, w.userId, w.orgId, privatePage.id, audience);
  await w.edit(privatePage.id, "private content");
  await w.edit(locked.id, "unpublished");
  await setWikiPageLock(w.wiki, w.userId, w.orgId, locked.id, true);
  expect(await w.saved()).toMatchObject({ pendingCount: 0, conflicts: [] });
  await expect(w.resolve(prior, "git")).rejects.toMatchObject({ code: "wiki.git_conflict_missing" });
  await expect(getWikiGitConflict(w.deps, w.userId, w.orgId, prior.id)).rejects.toMatchObject({
    code: "wiki.git_conflict_missing",
  });
  expect(await w.sync()).toMatchObject({ pulled: 0, pushed: 0, conflicts: 0 });
  expect(w.show("private.md")).toBe("git");
  expect(w.show("lock.md")).toBe("original");
  expect((await w.page(privatePage.id)).body).toBe("private content");
  await expect(w.page("other")).rejects.toThrow();
}, 20_000);

test("a rejected push remains pending, a successful retry does not repeat the merge, and a late lock stops publishing", async () => {
  const w = await workspace();
  const first = await w.create("Draft", "1\n2\n3");
  await w.sync();
  await w.edit(first.id, "a\n2\n3");
  await w.remote({ "draft.md": "1\n2\nc" });
  const open = w.deps.withRepository;
  if (!open) throw new Error("Missing Git repository");
  const beforePush = (action: () => Promise<unknown>) => {
    w.deps.withRepository = (target, use) =>
      open(target, (repo) =>
        use({
          ...repo,
          publish: (changes, check) =>
            repo.publish(changes, async () => {
              await action();
              await check();
            }),
        }),
      );
  };
  beforePush(() => w.remote({ "another.md": "another contribution" }));
  await expect(w.sync()).rejects.toMatchObject({ code: "wiki.git_push_failed" });
  expect(await w.saved()).toMatchObject({ pendingCount: 1, lastError: "wiki.git_push_failed", running: false });
  expect((await w.page(first.id)).body).toBe("a\n2\nc");
  expect(w.show("draft.md")).toBe("1\n2\nc");
  w.deps.withRepository = open;
  expect(await w.sync()).toMatchObject({ pushed: 1, pulled: 1, conflicts: 0 });
  expect(w.show("draft.md")).toBe("a\n2\nc");
  await w.edit(first.id, "changed again");
  beforePush(() => setWikiPageLock(w.wiki, w.userId, w.orgId, first.id, true));
  await expect(w.sync()).rejects.toMatchObject({ code: "wiki.git_page_changed" });
  expect(w.show("draft.md")).toBe("a\n2\nc");
}, 20_000);

test("the worker honors the interval, prevents overlapping runs, respects manual-only sync, and backs off on errors", async () => {
  const w = await workspace();
  const scheduled = () => runDueWikiGitSyncs(w.deps);
  await w.create("Page", "one");
  expect(await scheduled()).toBe(0);
  w.advance(5);
  expect(await scheduled()).toBe(1);
  expect(w.show("page.md")).toBe("one");
  expect(await scheduled()).toBe(0);
  w.advance(5);
  const open = w.deps.withRepository;
  if (!open) throw new Error("Missing Git repository");
  w.deps.withRepository = async (target, use) => {
    expect((await w.saved())?.running).toBe(true);
    await expect(w.sync()).rejects.toMatchObject({ code: "wiki.git_sync_running" });
    return open(target, use);
  };
  await w.sync();
  w.deps.withRepository = open;
  await setWikiGitSyncEnabled(w.deps, w.userId, w.orgId, false);
  w.advance(10);
  expect(await scheduled()).toBe(0);
  await w.sync();
  await setWikiGitSyncEnabled(w.deps, w.userId, w.orgId, true);
  w.advance(5);
  await w.db
    .update(schema.connectorConnections)
    .set({ revokedAt: new Date() })
    .where(eq(schema.connectorConnections.id, w.connection.id));
  expect(await scheduled()).toBe(0);
  expect(await w.saved()).toMatchObject({ lastError: "wiki.git_auth_required", running: false });
  await w.db
    .update(schema.connectorConnections)
    .set({ revokedAt: null })
    .where(eq(schema.connectorConnections.id, w.connection.id));
  expect(await scheduled()).toBe(0);
  w.advance(5);
  expect(await scheduled()).toBe(1);
  expect(await w.saved()).toMatchObject({ lastError: null });
}, 20_000);

test("an unconnected wiki, a paused sync and disconnect preserve all pages, versions, links and Git files", async () => {
  const w = await workspace();
  const { db, orgId, userId, deps, config } = w;
  const disconnect = () => removeWikiGitSync(deps, userId, orgId);
  const { wikiPages, wikiPageVersions, wikiLinks, wikiGitSyncFiles } = schema;
  const contents = async () => ({
    pages: await db.select().from(wikiPages).where(eq(wikiPages.orgId, orgId)).orderBy(wikiPages.id),
    history: await db
      .select()
      .from(wikiPageVersions)
      .where(eq(wikiPageVersions.orgId, orgId))
      .orderBy(wikiPageVersions.id),
    links: await db.select().from(wikiLinks).where(eq(wikiLinks.orgId, orgId)).orderBy(wikiLinks.id),
  });
  await disconnect();
  await w.create("Handbook", "Reference");
  const draft = await w.create("Notes", "Original");
  await w.edit(draft.id, "See [[Handbook]]");
  const before = await contents();
  expect(before.history.length).toBeGreaterThan(2);
  expect(before.links).toHaveLength(1);
  await w.remote({ "notes.md": "Different notes", "handbook.md": "Reference" });
  w.advance(60);
  expect(await runDueWikiGitSyncs(deps)).toBe(0);
  expect(await w.saved()).toBeNull();
  expect(await contents()).toEqual(before);
  await configureWikiGitSync(deps, userId, orgId, config);
  expect(await w.sync()).toMatchObject({ conflicts: 1, pulled: 0, pushed: 0 });
  expect(await contents()).toEqual(before);
  await setWikiGitSyncEnabled(deps, userId, orgId, false);
  await w.remote({ "handbook.md": "Edited in Git" });
  w.advance(60);
  expect(await runDueWikiGitSyncs(deps)).toBe(0);
  expect(await contents()).toEqual(before);
  await disconnect();
  expect(await w.saved()).toBeNull();
  expect(await db.select().from(wikiGitSyncFiles).where(eq(wikiGitSyncFiles.orgId, orgId))).toHaveLength(0);
  await expect(w.sync()).rejects.toMatchObject({ code: "wiki.git_sync_missing" });
  w.advance(60);
  expect(await runDueWikiGitSyncs(deps)).toBe(0);
  expect(await contents()).toEqual(before);
  expect(w.show("notes.md")).toBe("Different notes");
  expect(w.show("handbook.md")).toBe("Edited in Git");
}, 20_000);

test("a workspace reset stops Git, erases the comparison and keeps the team account and repository", async () => {
  const w = await workspace();
  const { db, orgId, userId, deps, config } = w;
  const { connectorConnections, wikiGitSyncFiles, wikiPages } = schema;
  const page = await w.create("Guide", "common");
  await w.sync();
  await w.edit(page.id, "wiki edit");
  await w.remote({ "guide.md": "Git edit" });
  expect(await w.sync()).toMatchObject({ conflicts: 1 });
  expect(await w.detail()).toMatchObject({ baseBody: "common", gitBody: "Git edit" });

  // The reset can be waiting on its job while a run is fetching the branch.
  const open = deps.withRepository;
  if (!open) throw new Error("Missing Git repository");
  let opens = 0;
  deps.withRepository = (target, use) =>
    open(target, async (repo) => {
      opens++;
      await requestReset(db, userId, orgId);
      return use(repo);
    });
  await w.remote({ "later.md": "new in Git" });
  await expect(w.sync()).rejects.toMatchObject({ code: "org.resetting" });
  await expect(w.page("later")).rejects.toThrow();
  await expect(configureWikiGitSync(deps, userId, orgId, config)).rejects.toMatchObject({ code: "org.resetting" });
  w.advance(60);
  expect(await runDueWikiGitSyncs(deps)).toBe(0);
  expect(opens).toBe(1);

  expect(await resetWorkspace({ db, pubsub: f.pubsub, artifacts: f.artifactDeps }, orgId)).toBe(true);
  expect(await w.saved()).toBeNull();
  expect(await db.select().from(wikiGitSyncFiles).where(eq(wikiGitSyncFiles.orgId, orgId))).toHaveLength(0);
  expect(await db.select().from(connectorConnections).where(eq(connectorConnections.id, w.connection.id))).toHaveLength(
    1,
  );
  w.advance(60);
  expect(await runDueWikiGitSyncs(deps)).toBe(0);
  expect(opens).toBe(1);
  expect(await db.select().from(wikiPages).where(eq(wikiPages.orgId, orgId))).toHaveLength(0);
  expect(w.show("guide.md")).toBe("Git edit");
  expect(w.show("later.md")).toBe("new in Git");
}, 30_000);

test("someone the Git account isn't for neither reads its repositories nor syncs with it", async () => {
  const w = await workspace();
  await w.remote({ "Plan.md": "secret" });
  const other = await addMember(w.db, w.orgId, "admin");
  const only = (userIds: string[]) =>
    setConnectionAudience(w.db, w.userId, w.orgId, w.connection.id, { everyone: false, roleIds: [], userIds });
  const at = { connectionId: w.connection.id, repoPath: "gitlab:acme/team/notes" };
  await only([w.userId]);
  const asked = [
    () => listWikiGitBranches(w.deps, other.id, w.orgId, at),
    () => listWikiGitFolders(w.deps, other.id, w.orgId, { ...at, branch: "main" }),
    () => previewWikiGitSync(w.deps, other.id, w.orgId, { ...at, branch: "main", directory: "docs/wiki" }),
    () => configureWikiGitSync(w.deps, other.id, w.orgId, { ...at, branch: "main", directory: "docs/wiki" }),
  ];
  for (const ask of asked) await expect(ask()).rejects.toMatchObject({ code: "wiki.git_connection_unavailable" });
  // Refused before it runs: the sync of whoever it is for doesn't read as failing.
  for (const start of [
    () => syncWikiGitRepository(w.deps, other.id, w.orgId),
    () => setWikiGitSyncEnabled(w.deps, other.id, w.orgId, true),
  ])
    await expect(start()).rejects.toMatchObject({ code: "connector.not_for_you" });
  expect(await w.saved()).toMatchObject({ lastError: null });
  expect(await w.sync()).toMatchObject({ pulled: 1 });

  // Closed to who set it up, the clock stops using it in their name too.
  await only([other.id]);
  await w.remote({ "Plan.md": "newer" });
  w.advance(10);
  expect(await runDueWikiGitSyncs(w.deps)).toBe(0);
  expect((await w.page("plan")).body).toBe("secret");
  expect(await w.saved()).toMatchObject({ lastError: "wiki.git_auth_required" });
});

test("a team reconnect on the same host preserves mappings without redirecting sync to a different server", async () => {
  const w = await workspace();
  await w.create("Draft", "body");
  await w.sync();
  await createApiKeyConnection(w.deps.connectors, w.userId, w.orgId, { ...w.key, personal: true });
  expect((await w.saved())?.connectionId).toBe(w.connection.id);
  const refreshed = await createApiKeyConnection(w.deps.connectors, w.userId, w.orgId, w.key);
  expect(refreshed.id).not.toBe(w.connection.id);
  expect((await w.saved())?.connectionId).toBe(refreshed.id);
  expect(await w.sync()).toMatchObject({ pushed: 0, pulled: 0, conflicts: 0 });
  await createApiKeyConnection(
    { ...w.deps.connectors, resolveHost: async () => ["93.184.216.34"] },
    w.userId,
    w.orgId,
    { ...w.key, serverUrl: "https://git.example.com" },
  );
  expect((await w.saved())?.connectionId).toBe(refreshed.id);
  await expect(w.sync()).rejects.toMatchObject({ code: "wiki.git_auth_required" });
}, 20_000);

test("a branch that isn't there is refused before anything is saved, and made only when asked for", async () => {
  const w = await workspace();
  await w.remote({ "Guide.md": "one" });
  await removeWikiGitSync(w.deps, w.userId, w.orgId);
  const repository = { connectionId: w.connection.id, repoPath: "acme/team/notes" };
  expect(await listWikiGitBranches(w.deps, w.userId, w.orgId, repository)).toEqual({
    defaultBranch: "main",
    branches: ["main"],
  });
  expect(await listWikiGitFolders(w.deps, w.userId, w.orgId, { ...repository, branch: "main" })).toEqual({
    folders: [
      { path: ".", notes: 1 },
      { path: "docs", notes: 1 },
      { path: "docs/wiki", notes: 1 },
    ],
  });
  const connect = (input: { branch: string; createBranch?: boolean }) =>
    configureWikiGitSync(w.deps, w.userId, w.orgId, { ...repository, directory: "docs/wiki", ...input });
  await expect(connect({ branch: "wikki" })).rejects.toMatchObject({ code: "wiki.git_branch_missing" });
  expect(await w.saved()).toBeNull();
  expect((await listWikiGitBranches(w.deps, w.userId, w.orgId, repository)).branches).toEqual(["main"]);

  expect(await connect({ branch: "wiki", createBranch: true })).toMatchObject({ branch: "wiki" });
  // Changing how often it runs asks nothing of the repository.
  const branches = () => Promise.reject(new Error("offline"));
  const offline = { ...w.deps, remote: { ...w.deps.remote, branches } } as WikiGitSyncDeps;
  await configureWikiGitSync(offline, w.userId, w.orgId, {
    ...repository,
    directory: "docs/wiki",
    branch: "wiki",
    intervalMinutes: 30,
  });
  expect(await w.sync()).toMatchObject({ pulled: 1, conflicts: 0 });
});

test("a workspace reset asked for while the repository answers stops the connection", async () => {
  const w = await workspace();
  await w.remote({ "Guide.md": "one" });
  await removeWikiGitSync(w.deps, w.userId, w.orgId);
  const branches = async () => {
    await requestReset(w.db, w.userId, w.orgId);
    return { defaultBranch: "main", branches: ["main"] };
  };
  const deps = { ...w.deps, remote: { ...w.deps.remote, branches } } as WikiGitSyncDeps;
  const connect = configureWikiGitSync(deps, w.userId, w.orgId, {
    connectionId: w.connection.id,
    repoPath: "acme/team/notes",
    branch: "main",
  });
  await expect(connect).rejects.toMatchObject({ code: "org.resetting" });
  expect(await w.saved()).toBeNull();
});

test("a page and its file carry the same title, tags and links, each written its own way", async () => {
  const w = await workspace();
  const notes = '---\ntitle: "Plano: 2027"\ntags:\n  - Vendas\ncssclass: wide\n---\n\nFale com [[ana-lima]].\n';
  await w.remote({ "Team/plano.md": notes, "People/ana-lima.md": "---\ntitle: Ana Lima\n---\nOi" });
  const guide = await w.create("Guia de Preços", "Veja o [[Release notes]] e a `[[Release notes]]`.");
  await w.create("Release notes", "ready", "Team");
  await w.sync();
  expect(w.file("guia-de-precos.md")).toBe(
    "---\ntitle: Guia de Preços\n---\n\nVeja o [[docs/wiki/Team/release-notes|Release notes]] e a `[[Release notes]]`.",
  );
  expect(await w.page("plano-2027")).toMatchObject({
    title: "Plano: 2027",
    folder: "Team",
    tags: ["vendas"],
    body: "Fale com [[Ana Lima]].\n",
  });
  expect(w.file("Team/plano.md")).toBe(notes);
  expect(await w.sync()).toMatchObject({ pulled: 0, pushed: 0 });

  // A new title and a tag from Git on one page, and here a tag and a line on another: both arrive.
  const plan = await w.page("plano-2027");
  await updateWikiPage(w.wiki, w.actor, w.orgId, plan.id, {
    baseVersion: plan.version,
    body: `${plan.body}E com o [[Guia de Preços|guia]].\n`,
    tags: ["vendas", "2027"],
  });
  await w.remote({
    "guia-de-precos.md": w.file("guia-de-precos.md").replace("title: Guia de Preços", "title: Tabela\ntags: [x]"),
  });
  expect((await w.saved())?.pending).toEqual([{ id: plan.id, title: "Plano: 2027", folder: "Team" }]);
  expect(await w.sync()).toMatchObject({ pulled: 1, pushed: 1, conflicts: 0 });
  expect(await w.page(guide.id)).toMatchObject({ title: "Tabela", slug: "tabela", tags: ["x"] });
  expect(w.file("Team/plano.md")).toBe(
    '---\ntitle: "Plano: 2027"\ntags:\n  - vendas\n  - "2027"\ncssclass: wide\n---\n\nFale com [[ana-lima]].\nE com o [[docs/wiki/guia-de-precos|guia]].\n',
  );
  expect(await w.sync()).toMatchObject({ pulled: 0, pushed: 0 });
}, 20_000);

test("a page that came in with its file's header in the text is cleaned once, and its file stays as it was", async () => {
  const w = await workspace();
  const text = "---\ntitle: Ana Lima\ntype: person\n---\n\nVer [[Team/notas]].\n";
  await w.remote({ "People/ana.md": text, "Team/notas.md": "Plain\n" });
  await w.sync();
  const { wikiGitSyncFiles: files, wikiPages: pages } = schema;
  // As the sync left them when it copied a file whole.
  const [ana] = await w.db.select().from(pages).where(eq(pages.slug, "ana-lima"));
  if (!ana) throw new Error("Missing page");
  await w.db.update(pages).set({ title: "ana", slug: "ana", body: text }).where(eq(pages.id, ana.id));
  await w.db.update(files).set({ pageVersion: null }).where(eq(files.orgId, w.orgId));
  expect((await w.saved())?.pendingCount).toBe(0);
  expect(await w.sync()).toMatchObject({ pulled: 1, pushed: 0, conflicts: 0 });
  expect(await w.page(ana.id)).toMatchObject({ title: "Ana Lima", body: "Ver [[notas]].\n" });
  expect(w.file("People/ana.md")).toBe(text);
  expect(await w.sync()).toMatchObject({ pulled: 0, pushed: 0 });
}, 20_000);

test("a preview says what would happen before connecting and before moving, and changes nothing", async () => {
  const w = await workspace();
  await w.create("Handbook", "Reference");
  await w.create("Notes", "Here");
  const secret = await w.create("Salaries", "private");
  await setWikiPageAudience(w.wiki, w.userId, w.orgId, secret.id, { userIds: [w.userId], roleIds: [] });
  await w.remote({ "notes.md": "There", "Guides/First day.md": "Hi" });
  const target = { connectionId: w.connection.id, repoPath: "acme/team/notes", directory: "docs/wiki" };
  const preview = (input: { branch: string; createBranch?: boolean; directory?: string }) =>
    previewWikiGitSync(w.deps, w.userId, w.orgId, { ...target, ...input });
  const first = {
    sent: { count: 1, some: [{ path: "handbook.md", title: "Handbook" }] },
    received: { count: 1, some: [{ path: "Guides/First day.md", title: "First day" }] },
    differ: { count: 1, some: [{ path: "notes.md", title: "Notes" }] },
    kept: { count: 1, some: [{ path: "", title: "Salaries" }] },
    leaves: null,
    limited: false,
  };
  expect(await preview({ branch: "main" })).toEqual(first);
  await removeWikiGitSync(w.deps, w.userId, w.orgId);
  expect(await preview({ branch: "main" })).toEqual(first);
  await expect(preview({ branch: "wikki" })).rejects.toMatchObject({ code: "wiki.git_branch_missing" });
  expect(await preview({ branch: "wiki", createBranch: true })).toEqual(first);
  expect((await listWikiGitBranches(w.deps, w.userId, w.orgId, target)).branches).toEqual(["main"]);
  expect(run(w.bare, "ls-tree", "-r", "--name-only", "main").trim().split("\n")).toHaveLength(2);
  expect(await w.db.select().from(schema.wikiPages).where(eq(schema.wikiPages.orgId, w.orgId))).toHaveLength(3);
}, 20_000);

test("the wiki moves to another branch in place: what is equal is linked and what differs waits for a person", async () => {
  const w = await workspace();
  const pages = { kept: await w.create("Kept", "same"), edited: await w.create("Edited", "old") };
  await w.sync();
  await createGitBranch(w.bare, "docs-2027", "main", env);
  await w.edit(pages.edited.id, "new");
  await w.create("Later", "only on main");
  await w.sync();
  const input = { ...w.config, branch: "docs-2027" };
  await expect(
    configureWikiGitSync(w.deps, w.userId, w.orgId, { ...w.config, branch: "nowhere" }),
  ).rejects.toMatchObject({ code: "wiki.git_branch_missing" });
  const ahead = await previewWikiGitSync(w.deps, w.userId, w.orgId, input);
  expect([ahead.sent.count, ahead.received.count, ahead.differ.count]).toEqual([1, 0, 1]);
  expect(await configureWikiGitSync(w.deps, w.userId, w.orgId, input)).toMatchObject({ branch: "docs-2027" });
  expect(await w.sync()).toMatchObject({ pushed: 1, pulled: 0, conflicts: 1 });
  expect(await w.detail()).toMatchObject({ title: "Edited", wikiBody: "new", gitBody: "old", baseBody: null });
  expect(readWikiGitNote(w.file("later.md", "docs-2027")).body).toBe("only on main");
  expect(readWikiGitNote(w.file("edited.md", "main")).body).toBe("new");
  await expect(
    configureWikiGitSync(w.deps, w.userId, w.orgId, { ...input, repoPath: "acme/other" }),
  ).rejects.toMatchObject({ code: "wiki.git_sync_reconfigure" });
}, 20_000);

test("the activity says what each run did, who changed it and since when it fails", async () => {
  const w = await workspace();
  const page = await w.create("Guide", "one\ntwo");
  await w.sync();
  await w.sync();
  await w.remote({ "guide.md": "one\nTWO" });
  // The sync's own commits name nobody.
  await w.sync();
  const clone = join(root, "someone");
  run(root, "clone", "-q", w.bare, clone);
  await Bun.write(join(clone, "docs/wiki/guide.md"), "one\nthree");
  await Bun.write(join(clone, "docs/wiki/tips.md"), "Tips");
  run(clone, "add", ".");
  run(clone, "-c", "user.name=Rita", "-c", "user.email=rita@example.com", "commit", "-qm", "Edit");
  run(clone, "push", "-q", "origin", "main");
  await w.edit(page.id, "one\n2");
  w.advance(1);
  await w.sync();
  const runs = async (failed?: boolean) => (await listWikiGitRuns(w.deps, w.userId, w.orgId, { failed })).runs;
  const rita = { type: "git", name: "Rita" };
  const me = { type: "person", id: w.userId };
  expect(await runs()).toMatchObject([
    {
      pulled: 1,
      pushed: 0,
      conflicts: 1,
      userId: w.userId,
      files: [
        { way: "differs", path: "guide.md", title: "Guide", by: rita },
        { way: "in", path: "tips.md", title: "tips", by: rita },
      ],
    },
    { pulled: 1, files: [{ way: "in", by: null }] },
    { pushed: 1, error: null, files: [{ way: "out", path: "guide.md", slug: "guide", by: me }] },
  ]);
  expect((await w.saved())?.conflicts).toMatchObject([
    { title: "Guide", wikiBy: me, gitBy: { name: "Rita" }, kind: "content" },
  ]);

  run(w.bare, "branch", "-m", "main", "trunk");
  const began = w.deps.now?.().toISOString();
  for (let i = 0; i < 3; i++) {
    await expect(w.sync()).rejects.toMatchObject({ code: "wiki.git_branch_missing" });
    w.advance(5);
  }
  expect(await runs(true)).toMatchObject([{ error: "wiki.git_branch_missing", times: 3, at: began }]);
  expect(await w.saved()).toMatchObject({ lastError: "wiki.git_branch_missing", failingSince: began });

  // A page limited afterwards is no longer named to whoever can't open it.
  await setWikiPageAudience(w.wiki, w.userId, w.orgId, page.id, { userIds: [w.userId], roleIds: [] });
  const other = await addMember(w.db, w.orgId, "member", "bia");
  const [role] = await w.db
    .insert(schema.orgRoles)
    .values({ orgId: w.orgId, kind: "custom", name: "Docs", permissions: ["edit_wiki", "manage_connectors"] })
    .returning();
  if (!role) throw new Error("Missing role");
  await w.db.insert(schema.organizationMemberRoles).values({ orgId: w.orgId, userId: other.id, roleId: role.id });
  const seen = await listWikiGitRuns(w.deps, other.id, w.orgId);
  expect(seen.runs.at(-1)).toMatchObject({ pushed: 1, files: [] });
  expect(seen.runs[1]?.files).toMatchObject([{ path: "tips.md" }]);
}, 30_000);
