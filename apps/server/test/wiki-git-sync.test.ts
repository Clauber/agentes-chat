import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import type { WikiGitSyncDeps } from "@agenteschat/engine";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

let server: TestServer;
afterEach(async () => server?.close());

/** A Git host with one repository, on `main` and `docs/next`. */
function gitHost() {
  const asked: string[] = [];
  const branches = ["docs/next", "main"];
  const remote: NonNullable<WikiGitSyncDeps["remote"]> = {
    branches: async (at) => {
      asked.push(at.remote);
      return { defaultBranch: "main", branches };
    },
    folders: async (at, branch) => {
      asked.push(`${at.remote}#${branch}`);
      return [
        { path: ".", notes: 3 },
        { path: "docs", notes: 2 },
      ];
    },
    createBranch: async (_at, branch, from) => {
      branches.push(branch);
      asked.push(`${from} > ${branch}`);
    },
  };
  const file = { sha: "a".repeat(40), body: "---\ntitle: First day\n---\n\nHi" };
  const repository: NonNullable<WikiGitSyncDeps["withRepository"]> = async (target, use) => {
    asked.push(`${target.branch}:${target.directory}`);
    return use({
      head: null,
      files: new Map([["guides/first.md", file]]),
      authors: async () => new Map(),
      publish: async () => null,
    });
  };
  return { remote, repository, asked };
}

async function setup() {
  const git = gitHost();
  const http = Object.assign(async () => Response.json({ id: 42, username: "demo" }), { preconnect: () => {} });
  server = await createTestServer({
    env: { ALLOW_SIGNUP: "true" },
    wikiGitRemote: git.remote,
    wikiGitRepository: git.repository,
    http,
  });
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const endpoint = `/api/app/organizations/${orgId}/wiki/git-sync`;
  const connected = await owner(`/api/app/organizations/${orgId}/connectors`, {
    json: { connector: "gitlab", apiKey: "glpat-team-000000000000" },
  });
  expect(connected.status).toBe(201);
  const connection = (await connected.json()) as { id: string };
  const input = {
    connectionId: connection.id,
    repoPath: "gitlab:acme/team/notes",
    branch: "docs/next",
    directory: "/docs/wiki/",
  };
  const save = (
    patch: Partial<typeof input> & { createBranch?: boolean; intervalMinutes?: number; folder?: string } = {},
  ) => owner(endpoint, { method: "PUT", json: { ...input, ...patch } });
  return { owner, orgId, endpoint, input, save, asked: git.asked };
}

test("wiki Git settings use the host's own path, preserve pause and reject retargeting or deleting a running sync", async () => {
  const { owner, endpoint, input, save } = await setup();
  expect(await (await owner(endpoint)).json()).toEqual({ sync: null, syncs: [] });
  for (const patch of [
    { branch: "HEAD" },
    { branch: "main/" },
    { directory: "../folder" },
    { directory: "docs/.git" },
    { repoPath: "bad?query/name" },
    { repoPath: "github:acme/repo" },
  ]) {
    expect((await save(patch)).status).toBe(400);
  }
  const result = await save();
  expect(result.status).toBe(200);
  const { sync } = (await result.json()) as { sync: { id: string } };
  expect(sync).toMatchObject({
    enabled: true,
    host: "gitlab",
    repoPath: "acme/team/notes",
    url: "https://gitlab.com/acme/team/notes",
    directory: "docs/wiki",
    intervalMinutes: 5,
    conflicts: [],
  });
  expect((await save({ repoPath: "acme/team/other" })).status).toBe(409);
  expect((await save({ branch: "other" })).status).toBe(400);
  expect(await (await save({ branch: "main" })).json()).toMatchObject({ sync: { id: sync.id, branch: "main" } });
  await save();
  expect((await owner(endpoint, { method: "PATCH", json: { enabled: false } })).status).toBe(200);
  expect(await (await save({ intervalMinutes: 15 })).json()).toMatchObject({
    sync: { enabled: false, intervalMinutes: 15 },
  });
  await server.db
    .update(schema.wikiGitSyncs)
    .set({ syncingUntil: new Date(Date.now() + 60_000) })
    .where(eq(schema.wikiGitSyncs.id, sync.id));
  expect((await owner(endpoint, { method: "DELETE" })).status).toBe(409);
  expect((await save()).status).toBe(409);
  await server.db.update(schema.wikiGitSyncs).set({ syncingUntil: null }).where(eq(schema.wikiGitSyncs.id, sync.id));
  expect((await owner(endpoint, { method: "DELETE" })).status).toBe(204);
  expect(await (await owner(endpoint)).json()).toEqual({ sync: null, syncs: [] });
  await server.db
    .update(schema.connectorConnections)
    .set({ status: "needs_reconnect" })
    .where(eq(schema.connectorConnections.id, input.connectionId));
  expect((await save()).status).toBe(400);
});

test("the repository's branches and folders are listed to choose from, and a missing branch saves nothing", async () => {
  const { owner, endpoint, input, save, asked } = await setup();
  const { connectionId, repoPath } = input;
  const query = new URLSearchParams({ connectionId, repoPath });
  const branches = await owner(`${endpoint}/branches?${query}`);
  expect(await branches.json()).toEqual({ defaultBranch: "main", branches: ["docs/next", "main"] });
  query.set("branch", "docs/next");
  const folders = await owner(`${endpoint}/folders?${query}`);
  expect(await folders.json()).toEqual({
    folders: [
      { path: ".", notes: 3 },
      { path: "docs", notes: 2 },
    ],
  });
  const remote = "https://gitlab.com/acme/team/notes.git";
  expect(asked).toEqual([remote, `${remote}#docs/next`]);

  const refused = await save({ branch: "wiki" });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ error: { code: "wiki.git_branch_missing" } });
  expect(await (await owner(endpoint)).json()).toEqual({ sync: null, syncs: [] });
  expect(asked).not.toContain("main > wiki");
  expect((await save({ branch: "wiki", createBranch: true })).status).toBe(200);
  expect(asked).toContain("main > wiki");
});

test("a preview counts what would travel, and what the sync did is listed with its pages", async () => {
  const { owner, orgId, endpoint, input, save, asked } = await setup();
  await owner(`/api/app/organizations/${orgId}/wiki/pages`, { json: { title: "Handbook", body: "Hi" } });
  const preview = await owner(`${endpoint}/preview`, { json: { ...input, branch: "wiki", createBranch: true } });
  expect(await preview.json()).toEqual({
    sent: { count: 1, some: [{ path: "handbook.md", title: "Handbook" }] },
    received: { count: 1, some: [{ path: "guides/first.md", title: "First day" }] },
    differ: { count: 0, some: [] },
    kept: { count: 0, some: [] },
    leaves: null,
    limited: false,
  });
  expect(asked.slice(-1)).toEqual(["main:docs/wiki"]);
  expect((await owner(`${endpoint}/preview`, { json: { ...input, branch: "wiki" } })).status).toBe(400);
  expect(await (await owner(`${endpoint}/activity`)).json()).toEqual({ runs: [], nextCursor: null });

  await save();
  expect(await (await owner(`${endpoint}/run`, { json: {} })).json()).toMatchObject({ pulled: 1, pushed: 1 });
  const activity = async (query = "") => (await owner(`${endpoint}/activity${query}`)).json();
  expect(await activity()).toMatchObject({
    runs: [
      {
        pulled: 1,
        pushed: 1,
        files: [
          { way: "in", title: "First day", by: null },
          { way: "out", slug: "handbook", by: { type: "person" } },
        ],
      },
    ],
  });
  expect(await activity("?failed=true")).toEqual({ runs: [], nextCursor: null });
});

test("each folder of the wiki has a connection of its own, run, paused and removed by its id", async () => {
  const { owner, orgId, endpoint, save } = await setup();
  await owner(`/api/app/organizations/${orgId}/wiki/pages`, {
    json: { title: "Tone", folder: "Marketing", body: "Hi" },
  });
  const whole = (await (await save()).json()) as { sync: { id: string } };
  const taken = await save({ folder: "Marketing" });
  expect(await taken.json()).toMatchObject({ error: { code: "wiki.git_directory_taken" } });
  const place = { repoPath: "acme/marketing", folder: "Marketing" };
  const { sync } = (await (await save(place)).json()) as { sync: { id: string } };
  expect(sync).toMatchObject({ folder: "Marketing", limited: false, sharesLimited: false, pendingCount: 1 });
  expect(await (await owner(endpoint)).json()).toMatchObject({
    sync: { id: whole.sync.id, folder: "", pendingCount: 0 },
    syncs: [{ id: whole.sync.id }, { id: sync.id }],
  });
  const { id: syncId } = sync;
  expect(await (await owner(`${endpoint}/run`, { json: { syncId } })).json()).toMatchObject({ pushed: 1, moved: 0 });
  expect(await (await owner(`${endpoint}/activity?syncId=${syncId}`)).json()).toMatchObject({
    runs: [{ pushed: 1, moved: 0 }],
  });
  expect(await (await owner(`${endpoint}/activity`)).json()).toMatchObject({ runs: [] });
  const paused = await owner(endpoint, { method: "PATCH", json: { enabled: false, syncId } });
  expect(await paused.json()).toMatchObject({ sync: { id: syncId, enabled: false } });
  expect((await owner(`${endpoint}?syncId=${syncId}`, { method: "DELETE" })).status).toBe(204);
  expect(await (await owner(endpoint)).json()).toMatchObject({ syncs: [{ id: whole.sync.id, enabled: true }] });
});

test("a manager cannot connect the wiki to Git during a workspace reset", async () => {
  const { owner, orgId, endpoint, save } = await setup();
  await server.db
    .update(schema.organizations)
    .set({ resetRequestedAt: new Date() })
    .where(eq(schema.organizations.id, orgId));
  const response = await save();
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: "org.resetting", params: { name: "Acme" } } });
  expect(await (await owner(endpoint)).json()).toEqual({ sync: null, syncs: [] });
});

test("a wiki editor without connector management cannot read or resolve a conflict or use the sync endpoints", async () => {
  const { owner, orgId, endpoint, input, save } = await setup();
  const member = await joinByInvitation(server, owner, orgId, "editor@example.com");
  expect((await save()).status).toBe(200);
  const create = await member(`/api/app/organizations/${orgId}/wiki/pages`, {
    json: { title: "Handbook", body: "Wiki text" },
  });
  expect(create.status).toBe(201);
  for (const [path, method, json] of [
    ["", "GET", undefined],
    ["", "PUT", input],
    ["", "PATCH", { enabled: false }],
    ["/run", "POST", {}],
    ["/preview", "POST", input],
    ["/activity", "GET", undefined],
    [`/branches?connectionId=${input.connectionId}&repoPath=acme/notes`, "GET", undefined],
    [`/folders?connectionId=${input.connectionId}&repoPath=acme/notes&branch=main`, "GET", undefined],
    [`/conflicts/${crypto.randomUUID()}`, "GET", undefined],
    [`/conflicts/${crypto.randomUUID()}`, "POST", { choice: "git", revision: "a".repeat(64) }],
    ["", "DELETE", undefined],
  ] as const) {
    expect((await member(endpoint + path, { method, json })).status).toBe(403);
  }
});

test("only a selected conflict returns texts, and the API requires the version actually reviewed", async () => {
  const { owner, orgId, endpoint, save } = await setup();
  const { sync } = (await (await save()).json()) as { sync: { id: string } };
  const created = await owner(`/api/app/organizations/${orgId}/wiki/pages`, {
    json: { title: "Intro", body: "Workspace" },
  });
  expect(created.status).toBe(201);
  const [page] = await server.db.select().from(schema.wikiPages).where(eq(schema.wikiPages.orgId, orgId));
  if (!page) throw new Error("Missing page");
  const [file] = await server.db
    .insert(schema.wikiGitSyncFiles)
    .values({
      orgId,
      syncId: sync.id,
      pageId: page.id,
      filePath: "intro.md",
      commonBody: "previous",
      conflictBase: "previous",
      conflictRemote: "Repository",
      conflictKind: "content",
      conflictAt: new Date(),
    })
    .returning();
  if (!file) throw new Error("Missing conflict");
  const url = `${endpoint}/conflicts/${file.id}`;
  const listed = await owner(endpoint);
  expect(await listed.text()).not.toContain("Repository");
  const detail = (await (await owner(url)).json()) as { revision: string };
  expect(detail).toMatchObject({ wikiBody: "Workspace", gitBody: "Repository", baseBody: "previous" });
  expect((await owner(url, { json: { choice: "git" } })).status).toBe(400);
  expect((await owner(url, { json: { choice: "git", revision: "0".repeat(64) } })).status).toBe(409);
  const resolved = await owner(url, { json: { choice: "merge", revision: detail.revision, body: "Combined" } });
  expect(resolved.status).toBe(200);
  expect(await resolved.json()).toMatchObject({ sync: { conflicts: [], pendingCount: 1 } });
  expect((await owner(url)).status).toBe(404);
});
