import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, schema } from "@agenteschat/db";
import { type ConnectorDeps, createApiKeyConnection } from "../src/connectors/connections";
import { createRole, setMemberRoles } from "../src/roles";
import {
  createWikiPage,
  getWikiPage,
  listWikiFolders,
  moveWikiFolder,
  moveWikiPage,
  setWikiFolderAudience,
  setWikiPageAudience,
  updateWikiPage,
  type WikiActor,
} from "../src/wiki";
import { readWikiGitNote } from "../src/wiki-git-format";
import { createGitBranch, gitBranches, gitFolders, withGitIndex } from "../src/wiki-git-repository";
import {
  configureWikiGitSync,
  getWikiGitConflict,
  getWikiGitSync,
  listWikiGitRuns,
  listWikiGitSyncs,
  previewWikiGitSync,
  removeWikiGitSync,
  runDueWikiGitSyncs,
  setWikiGitSyncEnabled,
  syncWikiGitRepository,
  type WikiGitSyncDeps,
} from "../src/wiki-git-sync";
import { addMember, type Fixture, setup } from "./fixtures";
import { env, run } from "./wiki-git-fixture";

/** Folders of the wiki, each with a repository of its own. */

let f: Fixture;
let root: string;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  await f?.close();
});

async function company(...names: string[]) {
  f = await setup();
  const { db, pubsub, owner, org } = f;
  const orgId = org.id;
  root = await mkdtemp(join(tmpdir(), "wiki-folders-test-"));
  const bareOf = (remote: string) =>
    join(
      root,
      `${remote
        .split("/")
        .pop()
        ?.replace(/\.git$/, "")}.git`,
    );
  for (const name of names) run(root, "init", "-q", "--bare", "-b", "main", bareOf(name));
  const http = Object.assign(async () => Response.json({ id: 42, username: "demo" }), { preconnect: () => {} });
  const connectors: ConnectorDeps = { db, keyWrappers: [f.keyWrapper], publicUrl: "https://chat.example.com", http };
  const connection = await createApiKeyConnection(connectors, owner.id, orgId, {
    connector: "gitlab",
    apiKey: "glpat-team-000000000000",
  });
  const wiki = { db, pubsub };
  const person: WikiActor = { type: "person", userId: owner.id };
  const deps: WikiGitSyncDeps = {
    db,
    connectors,
    wiki,
    withRepository: (target, use) => withGitIndex({ ...target, remote: bareOf(target.remote) }, env, use),
    remote: {
      branches: ({ remote }) => gitBranches(bareOf(remote), env),
      folders: ({ remote }, branch) => gitFolders(bareOf(remote), branch, env),
      createBranch: ({ remote }, branch, from) => createGitBranch(bareOf(remote), branch, from, env),
    },
  };
  const at = (repo: string, folder: string, directory = "wiki") => ({
    connectionId: connection.id,
    repoPath: `acme/${repo}`,
    branch: "main",
    directory,
    folder,
  });
  const files = (repo: string) => {
    try {
      return run(bareOf(repo), "ls-tree", "-r", "--name-only", "main").trim().split("\n").filter(Boolean);
    } catch {
      return [];
    }
  };
  return {
    db,
    orgId,
    userId: owner.id,
    deps,
    wiki,
    person,
    at,
    files,
    connect: (repo: string, folder: string, more: { directory?: string; shareLimited?: boolean } = {}) =>
      configureWikiGitSync(deps, owner.id, orgId, { ...at(repo, folder, more.directory), ...more }),
    preview: (repo: string, folder: string) => previewWikiGitSync(deps, owner.id, orgId, at(repo, folder)),
    sync: (id: string) => syncWikiGitRepository(deps, owner.id, orgId, id),
    saved: (id: string) => getWikiGitSync(deps, owner.id, orgId, id),
    create: (title: string, folder: string, body = title, actor: WikiActor = person) =>
      createWikiPage(wiki, actor, orgId, { title, folder, body }, { allowDuplicate: true }),
    page: (ref: string) => getWikiPage(db, person, orgId, ref),
    text: (repo: string, path: string) => readWikiGitNote(run(bareOf(repo), "show", `main:${path}`)).body,
    commit: (repo: string, changes: Record<string, string>, directory = "wiki") =>
      withGitIndex({ remote: bareOf(repo), branch: "main", directory }, env, (git) =>
        git.publish(new Map(Object.entries(changes)), async () => {}),
      ),
    limit: (folder: string, userIds: string[] | null) =>
      setWikiFolderAudience(wiki, owner.id, orgId, folder, userIds && { userIds, roleIds: [] }, null),
  };
}

test("a page an agent writes in a folder reaches that folder's repository and no other, and an edit there comes back", async () => {
  const w = await company("handbook", "marketing");
  await w.create("Holidays", "HR");
  const all = await w.connect("handbook", "");
  const marketing = await w.connect("marketing", "Marketing");
  // Nothing in it yet, and still a folder of the wiki.
  expect((await listWikiFolders(w.db, w.userId, w.orgId)).map(({ folder }) => folder)).toEqual(["Marketing"]);

  const agent: WikiActor = { type: "agent", agentId: f.agent.id, requestedByUserId: w.userId };
  const brief = await w.create("Launch", "Marketing/Campaigns", "Go in May. See [[holidays]].", agent);
  expect(await w.sync(all.id)).toMatchObject({ pushed: 1, pulled: 0 });
  expect(await w.sync(marketing.id)).toMatchObject({ pushed: 1, pulled: 0 });
  expect(w.files("handbook")).toEqual(["wiki/HR/holidays.md"]);
  // From its own folder down: the repository is marketing's already.
  expect(w.files("marketing")).toEqual(["wiki/Campaigns/launch.md"]);

  await w.commit("marketing", { "Campaigns/launch.md": "Go in June.\n", "tone.md": "Short sentences." });
  expect(await w.sync(marketing.id)).toMatchObject({ pushed: 0, pulled: 2 });
  expect(await w.sync(all.id)).toMatchObject({ pushed: 0, pulled: 0 });
  expect((await w.page(brief.id)).body).toBe("Go in June.\n");
  expect(await w.page("tone")).toMatchObject({ folder: "Marketing", body: "Short sentences." });
  expect(w.files("handbook")).toEqual(["wiki/HR/holidays.md"]);
  expect((await listWikiGitSyncs(w.deps, w.userId, w.orgId)).map(({ folder }) => folder)).toEqual(["", "Marketing"]);

  // A file of the wiki's repository in that folder's place would reach marketing's too: it stays out.
  await w.commit("handbook", { "Marketing/plan.md": "From the handbook" });
  expect(await w.sync(all.id)).toMatchObject({ pulled: 0 });
  expect(w.files("marketing")).toHaveLength(2);
}, 30_000);

test("a file with no title goes by its first heading when that is its name written out, and stays as it is", async () => {
  const w = await company("docs");
  const docs = await w.connect("docs", "Docs");
  const files = {
    "plantao.md": "# **Plantão**\n\nUma pessoa por semana.\n",
    "getting-started.md": "\n# Getting Started\n\nInstall it.\n",
    "faq.md": "# Questions people ask\n\nNone.\n",
  };
  await w.commit("docs", files);
  expect(await w.sync(docs.id)).toMatchObject({ pulled: 3 });
  const titles = await Promise.all(
    ["plantao", "getting-started", "faq"].map(async (slug) => (await w.page(slug)).title),
  );
  expect(titles).toEqual(["Plantão", "Getting Started", "faq"]);
  await updateWikiPage(w.wiki, w.person, w.orgId, "plantao", {
    baseVersion: 1,
    body: "# Plantão\n\nDuas pessoas.\n",
  });
  expect(await w.sync(docs.id)).toMatchObject({ pushed: 1, pulled: 0 });
  expect(w.text("docs", "wiki/plantao.md")).toBe("# Plantão\n\nDuas pessoas.\n");
  expect((await w.page("plantao")).title).toBe("Plantão");
}, 30_000);

test("a folder given its own repository, or a page moved to it, leaves the old one only after it arrives", async () => {
  const w = await company("handbook", "sales");
  const pitch = await w.create("Pitch", "Sales");
  const edited = await w.create("Prices", "Sales", "10");
  const intro = await w.create("Intro", "");
  const all = await w.connect("handbook", "");
  await w.sync(all.id);
  expect(w.files("handbook")).toEqual(["wiki/Sales/pitch.md", "wiki/Sales/prices.md", "wiki/intro.md"]);

  const ahead = await w.preview("sales", "Sales");
  expect(ahead).toMatchObject({ sent: { count: 2 }, leaves: { repoPath: "acme/handbook", count: 2 }, limited: false });
  const sales = await w.connect("sales", "Sales");
  await w.commit("handbook", { "Sales/prices.md": "Changed there meanwhile" });
  expect(await w.sync(all.id)).toMatchObject({ pushed: 0, moved: 0 });
  // Sales' repository has them now, so the old one lets go at once, not when its own hour comes.
  await w.sync(sales.id);
  expect(w.files("sales")).toEqual(["wiki/pitch.md", "wiki/prices.md"]);
  // What someone wrote there in the meantime is nobody's to delete, nor does it come in again.
  expect(w.files("handbook")).toEqual(["wiki/Sales/prices.md", "wiki/intro.md"]);
  expect((await w.page(edited.id)).body).toBe("10");
  const { runs } = await listWikiGitRuns(w.deps, w.userId, w.orgId, { id: all.id });
  expect(runs[0]).toMatchObject({ moved: 1, files: [{ way: "moved", title: "Pitch" }] });

  await moveWikiPage(w.wiki, w.person, w.orgId, intro.id, "Sales");
  await w.sync(all.id);
  expect(w.files("handbook")).toContain("wiki/intro.md");
  await w.sync(sales.id);
  expect(w.files("handbook")).toEqual(["wiki/Sales/prices.md"]);
  expect(w.files("sales")).toEqual(["wiki/intro.md", "wiki/pitch.md", "wiki/prices.md"]);
  expect((await w.page(pitch.id)).folder).toBe("Sales");

  // Disconnected, the folder is part of the whole wiki again.
  await removeWikiGitSync(w.deps, w.userId, w.orgId, sales.id);
  await w.sync(all.id);
  expect(w.files("handbook")).toEqual(["wiki/Sales/intro.md", "wiki/Sales/pitch.md", "wiki/Sales/prices.md"]);
}, 30_000);

test("a page that went to another repository leaves a paused one only when that one runs again", async () => {
  const w = await company("marketing", "finance");
  const budget = await w.create("Budget", "Marketing");
  const marketing = await w.connect("marketing", "Marketing");
  const finance = await w.connect("finance", "Finance");
  await w.sync(marketing.id);
  await setWikiGitSyncEnabled(w.deps, w.userId, w.orgId, false, marketing.id);
  await moveWikiPage(w.wiki, w.person, w.orgId, budget.id, "Finance");
  await w.sync(finance.id);
  expect(w.files("finance")).toEqual(["wiki/budget.md"]);
  expect(w.files("marketing")).toEqual(["wiki/budget.md"]);
  await setWikiGitSyncEnabled(w.deps, w.userId, w.orgId, true, marketing.id);
  await w.sync(marketing.id);
  expect(w.files("marketing")).toEqual([]);
}, 30_000);

test("a page moved to where nobody sends it leaves the repository it was in", async () => {
  const w = await company("handbook", "legal");
  const { id } = await w.connect("handbook", "Team");
  const [open, closed, unagreed] = [
    await w.create("Recipes", "Team"),
    await w.create("Salaries", "Team"),
    await w.create("Lawsuit", "Team"),
  ];
  const written = await w.create("Layoffs", "Team");
  await w.create("Bonus", "Team/Pay");
  await w.create("Holidays", "Team");
  await w.sync(id);
  expect(w.files("handbook")).toHaveLength(6);

  await w.limit("HR", [w.userId]);
  await w.limit("Legal", [w.userId]);
  const legal = await w.connect("legal", "Legal");
  await moveWikiPage(w.wiki, w.person, w.orgId, open.id, "Kitchen");
  await moveWikiPage(w.wiki, w.person, w.orgId, closed.id, "HR");
  await moveWikiPage(w.wiki, w.person, w.orgId, written.id, "HR");
  await moveWikiPage(w.wiki, w.person, w.orgId, unagreed.id, "Legal");
  await moveWikiFolder(w.wiki, w.userId, w.orgId, "Team/Pay", "HR/Pay");
  await w.commit("handbook", { "layoffs.md": "Changed there meanwhile" });
  await w.sync(legal.id);
  expect(await w.sync(id)).toMatchObject({ moved: 4, pushed: 0, pulled: 0, conflicts: 0 });
  // What someone wrote in Git since is nobody's to delete.
  expect(w.files("handbook")).toEqual(["wiki/holidays.md", "wiki/layoffs.md"]);
  expect(w.files("legal")).toEqual([]);
  // Nobody lost a page: each is in the wiki where it went, and goes once someone agrees to send that folder.
  expect(await w.page(closed.id)).toMatchObject({ folder: "HR", body: "Salaries" });
  await w.connect("legal", "Legal", { shareLimited: true });
  await w.sync(legal.id);
  expect(w.files("legal")).toEqual(["wiki/lawsuit.md"]);
}, 30_000);

test("in the whole wiki's repository too, and a page that came back, or whose folder was only renamed, stays", async () => {
  const w = await company("handbook");
  const [salaries, plan] = [await w.create("Salaries", "Team"), await w.create("Plan", "Team")];
  await w.create("Menu", "Food");
  const { id } = await w.connect("handbook", "");
  await w.sync(id);
  await w.limit("HR", [w.userId]);
  await moveWikiPage(w.wiki, w.person, w.orgId, salaries.id, "HR");
  await moveWikiPage(w.wiki, w.person, w.orgId, plan.id, "Food");
  await moveWikiPage(w.wiki, w.person, w.orgId, plan.id, "Team");
  await moveWikiFolder(w.wiki, w.userId, w.orgId, "Food", "Kitchen");
  expect(await w.sync(id)).toMatchObject({ moved: 1 });
  expect(w.files("handbook")).toEqual(["wiki/Food/menu.md", "wiki/Team/plan.md"]);
  // Limited where they are, they stop being sent and stay as they were: nobody moved them.
  await w.limit("Team", [w.userId]);
  await w.limit("Kitchen", [w.userId]);
  expect(await w.sync(id)).toMatchObject({ moved: 0 });
  expect(w.files("handbook")).toEqual(["wiki/Food/menu.md", "wiki/Team/plan.md"]);
}, 30_000);

test("a limited folder goes only when someone agreed, and a page narrower than it never does", async () => {
  const w = await company("legal");
  const ana = await addMember(w.db, w.orgId, "member", "ana");
  await w.create("Contracts", "Legal");
  const salary = await w.create("Salary", "Legal");
  await w.limit("Legal", [w.userId, ana.id]);
  await setWikiPageAudience(w.wiki, w.userId, w.orgId, salary.id, { userIds: [w.userId], roleIds: [] });

  expect(await w.preview("legal", "Legal")).toMatchObject({
    limited: true,
    sent: { count: 1, some: [{ title: "Contracts" }] },
    kept: { count: 1, some: [{ title: "Salary" }] },
  });
  const { id } = await w.connect("legal", "Legal");
  expect(await w.saved(id)).toMatchObject({ limited: true, sharesLimited: false, pendingCount: 0 });
  expect(await w.sync(id)).toMatchObject({ pushed: 0 });
  await w.connect("legal", "Legal", { shareLimited: true });
  expect(await w.sync(id)).toMatchObject({ pushed: 1 });
  expect(w.files("legal")).toEqual(["wiki/contracts.md"]);

  // What comes from the repository is seen by the folder's people only.
  await w.commit("legal", { "nda.md": "Sign first" });
  expect(await w.sync(id)).toMatchObject({ pulled: 1 });
  const bia = await addMember(w.db, w.orgId, "member", "bia");
  const read = (userId: string) => getWikiPage(w.db, { type: "person", userId }, w.orgId, "nda");
  expect((await read(ana.id)).body).toBe("Sign first");
  await expect(read(bia.id)).rejects.toMatchObject({ code: "wiki.no_access" });
}, 30_000);

test("a folder limited after it was connected stops sending until someone agrees", async () => {
  const w = await company("team");
  const page = await w.create("Plan", "Team", "one");
  const { id } = await w.connect("team", "Team");
  await w.sync(id);
  await w.limit("Team", [w.userId]);
  await updateWikiPage(w.wiki, w.person, w.orgId, page.id, { baseVersion: page.version, body: "secret" });
  await w.commit("team", { "new.md": "From Git" });
  expect(await w.sync(id)).toMatchObject({ pushed: 0, pulled: 0 });
  expect(w.text("team", "wiki/plan.md")).toBe("one");
  await w.connect("team", "Team", { shareLimited: true });
  expect(await w.sync(id)).toMatchObject({ pushed: 1, pulled: 1 });
  expect(w.text("team", "wiki/plan.md")).toBe("secret");
}, 30_000);

test("whoever manages the connections but doesn't see a folder learns nothing of its sync", async () => {
  const w = await company("legal", "other");
  await w.create("Contracts", "Legal", "wiki side");
  await w.limit("Legal", [w.userId]);
  await w.commit("legal", { "contracts.md": "git side" });
  const { id } = await w.connect("legal", "Legal", { shareLimited: true });
  expect(await w.sync(id)).toMatchObject({ conflicts: 1 });
  const [conflict] = (await w.saved(id))?.conflicts ?? [];
  if (!conflict) throw new Error("Expected a conflict");

  const bia = await addMember(w.db, w.orgId, "member", "bia");
  const role = await createRole(w.db, w.userId, w.orgId, {
    name: "Connections",
    permissions: ["edit_wiki", "manage_connectors"],
  });
  await setMemberRoles(w.db, w.userId, w.orgId, bia.id, [role.id]);
  expect(await listWikiGitSyncs(w.deps, bia.id, w.orgId)).toEqual([]);
  expect(await getWikiGitSync(w.deps, bia.id, w.orgId, id)).toBeNull();
  expect(await listWikiGitRuns(w.deps, bia.id, w.orgId, { id })).toEqual({ runs: [], nextCursor: null });
  await expect(getWikiGitConflict(w.deps, bia.id, w.orgId, conflict.id)).rejects.toMatchObject({
    code: "wiki.git_conflict_missing",
  });
  await expect(syncWikiGitRepository(w.deps, bia.id, w.orgId, id)).rejects.toMatchObject({
    code: "wiki.git_sync_missing",
  });
  await removeWikiGitSync(w.deps, bia.id, w.orgId, id);
  expect(await w.saved(id)).not.toBeNull();
  await expect(configureWikiGitSync(w.deps, bia.id, w.orgId, w.at("other", "Legal/New"))).rejects.toMatchObject({
    code: "wiki.no_access",
  });
}, 30_000);

test("two folders of the wiki never share a place in a repository", async () => {
  const w = await company("docs");
  await w.connect("docs", "Marketing", { directory: "teams/marketing" });
  for (const directory of ["teams/marketing", "teams", "teams/marketing/new", "."]) {
    const taken = { code: "wiki.git_directory_taken" };
    await expect(w.connect("docs", "Sales", { directory })).rejects.toMatchObject(taken);
  }
  await w.connect("docs", "Sales", { directory: "teams/sales" });
  await w.create("Tone", "Marketing");
  await w.create("Pitch", "Sales");
  expect(await runDueWikiGitSyncs({ ...w.deps, now: () => new Date(Date.now() + 3_600_000) })).toBe(2);
  expect(w.files("docs")).toEqual(["teams/marketing/tone.md", "teams/sales/pitch.md"]);
}, 30_000);

test("a renamed folder keeps its repository, and its files stay where they were", async () => {
  const w = await company("marketing");
  await w.create("Tone", "Marketing/Brand");
  const { id } = await w.connect("marketing", "Marketing");
  await w.sync(id);
  await moveWikiFolder(w.wiki, w.userId, w.orgId, "Marketing", "Growth");
  expect(await w.saved(id)).toMatchObject({ folder: "Growth" });
  await w.commit("marketing", { "Brand/colors.md": "Blue" });
  expect(await w.sync(id)).toMatchObject({ pulled: 1, pushed: 0, moved: 0 });
  expect((await w.page("colors")).folder).toBe("Growth/Brand");
  expect(w.files("marketing")).toEqual(["wiki/Brand/colors.md", "wiki/Brand/tone.md"]);
  const audit = await w.db
    .select({ action: schema.auditLog.action, target: schema.auditLog.targetId })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.orgId, w.orgId), eq(schema.auditLog.action, "wiki.git_connected")));
  expect(audit).toEqual([{ action: "wiki.git_connected", target: "Marketing" }]);
}, 30_000);

test("a folder both sides already have, each with its own capitals and accents, stays one folder", async () => {
  const w = await company("team");
  await w.create("Horizon", "Marketing/Campaigns");
  await w.create("Week", "Marketing/Plantão");
  await w.commit("team", { "campaigns/january.md": "Three videos", "plantao/rules.md": "One person" });
  const { id } = await w.connect("team", "Marketing");
  expect(await w.sync(id)).toMatchObject({ pulled: 2, pushed: 2, conflicts: 0 });
  expect(w.files("team")).toEqual([
    "wiki/campaigns/horizon.md",
    "wiki/campaigns/january.md",
    "wiki/plantao/rules.md",
    "wiki/plantao/week.md",
  ]);
  expect((await w.page("january")).folder).toBe("Marketing/Campaigns");
  expect((await w.page("rules")).folder).toBe("Marketing/Plantão");
}, 30_000);
