import { afterEach, describe, expect, test } from "bun:test";
import { parseImport } from "@agenteschat/client/lib/import/index";
import { and, eq, schema } from "@agenteschat/db";
import { ARTIFACT_LIMITS, listZip, setOrgLimits, zip } from "@agenteschat/engine";
import {
  type Browser,
  browser,
  createTestServer,
  joinByInvitation,
  ORIGIN,
  seedOrg,
  signUp,
  type TestServer,
} from "./harness";

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const TEAM = '{"format":"openmaus.package","version":2,"package":{}}';
const AGENTS = "agents:\n  - id: knowledge\n    name: Knowledge\n";

interface Entry {
  path: string;
  size?: number;
  type?: string;
  mode?: string;
}

/** A tenant package next to an OpenClaw-style workspace, with what must never be read. */
const PACKAGE: Entry[] = [
  { path: "tenant", type: "tree", mode: "040000" },
  { path: "tenant/.env.json" },
  { path: "tenant/CLAW.md" },
  { path: "tenant/agents.yaml", size: AGENTS.length },
  { path: "tenant/agents", type: "tree", mode: "040000" },
  { path: "tenant/agents/README.md" },
  { path: "tenant/agents/expense-review.yaml" },
  { path: "tenant/agents/scout/AGENTS.md" },
  { path: "tenant/agents/scout/deep/notes.md" },
  { path: "tenant/auth-profiles.json" },
  { path: "tenant/catalog/items.md" },
  { path: "tenant/cron/jobs.json" },
  { path: "tenant/link.md", mode: "120000" },
  { path: "tenant/logo.png", size: 2000 },
  { path: "tenant/memory/2026-10-19.md" },
  { path: "tenant/memory/2026-10-20.md" },
  { path: "tenant/model.yaml" },
  { path: "tenant/skills/triage/SKILL.md" },
  { path: "tenant/skills/triage/references/labels.md" },
  { path: "tenant/skills/triage/run.sh" },
  { path: "other/agents.yaml" },
];

/** Fake GitHub: a team file, and one repository (`acme/pacote`) listed with the recursive trees API. */
function fakeGithub(tree: Entry[] = PACKAGE, options: { truncated?: boolean } = {}) {
  const fetched: string[] = [];
  const raw = "https://raw.githubusercontent.com/acme/pacote/main/";
  const http = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    fetched.push(url);
    if (init?.redirect !== "error") return new Response("redirects must be refused", { status: 500 });
    if (url === "https://raw.githubusercontent.com/acme/time/main/sales.openmaus.json") return new Response(TEAM);
    if (url === "https://raw.githubusercontent.com/acme/time/feat%231/sales.openmaus.json") return new Response(TEAM);
    if (url === "https://api.github.com/repos/acme/pacote/git/trees/main?recursive=1") {
      const entries = tree.map((e) => ({ type: "blob", mode: "100644", size: 10, sha: "0", ...e }));
      return Response.json({ sha: "1", tree: entries, truncated: options.truncated ?? false });
    }
    if (url.startsWith(raw)) {
      const path = url.slice(raw.length).split("/").map(decodeURIComponent).join("/");
      if (!tree.some((e) => e.path === path)) return new Response("not found", { status: 404 });
      return new Response(path === "tenant/agents.yaml" ? AGENTS : `# ${path}`);
    }
    if (url.includes("/huge/")) return new Response("x".repeat(4 * 1024 * 1024 + 1));
    return new Response("not found", { status: 404 });
  };
  return { http: http as typeof fetch, fetched };
}

async function owner(options: Parameters<typeof createTestServer>[0]) {
  t = await createTestServer(options);
  const b = browser(t);
  await signUp(b, "owner@example.com");
  const { orgId } = await seedOrg(b);
  const read = (url: string) => b(`/api/app/organizations/${orgId}/agent-imports/github`, { json: { url } });
  return { b, orgId, read };
}

type Files = { files: { path: string; text: string }[]; skipped?: string[] };

describe("reading a GitHub link for an import", () => {
  test("one file (a blob link) comes back as text; nothing is saved", async () => {
    const gh = fakeGithub();
    const { read } = await owner({ http: gh.http, resolveHost: async () => ["140.82.112.3"] });
    const res = await read("https://github.com/acme/time/blob/main/sales.openmaus.json");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ files: [{ path: "sales.openmaus.json", text: TEAM }] });
    expect(gh.fetched).toEqual(["https://raw.githubusercontent.com/acme/time/main/sales.openmaus.json"]);
  });

  test("a branch whose name has # or % is read from that branch, its name still encoded", async () => {
    const gh = fakeGithub();
    const { read } = await owner({ http: gh.http, resolveHost: async () => ["140.82.112.3"] });
    const res = await read("https://github.com/acme/time/blob/feat%231/sales.openmaus.json");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ files: [{ path: "sales.openmaus.json", text: TEAM }] });
    expect(gh.fetched).toEqual(["https://raw.githubusercontent.com/acme/time/feat%231/sales.openmaus.json"]);
  });

  test("a folder: one tree request, then only the allowlisted files, relative to the folder, memory newest first", async () => {
    const gh = fakeGithub();
    const { read } = await owner({ http: gh.http, resolveHost: async () => ["140.82.112.3"] });
    const res = await read("https://github.com/acme/pacote/tree/main/tenant");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Files;
    expect(body.files.map((f) => f.path)).toEqual([
      "CLAW.md",
      "agents.yaml",
      "model.yaml",
      "agents/README.md",
      "agents/expense-review.yaml",
      "agents/scout/AGENTS.md",
      "skills/triage/SKILL.md",
      "skills/triage/references/labels.md",
      "cron/jobs.json",
      "memory/2026-10-20.md",
      "memory/2026-10-19.md",
    ]);
    expect(body.files[1]?.text).toBe(AGENTS);
    expect(body.skipped).toBeUndefined();
    const never = [".env", "auth-profiles", "catalog", "deep", "link.md", "logo.png", "run.sh", "/other/"];
    expect(gh.fetched.filter((u) => never.some((n) => u.includes(n)))).toEqual([]);
    expect(gh.fetched.filter((u) => u.startsWith("https://api.github.com/"))).toHaveLength(1);
  });

  test("caps: 4 MB a file, 8 MB and 200 files in all; what doesn't fit is listed, not read", async () => {
    const mb = 1024 * 1024;
    const days = Array.from({ length: 205 }, (_, i) => ({ path: `memory/day-${String(i).padStart(3, "0")}.md` }));
    const tree = [
      { path: "a.md", size: 3.5 * mb },
      { path: "b.md", size: 3.5 * mb },
      { path: "big.json", size: 5 * mb },
      { path: "c.md", size: 3.5 * mb },
      ...days,
    ];
    const gh = fakeGithub(tree);
    const { read } = await owner({ http: gh.http, resolveHost: async () => ["140.82.112.3"] });
    const body = (await (await read("https://github.com/acme/pacote/tree/main")).json()) as Files;
    expect(body.files).toHaveLength(200);
    expect(body.files.slice(0, 3).map((f) => f.path)).toEqual(["a.md", "b.md", "memory/day-204.md"]);
    expect(body.skipped).toEqual([
      "big.json",
      "c.md",
      ...days
        .slice(0, 7)
        .map((d) => d.path)
        .reverse(),
    ]);
    expect(gh.fetched.some((u) => u.endsWith("/big.json") || u.endsWith("/c.md") || u.endsWith("day-006.md"))).toBe(
      false,
    );

    const truncated = fakeGithub(PACKAGE, { truncated: true });
    await t?.close();
    const again = await owner({ http: truncated.http, resolveHost: async () => ["140.82.112.3"] });
    expect((await again.read("https://github.com/acme/pacote/tree/main/tenant")).status).toBe(400);
  });

  test("only GitHub over HTTPS, public addresses, within 4 MB; signed in", async () => {
    const gh = fakeGithub();
    const { read } = await owner({ http: gh.http, resolveHost: async () => ["140.82.112.3"] });
    for (const url of [
      "https://example.com/team.json",
      "http://github.com/acme/time/blob/main/sales.openmaus.json",
      "https://api.github.com/repos/acme/time/contents",
      "https://github.com.evil.example/acme/time",
      "file:///etc/passwd",
      "not a url",
    ]) {
      expect((await read(url)).status).toBe(400);
    }
    // A file type that isn't a team file or an agent definition, or where keys are kept.
    expect((await read("https://github.com/acme/time/blob/main/run.sh")).status).toBe(400);
    expect((await read("https://github.com/acme/time/blob/main/.env.json")).status).toBe(400);
    expect((await read("https://raw.githubusercontent.com/acme/huge/main/team.json")).status).toBe(400);
    expect(gh.fetched.every((u) => /^https:\/\/(raw\.githubusercontent\.com|api\.github\.com)\//.test(u))).toBe(true);

    await t?.close();
    const privateDns = await owner({ http: gh.http, resolveHost: async () => ["10.0.0.7"] });
    expect((await privateDns.read("https://github.com/acme/time/blob/main/sales.openmaus.json")).status).toBe(400);

    const anon = browser(t as TestServer);
    const res = await anon(`/api/app/organizations/${privateDns.orgId}/agent-imports/github`, {
      json: { url: "https://github.com/acme/time/blob/main/sales.openmaus.json" },
    });
    expect(res.status).toBe(401);
  });

  test("a private repository is read through the workspace's GitHub, by who edits any agent; its token never answered", async () => {
    const token = "ghp_fake_connection_token";
    const archive = zip([
      ["acme-brain-abc/COMPANY.md", "# Acme"],
      ["acme-brain-abc/agents/scout/AGENTS.md", "# Scout"],
      ["acme-brain-abc/memory/2026-10-20.md", "# day"],
      ["acme-brain-abc/.env", "KEY=1"],
      ["acme-brain-abc/src/run.sh", "echo"],
    ]);
    const sent: { url: string; auth: string | null }[] = [];
    let pageLimited = false;
    // github.com hides acme/brain; the API's zipball answers only the connection's token.
    const http = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const auth = new Headers(init?.headers).get("authorization");
      sent.push({ url, auth });
      if (url === "https://github.com/acme/open") return new Response("<html>");
      if (url === "https://github.com/acme/brain" && pageLimited) return new Response("slow down", { status: 403 });
      if (url.startsWith("https://api.github.com/repos/acme/brain/zipball") && auth === `Bearer ${token}`) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://codeload.github.com/acme/brain/z?t=1" },
        });
      }
      if (url === "https://codeload.github.com/acme/brain/z?t=1") return new Response(archive);
      return new Response("404: Not Found", { status: 404 });
    }) as typeof fetch;
    const { b, orgId, read } = await owner({ http, resolveHost: async () => ["140.82.112.3"] });

    const hidden = await read("https://github.com/acme/brain");
    expect(hidden.status).toBe(400);
    expect(await hidden.json()).toMatchObject({
      error: { code: "github.repo_missing", params: { repo: "acme/brain", connection: "none", app: false } },
    });
    // A public repository that lacks the file stays the plain refusal: no token is asked for.
    const absent = await read("https://github.com/acme/open/blob/main/team.json");
    expect(absent.status).toBe(400);
    expect(((await absent.json()) as { error: { code: string } }).error.code).not.toBe("github.repo_missing");

    const connected = await b(`/api/app/organizations/${orgId}/connectors`, {
      json: { connector: "github", apiKey: token },
    });
    expect(connected.status).toBe(201);
    const folder = await read("https://github.com/acme/brain");
    expect(folder.status).toBe(200);
    const body = await folder.text();
    expect((JSON.parse(body) as Files).files).toEqual([
      { path: "COMPANY.md", text: "# Acme" },
      { path: "agents/scout/AGENTS.md", text: "# Scout" },
      { path: "memory/2026-10-20.md", text: "# day" },
    ]);
    expect(body).not.toContain("ghp_");
    const file = await read("https://github.com/acme/brain/blob/main/agents/scout/AGENTS.md");
    expect(await file.json()).toEqual({ files: [{ path: "AGENTS.md", text: "# Scout" }] });
    expect((await read("https://github.com/acme/brain/blob/main/agents/none.md")).status).toBe(400);
    // GitHub limiting the page check without credentials still leaves the read to the token.
    pageLimited = true;
    expect((await read("https://github.com/acme/brain")).status).toBe(200);
    // The token goes to api.github.com alone.
    expect(sent.filter((s) => s.auth && !s.url.startsWith("https://api.github.com/"))).toEqual([]);
  });
});

/** What another app's files became in the browser: an agent, a skill, a room, a routine, a note. */
const BUNDLE = {
  format: "agenteschat.bundle",
  version: 1,
  source: { app: "openmausbot", ref: "pkg-sales", name: "Vendas", files: ["sales.openmaus.json"] },
  agents: [
    {
      key: "scout",
      name: "Scout",
      handle: "scout",
      role: "Prospecção",
      instructions: "Ache leads.",
      model: null,
      appearance: { color: "rose" },
      skills: ["weekly"],
    },
  ],
  skills: [{ key: "weekly", markdown: "---\nname: relatorio-semanal\ndescription: Relatório semanal.\n---\nCorpo." }],
  channels: [{ key: "room", name: "vendas", topic: "Pipeline", agents: [{ key: "scout", autoReply: true }] }],
  routines: [
    {
      key: "daily",
      name: "Resumo",
      agent: "scout",
      prompt: "Resuma o pipeline.",
      channel: "room",
      trigger: { rule: { freq: "weekly", byWeekday: ["MO"], times: ["09:00"], timezone: null } },
    },
  ],
  notes: [{ key: "cycle", agent: "scout", kind: "fact", content: "O ciclo de venda leva 30 dias." }],
  todo: [{ kind: "connection", label: "CRM", agents: ["scout"] }],
  leftOut: [{ kind: "picture", label: "Scout" }],
};

/** BUNDLE's agent alone, as another package (`ref`) may bring it. */
const ONLY_SCOUT = (agent: Partial<(typeof BUNDLE.agents)[number]> = {}, ref = BUNDLE.source.ref) => ({
  ...BUNDLE,
  source: { ...BUNDLE.source, ref },
  agents: [{ ...BUNDLE.agents[0], skills: [], ...agent }],
  skills: [],
  channels: [],
  routines: [],
  notes: [],
  todo: [],
  leftOut: [],
});

type Plan = {
  items: {
    kind: string;
    key: string;
    action: string;
    reason?: string;
    targetId?: string;
    access?: { mode: string };
    wider?: true;
  }[];
};

describe("imports and the export", () => {
  test("plan, apply, apply again; what came, by source; admins only; the bundle is checked", async () => {
    const { b, orgId } = await owner({});
    const imports = `/api/app/organizations/${orgId}/imports`;
    const sources = async () => ((await (await b(imports)).json()) as { sources: unknown[] }).sources;
    const dry = await b(imports, { json: { bundle: BUNDLE, dryRun: true } });
    expect(dry.status).toBe(200);
    expect(((await dry.json()) as Plan).items.map((i) => `${i.kind}:${i.action}`)).toEqual([
      "skill:create",
      "agent:create",
      "channel:create",
      "routine:create",
      "note:create",
    ]);
    const agents = async () =>
      (
        (await (await b(`/api/app/organizations/${orgId}/agents`)).json()) as { agents: { handle: string }[] }
      ).agents.map((a) => a.handle);
    expect(await agents()).toEqual(["lodi", "dev"]);
    // Planned only: nothing came yet.
    expect(await sources()).toEqual([]);

    const applied = (await (await b(imports, { json: { bundle: BUNDLE, dryRun: false } })).json()) as Plan;
    expect(applied.items.every((i) => i.action === "create" && i.targetId)).toBe(true);
    expect(await agents()).toEqual(["lodi", "dev", "scout"]);
    const routines = (await (await b(`/api/app/organizations/${orgId}/routines`)).json()) as {
      routines: { name: string; active: boolean; nextRunAt: string | null }[];
    };
    // Imported routines arrive active, with their next run already set.
    expect(routines.routines.map((r) => [r.name, r.active])).toEqual([["Resumo", true]]);
    expect(Date.parse(routines.routines[0]?.nextRunAt ?? "")).toBeGreaterThan(Date.now());
    const again = (await (await b(imports, { json: { bundle: BUNDLE, dryRun: false } })).json()) as Plan;
    expect(again.items.map((i) => i.action)).toEqual(Array(5).fill("unchanged"));
    // What came, once, by the package it came from.
    expect(await sources()).toEqual([
      { app: "openmausbot", ref: "pkg-sales", counts: { agent: 1, skill: 1, channel: 1, routine: 1, note: 1 } },
    ]);

    expect((await b(imports, { json: { bundle: { ...BUNDLE, format: "other" }, dryRun: true } })).status).toBe(400);
    expect((await b(imports, { json: { bundle: { ...BUNDLE, version: 2 }, dryRun: true } })).status).toBe(400);
    // How much an agent asks is one of two levels; a to-do on the computer is a kind the route takes.
    const asking = (approvals: string) => ({
      ...BUNDLE,
      source: { ...BUNDLE.source, ref: "pkg-asks" },
      agents: BUNDLE.agents.map((a) => ({ ...a, approvals })),
      todo: [{ kind: "computer", label: "/work/room", agents: [BUNDLE.agents[0]?.key] }],
    });
    expect((await b(imports, { json: { bundle: asking("sometimes"), dryRun: true } })).status).toBe(400);
    const asks = (await (await b(imports, { json: { bundle: asking("never"), dryRun: true } })).json()) as Plan;
    expect(asks.items.find((i) => i.kind === "agent")).toMatchObject({ action: "create", approvals: "never" });

    // Who could use an agent: said in the plan only when asked, and an answer we can't read never refuses the import.
    const shared = async (access: unknown, keepAccess?: boolean) => {
      const source = { ...BUNDLE.source, ref: "pkg-shared" };
      const bundle = { ...BUNDLE, source, agents: BUNDLE.agents.map((a) => ({ ...a, access })) };
      const plan = (await (await b(imports, { json: { bundle, dryRun: true, keepAccess } })).json()) as Plan;
      return plan.items.find((i) => i.kind === "agent");
    };
    expect(await shared("everyone", true)).toMatchObject({ access: { mode: "everyone", people: [], missing: [] } });
    expect(await shared(["bia@example.com"], true)).toMatchObject({
      access: { mode: "owner", people: [], missing: ["bia@example.com"] },
    });
    for (const unread of [{ mode: "everyone" }, "all", [1], null])
      expect(await shared(unread, true)).toMatchObject({ access: { mode: "owner" } });
    expect(await shared("everyone")).not.toHaveProperty("access");

    // A member where an admin took Criar agentes off Todos: refused, the import and the export.
    const member = await joinByInvitation(t as TestServer, b, orgId, "member@example.com");
    await b(`/api/app/organizations/${orgId}/permissions/create_agents`, {
      method: "PUT",
      json: { everyone: 0, roles: [] },
    });
    expect((await member(imports, { json: { bundle: BUNDLE, dryRun: true } })).status).toBe(403);
    expect((await member(imports)).status).toBe(403);
    expect((await member(`/api/app/organizations/${orgId}/export`)).status).toBe(403);

    const anon = browser(t as TestServer);
    expect((await anon(imports, { json: { bundle: BUNDLE, dryRun: true } })).status).toBe(401);
    expect((await anon(imports)).status).toBe(401);
    expect((await anon(`/api/app/organizations/${orgId}/export`)).status).toBe(401);
  });

  test("two agents of one name, imported again in another order: each keeps its instructions and who uses it", async () => {
    const { b, orgId } = await owner({});
    const writer = (department: string, access: string) => ({
      key: "writer",
      name: "Writer",
      handle: "writer",
      role: "Writes",
      department,
      access,
      instructions: `Work of ${department}.`,
    });
    const team = [writer("Sales", "everyone"), writer("Care", "private"), writer("Legal", "private")];
    const bring = async (agents: object[]) => {
      const reply = { format: "agenteschat.bundle", version: 1, source: { app: "grok-bot", name: "Team" }, agents };
      const bundle = parseImport([{ name: "pasted", text: JSON.stringify(reply) }]);
      const json = { bundle, dryRun: false, keepAccess: true };
      const plan = (await (await b(`/api/app/organizations/${orgId}/imports`, { json })).json()) as Plan;
      return plan.items.map((i) => i.action);
    };
    const made = async () =>
      (
        await (t as TestServer).db
          .select({ does: schema.agents.instructions, mode: schema.agents.audienceMode })
          .from(schema.agents)
          .where(and(eq(schema.agents.orgId, orgId), eq(schema.agents.name, "Writer")))
      )
        .map((a) => [a.does, a.mode])
        .sort();
    expect(await bring(team)).toEqual(["create", "create", "create"]);
    const before = [
      ["Work of Care.", "owner"],
      ["Work of Legal.", "owner"],
      ["Work of Sales.", "everyone"],
    ];
    expect(await made()).toEqual(before);
    expect(await bring(team.toReversed())).toEqual(["unchanged", "unchanged", "unchanged"]);
    expect(await made()).toEqual(before);
  });

  test("a file's words never reach more people than it says: such an update waits for the person's word", async () => {
    const { b, orgId } = await owner({});
    const db = (t as TestServer).db;
    await joinByInvitation(t as TestServer, b, orgId, "bob@example.com");
    const agent = (department: string, access: unknown, does = department, name = "Writer") => ({
      key: "writer",
      name,
      handle: "writer",
      role: "Writes",
      department,
      access,
      instructions: `Work of ${does}.`,
    });
    /** Another app's file, read and sent as the web app does: a list accepts agents by what they are told to do. */
    const send = async (app: string, agents: ReturnType<typeof agent>[], accept?: string[], dryRun = false) => {
      const about = agents.length === 1 ? agents[0] : undefined;
      const reply = {
        format: "agenteschat.bundle",
        version: 1,
        source: { app, name: "Team" },
        agents,
        ...(about && {
          routines: [
            {
              name: `Daily ${about.instructions}`,
              agent: "writer",
              prompt: about.instructions,
              trigger: { cron: "0 9 * * *" },
            },
          ],
          notes: [{ agent: "writer", kind: "fact", content: `Said to ${about.instructions}` }],
        }),
      };
      const bundle = parseImport([{ name: "pasted", text: JSON.stringify(reply) }]);
      const does = new Map(bundle.agents.map((a) => [a.key, a.instructions]));
      const acceptWider =
        accept && bundle.agents.flatMap((a) => (accept.includes(a.instructions) ? `agent:${a.key}` : []));
      const json = { bundle, dryRun, keepAccess: true, acceptWider };
      const res = await b(`/api/app/organizations/${orgId}/imports`, { json });
      expect(res.status).toBe(200);
      const { items } = (await res.json()) as Plan;
      return {
        agents: items
          .filter((i) => i.kind === "agent")
          .map((i) => [does.get(i.key), i.action, i.reason, i.wider ?? false, i.access?.mode]),
        rest: items.filter((i) => i.kind !== "agent").map((i) => [i.kind, i.action, i.reason]),
      };
    };
    const here = async (name = "Writer") =>
      (
        await db
          .select({ does: schema.agents.instructions, mode: schema.agents.audienceMode })
          .from(schema.agents)
          .where(and(eq(schema.agents.orgId, orgId), eq(schema.agents.name, name)))
      )
        .map((a) => [a.does, a.mode])
        .sort();
    const [sales, care, legal] = ["Work of Sales.", "Work of Care.", "Work of Legal."];

    // Words that shut a person out, as text or in a list, never let that person in.
    const shutOut = [
      "everyone except bob@example.com",
      ["everyone except bob@example.com"],
      "Ana <ana@example.com>, bob@example.com",
    ];
    for (const [i, access] of shutOut.entries()) await send("manus", [agent("", access, "", `Closed ${i}`)]);
    for (const i of shutOut.keys()) expect(await here(`Closed ${i}`)).toEqual([["Work of .", "owner"]]);

    // The private one moves to the department of the one everybody uses, which is gone.
    await send("grok-bot", [agent("Sales", "everyone"), agent("Care", "private"), agent("Legal", "private")]);
    const moved = [agent("Sales", "private", "Care"), agent("Legal", "private")];
    const still = [["Work of Legal.", "unchanged", undefined, false, undefined]];
    expect((await send("grok-bot", moved, undefined, true)).agents).toEqual([
      [care, "update", undefined, true, "everyone"],
      ...still,
    ]);
    const before = [
      [care, "owner"],
      [legal, "owner"],
      [sales, "everyone"],
    ];
    expect((await send("grok-bot", moved)).agents).toEqual([[care, "skip", "wider_here", true, "everyone"], ...still]);
    expect(await here()).toEqual(before);
    // Two trade departments: the open one's words may go into the private one, never the other way.
    const traded = [agent("Sales", "private", "Care"), agent("Care", "everyone", "Sales"), agent("Legal", "private")];
    expect((await send("grok-bot", traded)).agents).toEqual([
      [care, "skip", "wider_here", true, "everyone"],
      [sales, "update", undefined, false, "owner"],
      ...still,
    ]);
    expect(await here()).toEqual([
      [legal, "owner"],
      [sales, "everyone"],
      [sales, "owner"],
    ]);

    // Two files with one agent of the name in each: the second's routine and memory stay out with it.
    await send("claude", [agent("Sales", "everyone", "Sales", "Editor")]);
    const second = [agent("Care", ["ana@example.com"], "Care", "Editor")];
    const refused = await send("claude", second);
    expect(refused).toEqual({
      agents: [[care, "skip", "wider_here", true, "everyone"]],
      rest: [
        ["routine", "skip", "agent_not_picked"],
        ["note", "skip", "agent_not_picked"],
      ],
    });
    expect(await here("Editor")).toEqual([[sales, "everyone"]]);
    // Accepted, it comes whole.
    expect(await send("claude", second, [care])).toEqual({
      agents: [[care, "update", undefined, true, "everyone"]],
      rest: [
        ["routine", "create", undefined],
        ["note", "create", undefined],
      ],
    });
    expect(await here("Editor")).toEqual([[care, "everyone"]]);

    // Private when it came, opened by hand since, the plan read before that: the server looks again.
    await send("manus", [agent("", "private", "Care", "Scout")]);
    const changed = [agent("", "private", "Legal", "Scout")];
    expect((await send("manus", changed, undefined, true)).agents).toEqual([
      [legal, "update", undefined, false, "owner"],
    ]);
    await db.update(schema.agents).set({ audienceMode: "everyone" }).where(eq(schema.agents.name, "Scout"));
    expect((await send("manus", changed)).agents).toEqual([[legal, "skip", "wider_here", true, "everyone"]]);
    expect(await here("Scout")).toEqual([[care, "everyone"]]);
    expect((await send("manus", changed, [legal])).agents).toEqual([[legal, "update", undefined, true, "everyone"]]);
    // An answer nobody can read is no silence, neither from another app nor straight to the server.
    for (const access of ["Private", "only me", "everyone except bob@example.com", [], ["Ana <ana@example.com>"]])
      expect((await send("manus", [agent("", access, "Care", "Scout")])).agents).toEqual([
        [care, "skip", "wider_here", true, "everyone"],
      ]);
    const raw = parseImport([
      {
        name: "pasted",
        text: JSON.stringify({
          format: "agenteschat.bundle",
          version: 1,
          source: { app: "manus" },
          agents: [agent("", null, "Care", "Scout")],
        }),
      },
    ]);
    const json = { bundle: { ...raw, agents: raw.agents.map((a) => ({ ...a, access: "only me" })) }, dryRun: false };
    const answer = (await (await b(`/api/app/organizations/${orgId}/imports`, { json })).json()) as Plan;
    expect(answer.items.map((i) => [i.action, i.reason])).toEqual([["skip", "wider_here"]]);
    // A file that says nothing of who could use it updates it, as one that says everyone does.
    for (const [does, access] of [
      ["Sales", null],
      ["Care", "everyone"],
    ] as const)
      expect((await send("manus", [agent("", access, does, "Scout")])).agents).toEqual([
        [`Work of ${does}.`, "update", undefined, false, "everyone"],
      ]);
  });

  test("the export downloads as a file and imports into another workspace", async () => {
    // Two people with a workspace each (self-host and Cloud).
    const { b, orgId } = await owner({ env: { ALLOW_SIGNUP: "true" } });
    await b(`/api/app/organizations/${orgId}/imports`, {
      json: { bundle: BUNDLE, dryRun: false },
    });
    const res = await b(`/api/app/organizations/${orgId}/export`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="agentes-chat-\d{4}-\d{2}-\d{2}\.json"/,
    );
    const exported = (await res.json()) as typeof BUNDLE & { agents: { key: string; handle: string }[] };
    expect(exported.source).toMatchObject({ app: "agenteschat", ref: orgId, name: "Acme" });
    expect(exported.agents.map((a) => a.handle)).toEqual(["lodi", "dev", "scout"]);
    expect(JSON.stringify(exported).includes("sk-ant-api-secret-9876")).toBe(false);

    const other = browser(t as TestServer);
    await signUp(other, "cloud@example.com");
    const created = (await (await other("/api/app/organizations", { json: { name: "Acme Cloud" } })).json()) as {
      organization: { id: string };
    };
    const into = `/api/app/organizations/${created.organization.id}/imports`;
    const plan = (await (await other(into, { json: { bundle: exported, dryRun: false } })).json()) as Plan;
    // The right hand lands on the one this workspace has.
    expect(plan.items.filter((i) => i.action !== "create").map((i) => [i.kind, i.action, i.reason])).toEqual([
      ["agent", "unchanged", undefined],
      ["channel", "update", "exists"],
    ]);
    // The channel it found here was joined, not brought: it isn't counted as what came.
    expect(await (await other(into)).json()).toEqual({
      sources: [{ app: "agenteschat", ref: orgId, counts: { agent: 2, skill: 1, channel: 1, routine: 1, note: 1 } }],
    });
    const copy = (await (
      await other(`/api/app/organizations/${created.organization.id}/export`)
    ).json()) as typeof exported;
    const names = (x: typeof exported) => ({
      agents: x.agents.map((a) => a.handle),
      skills: x.skills.length,
      channels: x.channels.map((c) => c.name),
      routines: x.routines.map((r) => r.name),
      notes: x.notes.map((n) => n.content),
    });
    expect(names(copy)).toEqual(names(exported));
  });
});

describe("the export as a zip", () => {
  test("asked about first, then streamed; for who may export, whose refusals never use up the workspace's 6 an hour", async () => {
    const { b, orgId } = await owner({});
    const base = `/api/app/organizations/${orgId}`;
    const form = new FormData();
    form.append("file", new File(["hello"], "notes.txt", { type: "text/plain" }));
    expect((await b(`${base}/artifacts/files`, { method: "POST", body: form })).status).toBe(201);
    expect((await b(`${base}/wiki/pages`, { json: { title: "Guide", body: "Hi" } })).status).toBe(201);

    const member = await joinByInvitation(t as TestServer, b, orgId, "member@example.com");
    for (let i = 0; i < 7; i++) expect((await member(`${base}/export/zip?check=1`)).status).toBe(403);
    expect((await member(`${base}/export/zip`)).status).toBe(403);
    expect((await browser(t as TestServer)(`${base}/export/zip`)).status).toBe(401);

    const check = await b(`${base}/export/zip?check=1`);
    expect(check.status).toBe(200);
    const { name } = (await check.json()) as { name: string };
    expect(name).toMatch(/^agentes-chat-\d{4}-\d{2}-\d{2}\.zip$/);
    const res = await b(`${base}/export/zip`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toContain(`filename="${name}"`);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const paths = listZip(new Uint8Array(await res.arrayBuffer())).map((e) => e.path);
    expect(paths).toEqual(["agentes-chat.json", "wiki/Guide.md", "drive/notes.txt"]);

    for (let i = 1; i < 6; i++) expect((await b(`${base}/export/zip?check=1`)).status).toBe(200);
    const refused = await b(`${base}/export/zip?check=1`);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: { code: "rate_limited" } });
    // What an earlier check let through still downloads.
    expect((await b(`${base}/export/zip`)).status).toBe(200);
  });
});

describe("an imported agent's own files into the Drive", () => {
  /** A multipart POST with the browser's session cookie and our Origin. */
  const send = (b: Browser, path: string, fields: Record<string, string | File>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return (t as TestServer).app.request(path, {
      method: "POST",
      headers: { cookie: b.cookie(), origin: ORIGIN },
      body: form,
    });
  };
  type Copied = { status: string; artifactId: string; title: string; folder: string };

  test("its folder, made by the agent; a name already there stays as it was; never keys; the Drive's limits; admins only", async () => {
    const { b, orgId } = await owner({});
    const base = `/api/app/organizations/${orgId}`;
    const applied = (await (await b(`${base}/imports`, { json: { bundle: BUNDLE, dryRun: false } })).json()) as Plan;
    const scout = applied.items.find((i) => i.kind === "agent")?.targetId as string;
    const copy = (path: string, text: string, name = path.split("/").pop() as string, as = b) =>
      send(as, `${base}/imports/files`, {
        file: new File([text], name, { type: "text/markdown" }),
        agentId: scout,
        path,
        note: "Trazido do OpenBot.run",
      });

    const created = await copy("notes/plan.md", "# Plan");
    expect(created.status).toBe(201);
    const first = (await created.json()) as Copied;
    expect(first).toMatchObject({ status: "created", title: "Scout/notes/plan.md", folder: "Scout" });
    const file = (await (await b(`${base}/artifacts/${first.artifactId}`)).json()) as {
      kind: string;
      channelId: string | null;
      createdBy: { type: string; id: string };
      content: { name: string; text?: string };
    };
    // The whole workspace sees it; the agent made it (its page lists it); the first version says where it came from.
    expect(file).toMatchObject({ kind: "file", channelId: null, createdBy: { type: "agent", id: scout } });
    expect(file.content).toMatchObject({ name: "plan.md", text: "# Plan" });
    const versions = (await (await b(`${base}/artifacts/${first.artifactId}/versions`)).json()) as {
      versions: { note: string | null }[];
    };
    expect(versions.versions.map((v) => v.note)).toEqual(["Trazido do OpenBot.run"]);
    const onItsPage = (await (await b(`${base}/artifacts?authorType=agent&authorId=${scout}&changed=1`)).json()) as {
      artifacts: { id: string }[];
    };
    expect(onItsPage.artifacts.map((a) => a.id)).toEqual([first.artifactId]);
    // Who imported is who the audit names.
    const [audit] = await (t as TestServer).db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "artifact.created"), eq(schema.auditLog.targetId, first.artifactId)));
    expect(audit?.actorType).toBe("person");

    // The same name again: it stays as it was.
    const again = await copy("notes/plan.md", "# Plan, edited elsewhere");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ ...first, status: "exists" });
    const kept = (await (await b(`${base}/artifacts/${first.artifactId}`)).json()) as {
      version: number;
      content: { text?: string };
    };
    expect(kept).toMatchObject({ version: 1, content: { text: "# Plan" } });

    // Never a key file (by its name, or a text with a password in it), never outside the folder.
    for (const [path, text, code] of [
      [".env", "NORTHWIND_TOKEN=fixture-never-stored", "import.secret_file"],
      ["config/credentials.json", "{}", "import.secret_file"],
      ["keys/deploy.pem", "x", "import.secret_file"],
      [".netrc", "machine example.com login scout password fixture", "import.secret_file"],
      ["notes/servers.md", "Deploy box\npassword: fixture-never-stored", "import.secret_file"],
      ["../escape.md", "x", "import.file_path"],
    ] as const) {
      const refused = await copy(path, text);
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(code);
    }
    // As an archive's file comes (no type): keys by what they hold, whatever the type, JSON's quotes too; key and
    // login files by their names, a note named like one too.
    const key = `sk-proj-${"x".repeat(24)}`;
    const pem = ["-----BEGIN PRIVATE KEY-----", "fixture", "-----END PRIVATE KEY-----"].join("\n");
    const bytes = (body: string | Uint8Array, path: string) =>
      send(b, `${base}/imports/files`, {
        file: new File([body], path.split("/").pop() as string),
        agentId: scout,
        path,
      });
    const binary = new Uint8Array([0xff, 0xfe, 0, 1, ...new TextEncoder().encode(pem), 0xff]);
    for (const [path, body] of [
      ["accounts.json", '{"gmail":{"password":"hunter22-fixture"}}'],
      ["config.json", `{"apiKey":"${"f".repeat(20)}"}`],
      ["prod.env", `OPENAI_API_KEY=${key}`],
      ["deploy.sh", `#!/bin/sh\nexport OPENAI_API_KEY=${key}\n`],
      ["run.sh", "DB_PASSWORD=fixture-never-stored ./run"],
      ["kubeconfig", "users:\n- name: ci\n  user:\n    token: fixture-never-stored\n"],
      ["AuthKey_ABC123.p8", pem],
      ["certs/server.crt", pem],
      ["blob.bin", binary],
      ["passwords.md", "- gmail: fixture"],
      ["notes/credentials.md", "the logins"],
    ] as const) {
      const refused = await bytes(body, path);
      expect([path, refused.status]).toEqual([path, 400]);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("import.secret_file");
    }
    // A script or a binary with none goes like any file.
    expect((await bytes("#!/bin/sh\necho hi\n", "hello.sh")).status).toBe(201);
    expect((await bytes('token = get_token()\npassword = input("Senha: ")\n', "fetch.py")).status).toBe(201);
    expect((await bytes(new Uint8Array([0xff, 0xfe, 0, 1]), "data.bin")).status).toBe(201);

    // The Drive's limits: the workspace's storage.
    await setOrgLimits((t as TestServer).db, orgId, {
      members: null,
      membersMax: null,
      payerUserId: null,
      storageBytes: 10,
      uploadBytesPerDay: null,
      platformUsdPerMonth: null,
    });
    const full = await copy("notes/long.md", "more than ten bytes");
    expect(full.status).toBe(409);
    expect(((await full.json()) as { error: { code: string } }).error.code).toBe("storage.full");
    await setOrgLimits((t as TestServer).db, orgId, {
      members: null,
      membersMax: null,
      payerUserId: null,
      storageBytes: null,
      uploadBytesPerDay: null,
      platformUsdPerMonth: null,
    });
    // And 256 MB a file.
    const big = await send(b, `${base}/imports/files`, {
      file: new File([new Uint8Array(ARTIFACT_LIMITS.fileBytes + 1)], "video.mp4"),
      agentId: scout,
      path: "video.mp4",
    });
    expect([400, 413]).toContain(big.status);
    expect(((await big.json()) as { error: { code: string } }).error.code).toBe("artifact.file_too_large");

    const titles = (await (await b(`${base}/artifacts?q=Scout%2F`)).json()) as { artifacts: { title: string }[] };
    expect(titles.artifacts.map((a) => a.title).sort()).toEqual([
      "Scout/data.bin",
      "Scout/fetch.py",
      "Scout/hello.sh",
      "Scout/notes/plan.md",
    ]);

    // Only who imports (here Todos may not); and only into an agent of this workspace.
    const member = await joinByInvitation(t as TestServer, b, orgId, "member@example.com");
    await b(`${base}/permissions/create_agents`, { method: "PUT", json: { everyone: 0, roles: [] } });
    expect((await copy("notes/other.md", "x", "other.md", member)).status).toBe(403);
    expect((await send(browser(t as TestServer), `${base}/imports/files`, { path: "a.md" })).status).toBe(401);
    const stranger = await send(b, `${base}/imports/files`, {
      file: new File(["x"], "a.md"),
      agentId: crypto.randomUUID(),
      path: "a.md",
    });
    expect(stranger.status).toBe(404);
  });

  test("who may create agents but not manage them copies only into the agents their own import brought", async () => {
    const { b, orgId } = await owner({});
    const base = `/api/app/organizations/${orgId}`;
    const role = await b(`${base}/roles`, { json: { name: "Builders", permissions: ["create_agents"] } });
    expect(role.status).toBe(201);
    const { id: roleId } = (await role.json()) as { id: string };
    const builder = await joinByInvitation(t as TestServer, b, orgId, "builder@example.com");
    const builderId = ((await (await builder("/api/app/me")).json()) as { user: { id: string } }).user.id;
    expect((await b(`${base}/members/${builderId}/roles`, { method: "PUT", json: { roleIds: [roleId] } })).status).toBe(
      200,
    );
    const agentOf = async (as: Browser) =>
      (
        (await (await as(`${base}/imports`, { json: { bundle: ONLY_SCOUT(), dryRun: false } })).json()) as Plan
      ).items.find((i) => i.kind === "agent")?.targetId as string;
    const admins = await agentOf(b);
    const copy = (agentId: string, path: string) =>
      send(builder, `${base}/imports/files`, { file: new File(["# Notes"], "notes.md"), agentId, path });

    // The admin's agent: as if it weren't there, so nothing is credited to it.
    expect((await copy(admins, "notes.md")).status).toBe(404);
    // Their own import's agent: like any importer.
    const mine = await agentOf(builder);
    expect(mine).not.toBe(admins);
    expect((await copy(mine, "notes.md")).status).toBe(201);
  });

  test("importing again keeps what the agent has at a path: the name trimmed as the Drive keeps it, after a rename, never another agent's file", async () => {
    const { b, orgId } = await owner({});
    const base = `/api/app/organizations/${orgId}`;
    const applied = (await (await b(`${base}/imports`, { json: { bundle: BUNDLE, dryRun: false } })).json()) as Plan;
    const scout = applied.items.find((i) => i.kind === "agent")?.targetId as string;
    const copy = (path: string, agentId = scout) =>
      send(b, `${base}/imports/files`, { file: new File(["x"], "plan.md"), agentId, path });
    const first = (await (await copy("plan.md ")).json()) as Copied;
    expect(first).toMatchObject({ status: "created", title: "Scout/plan.md" });
    expect(((await (await copy("plan.md ")).json()) as Copied).status).toBe("exists");

    // Renamed: its files stay where they are, never copied again.
    await (t as TestServer).db.update(schema.agents).set({ name: "Scout Pro" }).where(eq(schema.agents.id, scout));
    expect(await (await copy("plan.md")).json()).toEqual({ ...first, status: "exists", folder: "Scout Pro" });

    // Another agent with that name: its file at the same title is its own.
    const bundle = ONLY_SCOUT({ name: "Scout Pro", handle: "scout-pro" }, "pkg-other");
    const other = (await (await b(`${base}/imports`, { json: { bundle, dryRun: false } })).json()) as Plan;
    const theirs = (await (await copy("plan.md", other.items[0]?.targetId)).json()) as Copied;
    expect(theirs.status).toBe("created");
  });

  test("a file at the folder's top is its own, not a deeper one with the same name", async () => {
    const { b, orgId } = await owner({});
    const base = `/api/app/organizations/${orgId}`;
    const applied = (await (await b(`${base}/imports`, { json: { bundle: BUNDLE, dryRun: false } })).json()) as Plan;
    const scout = applied.items.find((i) => i.kind === "agent")?.targetId as string;
    const copy = (path: string) =>
      send(b, `${base}/imports/files`, { file: new File(["x"], "plan.md"), agentId: scout, path });
    expect((await copy("notes/plan.md")).status).toBe(201);
    const top = await copy("plan.md");
    expect(top.status).toBe(201);
    expect(((await top.json()) as Copied).title).toBe("Scout/plan.md");
  });
});
