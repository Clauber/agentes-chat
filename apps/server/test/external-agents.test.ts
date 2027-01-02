import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/** External agents (ADR 0357): connecting one in the app, and the API its own program calls, over HTTP. */

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ reply: () => ({ chunks: ["A model answered."] }) });
});
afterEach(() => t.close());

type Made = { agent: { agentId: string; tokenHint: string | null }; token: string };
type Turn = { id: string; state: string; messages: { text: string }[] } | null;

const api = (path: string, token: string | null, json: unknown) =>
  t.app.request(`/api/external-agent/v1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(json),
  });

async function setup() {
  const b = browser(t);
  await signUp(b, "owner@example.com");
  const seeded = await seedOrg(b);
  const res = await b(`/api/app/organizations/${seeded.orgId}/external-agents`, {
    json: { name: "Harbor", handle: "harbor", audienceMode: "everyone" },
  });
  expect(res.status).toBe(201);
  const made = (await res.json()) as Made;
  const added = await b(`/api/app/organizations/${seeded.orgId}/channels/${seeded.channelId}/members`, {
    json: { agentId: made.agent.agentId },
  });
  expect(added.status).toBeLessThan(300);
  return { b, ...seeded, made };
}

const session = async (token: string) => {
  const res = await api("/session", token, { client: "test/1" });
  expect(res.status).toBe(200);
  return (await res.json()) as { epoch: number; lease_seconds: number; agent: { handle: string } };
};

describe("connecting one", () => {
  test("its token is shown once and never listed; a member can't see or make one", async () => {
    const { b, orgId, made } = await setup();
    expect(made.token).toMatch(/^agx_/);
    const url = `/api/app/organizations/${orgId}/external-agents`;
    const list = await (await b(url)).text();
    expect(list).toContain(made.agent.agentId);
    expect(list).not.toContain(made.token);
    const other = await joinByInvitation(t, b, orgId, "bia@example.com");
    expect((await other(url)).status).toBe(403);
    expect((await other(url, { json: { name: "Mine", handle: "mine" } })).status).toBe(403);
    expect((await other(`${url}/${made.agent.agentId}/token`, { method: "DELETE" })).status).toBe(403);
  });
});

describe("who holds only the connectors' key", () => {
  test("a private agent isn't listed to them, and they can't take or stop its token", async () => {
    const { b, orgId } = await setup();
    const org = `/api/app/organizations/${orgId}`;
    const url = `${org}/external-agents`;
    const mine = (await (await b(url, { json: { name: "Private", handle: "private-one" } })).json()) as Made;
    const rui = await joinByInvitation(t, b, orgId, "rui@example.com");
    const role = (await (
      await b(`${org}/roles`, { json: { name: "Connectors", permissions: ["manage_connectors"] } })
    ).json()) as { id: string };
    const me = (await (await rui("/api/app/me")).json()) as { user: { id: string } };
    const given = await b(`${org}/members/${me.user.id}/roles`, { method: "PUT", json: { roleIds: [role.id] } });
    expect(given.status).toBeLessThan(300);

    const list = await rui(url);
    expect(list.status).toBe(200);
    expect(await list.text()).not.toContain(mine.agent.agentId);
    const at = `${url}/${mine.agent.agentId}/token`;
    const taken = await rui(at, { json: {} });
    expect(taken.status).toBe(404);
    expect(await taken.text()).not.toContain("agx_");
    expect((await rui(at, { method: "DELETE" })).status).toBe(404);
    await session(mine.token);
    expect((await b(at, { json: {} })).status).toBe(200);
  });
});

describe("what its program calls", () => {
  test("no token, a person's session or another kind of token: 401", async () => {
    const { b, made } = await setup();
    expect((await api("/session", null, {})).status).toBe(401);
    const cookie = await t.app.request("/api/external-agent/v1/session", {
      method: "POST",
      headers: { cookie: b.cookie(), "content-type": "application/json" },
      body: "{}",
    });
    expect(cookie.status).toBe(401);
    expect((await api("/session", `agi_${made.token.slice(4)}`, {})).status).toBe(401);
  });

  test("a mention becomes its turn; the reply posts once, as the agent, and no model is asked", async () => {
    const { b, orgId, channelId, made } = await setup();
    const { epoch, agent } = await session(made.token);
    expect(agent.handle).toBe("harbor");
    const sent = await b(`/api/app/organizations/${orgId}/channels/${channelId}/messages`, {
      json: { body: "@harbor are you there?" },
    });
    expect(sent.status).toBe(201);
    await t.drain();
    const { turn } = (await (await api("/turns/claim", made.token, { epoch })).json()) as { turn: Turn };
    expect(turn).toMatchObject({ state: "work", messages: [{ text: "@harbor are you there?" }] });
    const at = `/turns/${turn?.id}`;
    expect(await (await api(`${at}/heartbeat`, made.token, { epoch })).json()).toEqual({ open: true });
    const first = (await (await api(`${at}/reply`, made.token, { epoch, text: "I am." })).json()) as object;
    const again = (await (await api(`${at}/reply`, made.token, { epoch, text: "I am." })).json()) as object;
    expect(first).toMatchObject({ duplicate: false });
    expect(again).toEqual({ ...first, duplicate: true });
    expect((await api(`${at}/ack`, made.token, { epoch })).status).toBe(200);
    const page = await (await b(`/api/app/organizations/${orgId}/channels/${channelId}/messages`)).text();
    expect(page.split('"I am."').length - 1).toBe(1);
    expect(page).not.toContain("A model answered.");
  });

  test("a replaced session and a revoked token are refused, and a bad body is a 400", async () => {
    const { b, orgId, made } = await setup();
    const old = await session(made.token);
    const now = await session(made.token);
    const refused = await api("/turns/claim", made.token, { epoch: old.epoch });
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("external_agent.session_replaced");
    expect((await api("/turns/claim", made.token, { epoch: now.epoch })).status).toBe(200);
    expect((await api("/turns/claim", made.token, {})).status).toBe(400);
    const missing = `/turns/${crypto.randomUUID()}/reply`;
    expect((await api(missing, made.token, { epoch: now.epoch, text: "x" })).status).toBe(404);
    await b(`/api/app/organizations/${orgId}/external-agents/${made.agent.agentId}/token`, { method: "DELETE" });
    expect((await api("/turns/claim", made.token, { epoch: now.epoch })).status).toBe(401);
  });
});
