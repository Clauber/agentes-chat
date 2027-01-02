import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runtimeNames } from "../../../scripts/external-agent/runtime-names";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/**
 * The contract of `docs/external-agents.md`, kept by an adapter made up for this test: it knows the document and nothing
 * else, and has no runtime behind it.
 */

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ reply: () => ({ chunks: ["A model answered."] }) });
});
afterEach(() => t.close());

interface Turn {
  id: string;
  state: "work" | "settle";
  attempt: number;
  conversation: { id: string; kind: string; thread_id: string | null };
  messages: { sender: { id: string }; text: string }[];
}
type Answers = Map<string, { text: string; posted: boolean }>;

/** `disk` outlives it, as an adapter's folder does; a new one over the same disk is a restart. */
class Adapter {
  #epoch = 0;
  constructor(
    readonly token: string,
    readonly disk: Answers = new Map(),
  ) {}
  async call(path: string, body: object = {}) {
    const res = await t.app.request(`/api/external-agent/v1${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` },
      body: JSON.stringify(path === "/session" ? body : { epoch: this.#epoch, ...body }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }
  async start(extra = {}) {
    const { body } = await this.call("/session", { client: "made-up/1", ...extra });
    this.#epoch = body.epoch as number;
    return body;
  }
  claim = async () => (await this.call("/turns/claim")).body.turn as Turn | null;
  keep(turn: Turn) {
    const last = turn.messages.at(-1);
    if (!this.disk.has(turn.id)) this.disk.set(turn.id, { text: `You said: ${last?.text}`, posted: false });
  }
  reply = (turn: Turn) => this.call(`/turns/${turn.id}/reply`, { text: this.disk.get(turn.id)?.text });
  ack = (turn: Turn) => this.call(`/turns/${turn.id}/ack`);
}

async function setup() {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId } = await seedOrg(owner);
  const org = `/api/app/organizations/${orgId}`;
  const res = await owner(`${org}/external-agents`, {
    json: { name: "Ada", handle: "ada", audienceMode: "everyone" },
  });
  const made = (await res.json()) as { agent: { agentId: string }; token: string };
  await owner(`${org}/channels/${channelId}/members`, { json: { agentId: made.agent.agentId } });
  const say = async (body: string, who = owner, threadId?: string) => {
    const sent = await who(`${org}/channels/${channelId}/messages`, { json: { body, threadId } });
    await t.drain();
    return (await sent.json()) as { id: string };
  };
  const replies = async () => {
    const page = (await (await owner(`${org}/channels/${channelId}/messages`)).json()) as {
      messages: { body: string; author: { type: string; id: string } }[];
    };
    return page.messages.filter((m) => m.author.id === made.agent.agentId).map((m) => m.body);
  };
  return { owner, org, orgId, channelId, made, say, replies };
}

test("who it is stays over a new token and a new session, and the old ones are refused", async () => {
  const { owner, org, made } = await setup();
  const first = new Adapter(made.token);
  const { contract, agent } = await first.start();
  expect(contract).toBe(1);
  const second = new Adapter(made.token);
  expect((await second.start()).agent).toEqual(agent);
  expect(await first.call("/turns/claim")).toMatchObject({
    status: 409,
    body: { error: { code: "external_agent.session_replaced" } },
  });
  const turned = await owner(`${org}/external-agents/${made.agent.agentId}/token`, { json: {} });
  const { token } = (await turned.json()) as { token: string };
  expect((await new Adapter(token).start()).agent).toEqual(agent);
  expect((await second.call("/turns/claim")).status).toBe(401);
});

test("the workspace cannot duplicate an external agent", async () => {
  const { owner, org, made } = await setup();
  const res = await owner(`${org}/agents/${made.agent.agentId}/duplicate`, { json: { name: "Copy" } });
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: { code: "external_agent.cannot_duplicate" } });
});

test("an adapter can send future fields on session and turn requests", async () => {
  const { made } = await setup();
  const adapter = new Adapter(made.token);
  expect(await adapter.start({ future: true })).toMatchObject({ contract: 1 });
  expect(await adapter.call("/turns/claim", { future: true })).toEqual({ status: 200, body: { turn: null } });
});

test("invalid fields and oversized bodies have distinct errors", async () => {
  const { made } = await setup();
  const adapter = new Adapter(made.token);
  await adapter.start();
  expect(await adapter.call("/turns/claim", { wait_seconds: 26 })).toMatchObject({
    status: 400,
    body: { error: { code: "invalid_request" } },
  });
  expect(await adapter.call("/session", { client: "x".repeat(512 * 1024) })).toMatchObject({
    status: 413,
    body: { error: { code: "too_large" } },
  });
});

test("a heartbeat reports closure after failure and another failure changes nothing", async () => {
  const { made, say, replies } = await setup();
  const adapter = new Adapter(made.token);
  await adapter.start();
  for (const reason of ["failed", "not_allowed"]) {
    await say(`@ada ${reason}`);
    const turn = (await adapter.claim()) as Turn;
    const path = `/turns/${turn.id}`;
    expect(await adapter.call(`${path}/heartbeat`)).toEqual({ status: 200, body: { open: true } });
    const fail = () => adapter.call(`${path}/fail`, { reason, detail: "No answer" });
    expect(await fail()).toEqual({ status: 200, body: { ok: true } });
    expect(await adapter.call(`${path}/heartbeat`)).toEqual({ status: 200, body: { open: false } });
    expect(await fail()).toEqual({ status: 200, body: { ok: true } });
    expect(await adapter.call(`${path}/reply`, { text: "Late" })).toMatchObject({
      status: 409,
      body: { error: { code: "external_agent.turn_closed" } },
    });
  }
  expect(await replies()).toEqual([]);
});

test("a pause holds the reply until the workspace resumes", async () => {
  const { owner, org, made, say, replies } = await setup();
  const adapter = new Adapter(made.token);
  await adapter.start();
  await say("@ada wait");
  const turn = (await adapter.claim()) as Turn;
  adapter.keep(turn);
  expect((await owner(`${org}/agents-pause`, { json: {} })).status).toBe(200);
  expect(await adapter.reply(turn)).toMatchObject({
    status: 409,
    body: { error: { code: "external_agent.paused" } },
  });
  expect(await replies()).toEqual([]);
  expect((await owner(`${org}/agents-pause`, { method: "DELETE", json: {} })).status).toBe(200);
  expect((await adapter.reply(turn)).status).toBe(200);
  expect(await replies()).toEqual(["You said: @ada wait"]);
});

test("a question comes with who asked and where, and cut at any point it gets one reply", async () => {
  const { owner, channelId, made, say, replies } = await setup();
  const me = ((await (await owner("/api/app/me")).json()) as { user: { id: string } }).user.id;
  const disk: Answers = new Map();
  const restart = async () => {
    const adapter = new Adapter(made.token, disk);
    await adapter.start();
    return adapter;
  };

  await say("@ada one");
  let adapter = await restart();
  let turn = (await adapter.claim()) as Turn;
  expect(turn).toMatchObject({
    state: "work",
    attempt: 1,
    conversation: { id: channelId, kind: "channel", thread_id: null },
    messages: [{ sender: { id: me }, text: "@ada one", created_at: expect.any(String) }],
    reply_message_id: null,
  });

  // Cut before it thought, then with the answer kept, then with the reply posted and not heard of.
  adapter = await restart();
  const again = (await adapter.claim()) as Turn;
  expect(again).toMatchObject({ id: turn.id, state: "work", attempt: 2 });
  adapter.keep(again);
  adapter = await restart();
  expect(await adapter.reply(again)).toMatchObject({
    status: 409,
    body: { error: { code: "external_agent.turn_not_claimed" } },
  });
  turn = (await adapter.claim()) as Turn;
  adapter.keep(turn);
  expect((await adapter.reply(turn)).body).toMatchObject({ duplicate: false });
  expect((await adapter.reply(turn)).body).toMatchObject({ duplicate: true });
  adapter = await restart();
  const settled = (await adapter.claim()) as Turn;
  expect(settled).toMatchObject({ id: turn.id, state: "settle", messages: [] });
  expect((await adapter.ack(settled)).status).toBe(200);
  adapter = await restart();
  expect(await adapter.claim()).toBeNull();
  expect(await replies()).toEqual(["You said: @ada one"]);
});

test("a question in a thread names its thread, and the reply goes there", async () => {
  const { owner, org, channelId, made, say } = await setup();
  const root = await say("Notes for today");
  const adapter = new Adapter(made.token);
  await adapter.start();
  expect(await adapter.claim()).toBeNull();
  await say("@ada two", owner, root.id);
  const turn = (await adapter.claim()) as Turn;
  expect(turn.conversation).toMatchObject({ id: channelId, kind: "channel", thread_id: root.id });
  expect(turn.messages.map((m) => m.text)).toEqual(["@ada two"]);
  adapter.keep(turn);
  await adapter.reply(turn);
  const thread = await (await owner(`${org}/channels/${channelId}/messages?threadId=${root.id}`)).text();
  expect(thread).toContain("You said: @ada two");
});

test("a turn can be kept, given up, held back by a pause, and stopped; what comes meanwhile is the next one", async () => {
  const { owner, org, made, say, replies } = await setup();
  const refused = (code: string) => ({ status: 409, body: { error: { code: `external_agent.${code}` } } });
  const adapter = new Adapter(made.token);
  await adapter.start();
  await say("@ada one");
  await say("@ada two");
  await say("@ada three");
  const one = (await adapter.claim()) as Turn;
  expect(one.messages.map((m) => m.text)).toEqual(["@ada one"]);
  expect(await adapter.claim()).toBeNull();
  expect(await adapter.call(`/turns/${one.id}/heartbeat`)).toEqual({ status: 200, body: { open: true } });
  expect(await adapter.ack(one)).toMatchObject(refused("turn_not_claimed"));
  for (const _ of [1, 2])
    expect((await adapter.call(`/turns/${one.id}/fail`, { reason: "failed", detail: "no model" })).status).toBe(200);
  adapter.keep(one);
  expect(await adapter.reply(one)).toMatchObject(refused("turn_closed"));
  await t.drain();

  // Another adapter, which didn't claim it yet.
  const rest = (await adapter.claim()) as Turn;
  expect(rest.messages.map((m) => m.text)).toEqual(["@ada two", "@ada three"]);
  const next = new Adapter(made.token, adapter.disk);
  await next.start();
  next.keep(rest);
  expect(await next.reply(rest)).toMatchObject(refused("turn_not_claimed"));
  await next.claim();
  const pause = (method: string) => owner(`${org}/agents-pause`, { method, json: {} });
  expect((await pause("POST")).status).toBeLessThan(300);
  expect(await next.reply(rest)).toMatchObject(refused("paused"));
  expect((await pause("DELETE")).status).toBeLessThan(300);
  for (const text of ["  ", "x".repeat(100_001)])
    expect((await next.call(`/turns/${rest.id}/reply`, { text })).status).toBe(400);
  expect((await next.call(`/turns/${rest.id}/reply`, { text: "x".repeat(600_000) })).status).toBe(413);
  expect((await next.reply(rest)).status).toBe(200);

  await say("@ada four");
  expect(await next.claim()).toBeNull();
  expect((await next.ack(rest)).status).toBe(200);
  const four = (await next.claim()) as Turn;
  expect((await owner(`${org}/runs/${four.id}/cancel`, { json: {} })).status).toBeLessThan(300);
  await say("@ada five");
  // Before any heartbeat: the next turn of the conversation says that the one before is over.
  expect(((await next.claim()) as Turn).messages.map((m) => m.text)).toEqual(["@ada five"]);
  expect((await next.call(`/turns/${four.id}/heartbeat`)).body).toEqual({ open: false });
  expect((await replies()).filter((body) => body.startsWith("You said"))).toEqual(["You said: @ada three"]);
});

test("access stays agentes.chat's: asked again as the reply comes, and nobody's for an adapter to widen", async () => {
  const { owner, org, orgId, made, say, replies } = await setup();
  const adapter = new Adapter(made.token);
  await adapter.start();
  const bia = await joinByInvitation(t, owner, orgId, "bia@example.com");
  const narrow = (mode: string) =>
    owner(`${org}/agents/${made.agent.agentId}`, { method: "PATCH", json: { audience: { mode, userIds: [] } } });

  await say("@ada let me in", bia);
  const turn = (await adapter.claim()) as Turn;
  expect((await narrow("owner")).status).toBeLessThan(300);
  adapter.keep(turn);
  expect((await adapter.reply(turn)).status).toBe(409);
  await say("@ada and now?", bia);
  expect(await adapter.claim()).toBeNull();
  expect(await replies()).toEqual([]);
  // Nor is there anything to reply to that nobody asked.
  expect((await adapter.call(`/turns/${crypto.randomUUID()}/reply`, { text: "Hello" })).status).toBe(404);
});

test("nothing in the contract is one runtime's: not in the document, nor in what the server says of it", async () => {
  const doc = readFileSync(join(import.meta.dir, "../../../docs/external-agents.md"), "utf8");
  type Shape = { properties: Record<string, Shape>; items: Shape };
  type Response = { content: { "application/json": { schema: Shape } } };
  const spec = (await (await t.app.request("/api/openapi.json")).json()) as {
    paths: Record<string, { post: { requestBody: Response; responses: Record<number, Response> } }>;
    components: { schemas: { ExternalAgentTurn: Shape; ExternalAgent: unknown } };
  };
  const ours = Object.entries(spec.paths).filter(([path]) => /external-agent/.test(path));
  expect(ours.length).toBeGreaterThan(5);
  const said = JSON.stringify([ours, spec.components.schemas.ExternalAgentTurn, spec.components.schemas.ExternalAgent]);
  for (const text of [doc, said]) expect(text).not.toMatch(runtimeNames);
  for (const [path, route] of ours) {
    if (!path.includes("/external-agent/v1")) continue;
    const call = path.replace(/^.*\/v1/, "").replace("{turnId}", "{id}");
    const row = doc.split("\n").find((line) => line.startsWith(`| \`${call}\``));
    const request = route.post.requestBody.content["application/json"].schema;
    for (const key of Object.keys(request.properties)) expect(row).toContain(`\`${key}\``);
    expect(route.post.responses[413]).toBeDefined();
    const response = route.post.responses[200]?.content["application/json"].schema;
    expect(response).toBeDefined();
    for (const key of Object.keys(response?.properties ?? {})) expect(row).toContain(`\`${key}\``);
  }
  const turn = spec.components.schemas.ExternalAgentTurn;
  const message = turn.properties.messages?.items;
  for (const shape of [turn, turn.properties.conversation, message, message?.properties.sender]) {
    expect(shape).toBeDefined();
    for (const key of Object.keys(shape?.properties ?? {})) expect(doc).toContain(`\`${key}\``);
  }
  expect(message?.properties.created_at).toBeDefined();
});
