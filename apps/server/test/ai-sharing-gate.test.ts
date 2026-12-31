import { afterEach, expect, test } from "bun:test";
import { createFakeVoiceService } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { forgetVoiceConfig } from "@agenteschat/engine";
import { HELD, heldRoute, IN_CHANNEL } from "../src/routes/app/ai-sharing-gate";
import {
  type Browser,
  browser,
  createTestServer,
  joinByInvitation,
  listen,
  seedOrg,
  signUp,
  type TestServer,
} from "./harness";
import { livePeer } from "./live-files-peer";

/** What a phone sends to agents waits for the person's yes (ADR 0346). */

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
  forgetVoiceConfig();
});

type Init = NonNullable<Parameters<Browser>[1]>;
const OLD_PHONE = { "x-agentes-client": "mobile", "x-agentes-app-version": "0.1.40" };
const PHONE = { ...OLD_PHONE, "x-agentes-app-version": "0.1.41", "x-agentes-sharing": "1" };

async function start() {
  forgetVoiceConfig();
  const server = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, voice: createFakeVoiceService() });
  t = server;
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  const base = `/api/app/organizations/${org.orgId}`;
  const from =
    (b: Browser, headers: Record<string, string>) =>
    (path: string, init: Init = {}) =>
      b(`${base}${path}`, { ...init, origin: null, headers: { ...init.headers, ...headers } });
  return { server, owner, base, phone: from(owner, PHONE), old: from(owner, OLD_PHONE), from, ...org };
}

/** "sent", or the code it was refused with. */
const outcome = async (res: Response) =>
  res.ok ? "sent" : ((await res.json()) as { error: { code: string } }).error.code;
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;
const allow = (b: Browser, on: boolean) => b("/api/app/me/ai-sharing", { method: "PUT", json: { on } });
const choice = async (b: Browser) =>
  ((await (await b("/api/app/me")).json()) as { user: { aiSharing: boolean | null } }).user.aiSharing;
const dmOf = async (res: Response) => ((await res.json()) as { channelId: string }).channelId;
const say = (body: string) => ({ json: { body, clientId: crypto.randomUUID() } });

test("the choice is the account's: null until made, dated by its yes, and taken back", async () => {
  const { server, owner } = await start();
  expect(await choice(owner)).toBeNull();
  await allow(owner, true);
  expect(await choice(owner)).toBe(true);
  const saved = () => server.db.select({ at: schema.users.aiSharingAt }).from(schema.users);
  expect((await saved())[0]?.at).toBeInstanceOf(Date);
  await allow(owner, false);
  expect(await choice(owner)).toBe(false);
  expect((await saved())[0]?.at).toBeNull();
});

test("a phone sends nothing where an agent is without the yes; the web and phones from before go on", async () => {
  const { server, owner, base, phone, old, channelId, agentId } = await start();
  const room = `/channels/${channelId}/messages`;
  const written = () => server.db.$count(schema.messages, eq(schema.messages.authorType, "person"));

  expect(await outcome(await phone(room, say("hello")))).toBe("ai.sharing");
  const dm = await dmOf(await owner(`${base}/dms`, { json: { agentId } }));
  expect(await outcome(await phone(`/channels/${dm}/messages`, say("hello")))).toBe("ai.sharing");
  expect(await written()).toBe(0);

  const web = await owner(`${base}${room}`, say("from the web"));
  expect(web.status).toBe(201);
  expect(await outcome(await old(room, say("from an app without the question")))).toBe("sent");

  // Every other way to say something there: an edit, a recording, a forwarded message, a file.
  const mine = await idOf(web);
  const edit = { method: "PATCH", json: { body: "changed" } };
  const voice = () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(2000)], "a.m4a", { type: "audio/mp4" }));
    form.set("durationMs", "2000");
    form.set("clientId", crypto.randomUUID());
    return phone(`/channels/${channelId}/voice`, { method: "POST", body: form });
  };
  const upload = () => {
    const form = new FormData();
    form.set("file", new File(["a,b"], "plan.csv", { type: "text/csv" }));
    form.set("channelId", channelId);
    return phone("/artifacts/files", { method: "POST", body: form });
  };
  const inParts = { json: { name: "plan.csv", size: 3, contentType: "text/csv", channelId } };
  const forward = { json: { body: "", forward: mine, clientId: crypto.randomUUID() } };
  expect(await outcome(await phone(`/messages/${mine}`, edit))).toBe("ai.sharing");
  expect(await outcome(await voice())).toBe("ai.sharing");
  expect(await outcome(await upload())).toBe("ai.sharing");
  expect(await outcome(await phone("/uploads", inParts))).toBe("ai.sharing");
  expect(await outcome(await phone(room, forward))).toBe("ai.sharing");

  await allow(owner, true);
  expect(await outcome(await phone(room, say("hello")))).toBe("sent");
  expect(await outcome(await phone(`/messages/${mine}`, edit))).toBe("sent");
  expect(await outcome(await upload())).toBe("sent");
  expect(await outcome(await phone("/uploads", inParts))).toBe("sent");

  await allow(owner, false);
  expect(await outcome(await phone(room, say("again")))).toBe("ai.sharing");
});

test("people alone never ask, until one of them names an agent", async () => {
  const { server, owner, base, from, orgId } = await start();
  const ana = await joinByInvitation(server, owner, orgId, "ana@example.com");
  const { user } = (await (await ana("/api/app/me")).json()) as { user: { id: string } };
  const phone = from(owner, PHONE);
  const dm = await dmOf(await owner(`${base}/dms`, { json: { userId: user.id } }));
  const team = await idOf(await owner(`${base}/channels`, { json: { name: "team" } }));
  expect(await outcome(await phone(`/channels/${dm}/messages`, say("lunch?")))).toBe("sent");
  expect(await outcome(await phone(`/channels/${team}/messages`, say("lunch?")))).toBe("sent");
  const form = new FormData();
  form.set("file", new File(["a,b"], "menu.csv", { type: "text/csv" }));
  form.set("channelId", team);
  expect(await outcome(await phone("/artifacts/files", { method: "POST", body: form }))).toBe("sent");
  // The right hand hears its name in a channel it isn't a member of.
  const [lodi] = await server.db
    .select({ handle: schema.agents.handle })
    .from(schema.agents)
    .where(eq(schema.agents.builtin, "right_hand"));
  expect(await outcome(await phone(`/channels/${team}/messages`, say(`@${lodi?.handle} where?`)))).toBe("ai.sharing");
});

test("what goes to agents outside a conversation waits too: a task, a routine, an answer, a page", async () => {
  const { owner, base, phone, old, agentId } = await start();
  const issue = await idOf(await owner(`${base}/issues`, { json: { title: "Ship it" } }));
  const held: [string, Init][] = [
    ["/issues", { json: { title: "Write the plan" } }],
    [`/issues/${issue}`, { method: "PATCH", json: { description: "By Friday" } }],
    [`/issues/${issue}/ask-agent`, { json: { agentId } }],
    ["/routines/parse-schedule", { json: { phrase: "every day at 9" } }],
    ["/wiki/pages", { json: { title: "Prices", body: "10 a seat" } }],
    ["/uploads", { json: { name: "a.csv", size: 3, contentType: "text/csv" } }],
    [`/agents/${agentId}`, { method: "PATCH", json: { instructions: "Be brief" } }],
  ];
  for (const [path, init] of held) expect([path, await outcome(await phone(path, init))]).toEqual([path, "ai.sharing"]);
  // Moving a task or changing an agent's picture says nothing to anyone.
  expect(await outcome(await phone(`/issues/${issue}`, { method: "PATCH", json: { priority: "high" } }))).toBe("sent");
  expect(await outcome(await old("/issues", { json: { title: "From an older app" } }))).toBe("sent");
  await allow(owner, true);
  expect(await outcome(await phone("/issues", { json: { title: "Write the plan" } }))).toBe("sent");
});

test("a signature's own words and picture wait, and its background goes", async () => {
  const { phone, agentId } = await start();
  const save = (signature: object) => ({ method: "PATCH", json: { signature } });
  const picture = { json: { imageBase64: "AA==", contentType: "image/png", x: 0.5, y: 0.5, use: "picture" } };
  for (const [settings, pictures] of [
    [`/agents/${agentId}/email/settings`, `/agents/${agentId}/email/signature/pictures`],
    ["/email", "/email/signature/pictures"],
  ] as const) {
    const made = { kind: "made", background: "day", logo: true };
    expect(await outcome(await phone(settings, save({ kind: "text", text: "Orders" })))).toBe("ai.sharing");
    expect(await outcome(await phone(settings, save({ ...made, line: "Orders" })))).toBe("ai.sharing");
    expect(await outcome(await phone(pictures, picture))).toBe("ai.sharing");
    expect(await outcome(await phone(settings, save({ ...made, line: null })))).not.toBe("ai.sharing");
  }
});

test("a comment on a task with an agent waits, and one among people goes", async () => {
  const { owner, base, phone, agentId } = await start();
  const make = async (assignees: { type: string; id: string }[]) =>
    idOf(await owner(`${base}/issues`, { json: { title: "Ship it", assignees } }));
  const alone = await make([]);
  const shared = await make([{ type: "agent", id: agentId }]);
  const comment = { json: { text: "Looks good" } };
  expect(await outcome(await phone(`/issues/${alone}/comments`, comment))).toBe("sent");
  expect(await outcome(await phone(`/issues/${shared}/comments`, comment))).toBe("ai.sharing");
});

test("a call: nobody whose phone asked is in with an agent before their yes, whoever brings it", async () => {
  const { server, owner, base, from, phone, orgId, agentId } = await start();
  const ana = await joinByInvitation(server, owner, orgId, "ana@example.com");
  const room = await idOf(await owner(`${base}/channels`, { json: { name: "standup", voice: true } }));
  expect((await ana(`${base}/channels/${room}/join`, { json: {} })).status).toBeLessThan(300);
  const join = { json: { clientId: crypto.randomUUID() } };
  // People alone: the phone comes in with no question.
  const joined = await from(ana, PHONE)(`/channels/${room}/call`, join);
  expect(joined.status).toBe(200);
  const { call } = (await joined.json()) as { call: { id: string } };
  expect((await owner(`${base}/channels/${room}/call`, join)).status).toBe(200);
  // The owner, on the web, brings an agent: Ana would be heard by it.
  const bring = () => owner(`${base}/calls/${call.id}/agents`, { json: { agentId } });
  expect(await outcome(await bring())).toBe("call.sharing_held");
  await allow(ana, true);
  expect(await outcome(await bring())).toBe("sent");
  // Now an agent is in: a phone without the yes stays out.
  expect(await outcome(await phone(`/channels/${room}/call`, join))).toBe("ai.sharing");
  await allow(owner, true);
  expect(await outcome(await phone(`/channels/${room}/call`, join))).toBe("sent");
});

test("a live file opens on the phone to read, and to change once allowed", async () => {
  const { server, owner, base } = await start();
  const made = await owner(`${base}/live-files`, { json: { kind: "spreadsheet", title: "Budget" } });
  const fileId = await idOf(made);
  const listening = listen(server);
  try {
    const url = `ws://127.0.0.1:${listening.port}/api/live?orgId=${base.split("/").at(-1)}&fileId=${fileId}&text=1`;
    const mode = async (headers: Record<string, string>) => {
      const peer = livePeer(url, { cookie: owner.cookie(), ...headers }, { text: true });
      await peer.opened;
      const ready = await peer.ready();
      peer.close();
      return ready.mode;
    };
    expect(await mode(PHONE)).toBe("view");
    expect(await mode(OLD_PHONE)).toBe("edit");
    await allow(owner, true);
    expect(await mode(PHONE)).toBe("edit");
  } finally {
    await Promise.race([listening.stop(true), Bun.sleep(500)]);
  }
});

/**
 * Routes that take a person's words and aren't held, each with why. A new one goes in `HELD`, or here with a reason a
 * person would accept.
 */
const NOT_HELD: [RegExp, string][] = [
  [/^POST \/channels\/\{channelId\}\/(messages|voice)$/, "the engine asks, by who is there"],
  [/^PATCH \/messages\/\{messageId\}$/, "the engine asks, by who is there"],
  [/^POST \/issues\/\{issueId\}\/comments$/, "a message: the engine asks"],
  [/^POST \/artifacts\/files$/, "its own route asks, once the form is read under its cap"],
  [/^POST \/artifacts\/\{artifactId\}\/marks$/, "the picture of a comment, which is a message"],
  [
    /\/(credentials|connectors|connector-oauth-clients|databases|storage|plugins|captcha|webhooks|github-app|integration-apps|billing-link)\b/,
    "keys and settings: no model reads them",
  ],
  [
    / \/(mail|email)\/|\/mail\/|\/email\/settings|agent-prox|own-mcp|git-sync(\/preview)?$/,
    "keys and settings: no model reads them",
  ],
  [/\/email\/signature\/preview$/, "the server draws it: no model reads it"],
  [/ \/(vault|secret-requests)\//, "secrets: no model reads them"],
  [
    / \/(machines|devices|ai-accounts|maestri|browser-profiles)\b|\/coding$|\/browser|\/takeover$/,
    "a computer's setup or its browser's address",
  ],
  [
    / \/me\/(avatar|wallpaper-photo|approval-cover)$| \/logo$| \/(deletion|reset)$/,
    "the account's and the workspace's own look and proof",
  ],
  [/ \/(invitations|join-requests|roles)\b/, "people, and a note between them"],
  [/^POST \/skill-changes\/\{changeId\}\/refuse$/, "a note to the person who made the change"],
  [/^POST \/skill-changes\/\{changeId\}\/opinion$/, "an agent asked about a change already sent: ids alone"],
  [/^POST \/admin-asks$/, "a service's name or its address, for a person to connect"],
  [
    /\/(access|audience|permissions|sharing|scopes|repositories|merge-repositories|approval-rules|mail-loss|model|brain|members|participants|transfer|machine|folder-audience|draw)$/,
    "who or what it is for, picked from a list",
  ],
  [/ \/notification-prefs$/, "whose notifications to get, picked from a list"],
  [
    /^POST \/(dms|agent-imports\/github|wiki\/resolve|wiki\/bulk\/delete)$/,
    "opens, fetches or removes: nothing of theirs is sent",
  ],
  [/\/(create|use|choose|opinion|confirm|allow)$/, "picks what an agent proposed"],
  [/^POST \/calls\/\{callId\}\/media\/steps$/, "a call's connection: the engine asks as the person comes in"],
  [/ \/dashboards\/\{dashboardId\}\/widgets\/pin$/, "pins what an agent made"],
  [/ \/routines\/\{routineId\}\/hook\/secret$/, "a signing secret"],
  [
    /\/(rename|move|duplicate)$| \/(drive-folders|wiki\/folders)| \/threads| \/agent-groups| \/(code-sessions\/\{sessionId\}|code-sessions\/\{sessionId\}\/conversations\/\{rootId\}|artifacts\/\{artifactId\})$/,
    "the name or the place of what is already there",
  ],
];

type Schema = { [key: string]: unknown };

test("every route that takes a person's words is held, or says why not", async () => {
  const { server } = await start();
  const doc = (await (await server.app.request("/api/openapi.json")).json()) as {
    paths: Record<string, Record<string, { requestBody?: { content?: Record<string, { schema?: Schema }> } }>>;
    components: { schemas: Record<string, Schema> };
  };
  /** Free text: a string that isn't one of a list, an id, a date or an address, with room for a sentence. */
  const takesWords = (s: Schema | undefined, depth = 0): boolean => {
    if (!s || depth > 8) return false;
    if (typeof s.$ref === "string")
      return takesWords(doc.components.schemas[s.$ref.split("/").at(-1) ?? ""], depth + 1);
    const parts = [s.anyOf, s.oneOf, s.allOf].flatMap((p) => (Array.isArray(p) ? (p as Schema[]) : []));
    const inside = [...parts, ...Object.values((s.properties as Record<string, Schema>) ?? {}), s.items as Schema];
    if (inside.some((x) => takesWords(x, depth + 1))) return true;
    return (
      [s.type].flat().includes("string") &&
      !s.enum &&
      !s.pattern &&
      !["uuid", "date", "date-time", "uri", "email"].includes(String(s.format)) &&
      Number(s.maxLength ?? 1e6) >= 100
    );
  };
  const root = "/app/organizations/{orgId}";
  const routes = Object.entries(doc.paths)
    .filter(([path]) => path === root || path.startsWith(`${root}/`))
    .flatMap(([path, methods]) =>
      ["post", "put", "patch"].flatMap((method) => {
        const content = methods[method]?.requestBody?.content;
        const words = Object.entries(content ?? {}).some(([type, c]) => !type.includes("json") || takesWords(c.schema));
        return words ? [`${method.toUpperCase()} ${path.slice(root.length)}`] : [];
      }),
    );
  expect(routes.length).toBeGreaterThan(50);
  const loose = routes.filter((r) => !(r in HELD) && !IN_CHANNEL.has(r) && !NOT_HELD.some(([route]) => route.test(r)));
  expect(loose).toEqual([]);
  // And what is held exists: a renamed route would pass unasked.
  const known = new Set(
    Object.entries(doc.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path.slice(root.length)}`),
    ),
  );
  expect([...Object.keys(HELD), ...IN_CHANNEL].filter((r) => !known.has(r))).toEqual([]);
  expect(heldRoute("POST", "/api/app/organizations/x/issues")).toEqual({ route: "POST /issues", orgId: "x" });
});
