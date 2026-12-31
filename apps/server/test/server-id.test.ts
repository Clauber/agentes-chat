import { afterEach, expect, test } from "bun:test";
import { configFacts, testConfig } from "@agenteschat/config";
import { schema } from "@agenteschat/db";
import {
  buildProblemReport,
  buildTelemetryReport,
  CALL_SWEEP_JOB,
  enqueue,
  forgetVoiceConfig,
} from "@agenteschat/engine";
import { serverCallsOf } from "../src/server-calls";
import { telemetryFacts } from "../src/telemetry";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

/** A self-hosted server's id at agentes.chat, its owner's alone, and calls that come on by themselves after a yes. */

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
  forgetVoiceConfig();
});

/** agentes.chat's voice service: says no until `grant()`, and keeps what reached it. */
function fakeService() {
  const asked: { path: string; headers: Headers }[] = [];
  let calls: "on" | "off" = "off";
  let away = false;
  let protocol = { oldest: 1, newest: 1 };
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (away) throw new Error("unreachable");
    asked.push({ path: new URL(String(input)).pathname, headers: new Headers(init?.headers) });
    return Response.json({
      calls,
      orgs: "all",
      ownAiOrgs: "all",
      agentCallOrgs: "all",
      guests: true,
      recording: "off",
      kind: "sfu",
      ...(calls === "on" && { protocol }),
      ...(protocol.oldest > 1 && { calls: "off", protocol }),
    });
  }) as typeof globalThis.fetch;
  return {
    asked,
    fetch,
    grant: () => {
      calls = "on";
    },
    takeBack: () => {
      calls = "off";
    },
    takesFrom: (oldest: number) => {
      protocol = { oldest, newest: oldest };
    },
    goAway: () => {
      away = true;
    },
  };
}

type View = { id: string; waiting: boolean; outdated: boolean };

async function start(env: Record<string, string> = {}) {
  forgetVoiceConfig();
  const service = fakeService();
  const server = await createTestServer({ env: { ALLOW_SIGNUP: "true", ...env }, callsFetch: service.fetch });
  t = server;
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  const available = async () =>
    (await (await owner(`/api/app/organizations/${org.orgId}/calls/available`)).json()) as Record<string, boolean>;
  const minute = async () => {
    await enqueue(server.db, { orgId: null, kind: CALL_SWEEP_JOB, payload: {} });
    await server.drain();
  };
  return { server, owner, service, available, minute, ...org };
}

test("only the installation's owner has the id: signed out 401, anyone else 404", async () => {
  const { server, owner } = await start();
  const other = browser(server);
  await signUp(other, "other@example.com");
  for (const [path, json] of [
    ["/api/app/server-id", undefined],
    ["/api/app/server-id/copied", {}],
    ["/api/app/server-id/check", {}],
  ] as const) {
    expect((await browser(server)(path, { json })).status).toBe(401);
    expect((await other(path, { json })).status).toBe(404);
    expect((await owner(path, { json })).status).toBe(200);
  }
});

test("no id copied: the id is shown and stays, no calls show, and nothing leaves the server", async () => {
  const { server, owner, service, available, minute, orgId, channelId } = await start();
  const seen = (await (await owner("/api/app/server-id")).json()) as View;
  expect(seen).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), waiting: false, outdated: false });
  expect(await (await owner("/api/app/server-id/check", { json: {} })).json()).toEqual(seen);
  expect(await available()).toMatchObject({ available: false, agentCalls: false });
  for (const path of ["voices", "voices/v1/preview"]) {
    const asked = await owner(`/api/app/organizations/${orgId}/${path}`);
    expect([asked.status, await asked.json()]).toMatchObject([409, { error: { code: "call.unavailable" } }]);
  }
  // A call left by a voice service the server had before: the sweep ends it.
  const long = new Date(Date.now() - 24 * 60 * 60_000);
  await server.db.insert(schema.calls).values({ orgId, channelId, startedAt: long, lastActivityAt: long });
  await minute();
  expect((await server.db.select().from(schema.calls)).map((c) => c.state)).toEqual(["ended"]);
  expect(await (await owner("/api/app/server-id")).json()).toEqual(seen);
  expect(service.asked).toEqual([]);
});

test("copied, then a yes: calls show at once, with no restart; taken back, they go and the server still asks", async () => {
  const { owner, service, available, minute } = await start();
  const { id } = (await (await owner("/api/app/server-id")).json()) as View;
  expect((await available()).available).toBe(false);
  const copied = await owner("/api/app/server-id/copied", { json: {} });
  expect(await copied.json()).toEqual({ id, waiting: true, outdated: false });
  expect(service.asked.map((a) => a.path)).toEqual(["/v1/config"]);
  expect(service.asked[0]?.headers.get("authorization")).toStartWith(`Bearer ${id}.`);

  // The minute's turn learns of it, a server started again since.
  service.grant();
  const again = serverCallsOf(testConfig(), {
    db: (t as TestServer).db,
    keyWrappers: () => [(t as TestServer).adapters.keyWrapper],
    log: { warn: () => {} } as never,
    fetch: service.fetch,
  });
  await again?.calls.askWhenDue();
  expect(service.asked).toHaveLength(2);
  expect(await available()).toMatchObject({ available: true, agentCalls: true });
  expect(await (await owner("/api/app/server-id")).json()).toEqual({ id, waiting: false, outdated: false });

  const before = service.asked.length;
  await minute();
  await owner("/api/app/server-id/copied", { json: {} });
  expect(service.asked).toHaveLength(before);

  service.takeBack();
  forgetVoiceConfig();
  expect((await available()).available).toBe(false);
  service.grant();
  forgetVoiceConfig();
  expect((await available()).available).toBe(true);
});

test("too old for calls: About says so with no call button, and once updated the calls are there with no other copy", async () => {
  const { owner, service, available, orgId, channelId } = await start();
  const view = async () => (await (await owner("/api/app/server-id")).json()) as View;
  const { id } = await view();
  service.takesFrom(2);
  const old = { id, waiting: false, outdated: true };
  expect(await (await owner("/api/app/server-id/copied", { json: {} })).json()).toEqual(old);
  expect(await (await owner("/api/app/server-id/check", { json: {} })).json()).toEqual(old);
  expect((await available()).available).toBe(false);
  const refused = await owner(`/api/app/organizations/${orgId}/channels/${channelId}/call`, {
    json: { clientId: "c1" },
  });
  expect(refused.status).toBe(409);

  service.takesFrom(1);
  service.grant();
  forgetVoiceConfig();
  expect(await view()).toEqual({ id, waiting: false, outdated: false });
  expect((await available()).available).toBe(true);

  // The service moves on: the page says it without a copy.
  service.takesFrom(2);
  forgetVoiceConfig();
  expect(await view()).toEqual(old);
  expect((await available()).available).toBe(false);
});

test("taken back in mid-call: whoever drops comes back in, and no other call starts", async () => {
  const { owner, service, orgId, channelId } = await start();
  service.grant();
  await owner("/api/app/server-id/copied", { json: {} });
  const base = `/api/app/organizations/${orgId}`;
  const join = () => owner(`${base}/channels/${channelId}/call`, { json: { clientId: "c1" } });
  const { call } = (await (await join()).json()) as { call: { id: string } };
  service.takeBack();
  forgetVoiceConfig();
  expect((await owner(`${base}/calls/${call.id}/token`, { json: {} })).status).toBe(200);
  expect((await join()).status).toBe(200);
  await owner(`${base}/calls/${call.id}/leave`, { json: {} });
  expect((await join()).status).toBe(409);
});

test("an event becomes a call, or moves, while the switch was never read: the one connection isn't waited on", async () => {
  const { server, owner, service, orgId, channelId } = await start();
  const at = `/api/app/organizations/${orgId}/calendar/events`;
  const [begin, end] = [1, 2].map((hours) => new Date(Date.now() + hours * 60 * 60_000).toISOString());
  const event = { title: "Standup", start: begin, end, channelId, participants: [] };
  const { id } = (await (await owner(at, { json: event })).json()) as { id: string };
  const edit = async () => {
    forgetVoiceConfig();
    const status = (await owner(`${at}/${id}`, { method: "PATCH", json: { call: true } })).status;
    await server.db.select().from(schema.instanceTelemetry);
    return status;
  };
  expect(await edit()).toBe(409);
  service.grant();
  await owner("/api/app/server-id/copied", { json: {} });
  service.goAway();
  expect(await edit()).toBe(409);
}, 10_000);

test("an event is renamed or put at another hour without asking the voice service", async () => {
  const { owner, service, orgId, channelId } = await start();
  service.grant();
  await owner("/api/app/server-id/copied", { json: {} });
  const at = `/api/app/organizations/${orgId}/calendar/events`;
  const [begin, end] = [1, 2].map((hours) => new Date(Date.now() + hours * 60 * 60_000).toISOString());
  const event = { title: "Standup", start: begin, end, channelId, participants: [] };
  const { id } = (await (await owner(at, { json: event })).json()) as { id: string };
  forgetVoiceConfig();
  const asked = service.asked.length;
  for (const json of [{ title: "Daily" }, { start: begin, end }])
    expect((await owner(`${at}/${id}`, { method: "PATCH", json })).status).toBe(200);
  expect(service.asked).toHaveLength(asked);
  expect((await owner(`${at}/${id}`, { method: "PATCH", json: { call: true } })).status).toBe(200);
  expect(service.asked.length).toBeGreaterThan(asked);
});

test("the minute's job asks when a question is due", async () => {
  const { server, service, minute } = await start();
  const other = serverCallsOf(testConfig(), {
    db: server.db,
    keyWrappers: () => [server.adapters.keyWrapper],
    log: { warn: () => {} } as never,
    fetch: service.fetch,
  });
  await other?.calls.copied();
  expect(service.asked).toHaveLength(1);
  // This process has asked nothing yet.
  await minute();
  expect(service.asked).toHaveLength(2);
  await minute();
  expect(service.asked).toHaveLength(2);
});

test("neither the id nor its secret is in a usage or a problem report", async () => {
  const { server, owner, orgId } = await start();
  const { id } = (await (await owner("/api/app/server-id/copied", { json: {} })).json()) as View;
  const me = (await (await owner("/api/auth/get-session")).json()) as { user: { id: string } };
  const usage = await buildTelemetryReport(server.db, telemetryFacts(server.config));
  const shown = await (await owner("/api/app/telemetry")).text();
  const { report } = await buildProblemReport(
    server.db,
    { orgId, userId: me.user.id, place: "settings", client: { locale: "en" } },
    {
      server: { version: "1", install: "native", os: "linux", arch: "x64" },
      config: configFacts(server.config),
      publicUrl: server.config.PUBLIC_URL,
      serverLines: () => [],
    },
  );
  const said = JSON.stringify([usage, shown, report]);
  expect(said).toContain("lastDay");
  expect(said).not.toContain(id);
  expect(said).not.toContain("kekId");
  expect(said).not.toMatch(/serverSecret|callsGranted|callsAskedAt/);
});

test("off with the address empty, with a voice service of the server's own, and on agentes.chat itself", async () => {
  const at = (env: Record<string, string>) =>
    serverCallsOf(testConfig(env), { db: {} as never, keyWrappers: () => [], log: {} as never });
  const own = {
    VOICE_SERVICE_URL: "http://voice.example.com",
    VOICE_SERVICE_TOKEN: "v".repeat(32),
    VOICE_BRIDGE_TOKEN: "w".repeat(32),
  };
  expect(at({})).not.toBeNull();
  expect(at({ CALLS_SERVICE_URL: "" })).toBeNull();
  expect(at(own)).toBeNull();
  expect(at({ PUBLIC_URL: "https://app.agentes.chat" })).toBeNull();

  const { owner, available } = await start({ CALLS_SERVICE_URL: "" });
  expect((await owner("/api/app/server-id")).status).toBe(404);
  expect((await owner("/api/app/server-id/copied", { json: {} })).status).toBe(404);
  expect(await available()).toMatchObject({ available: false });
});

test("an AI key in the server's .env is its workspaces' own in a call, but never on agentes.chat itself", async () => {
  const answers = async (PUBLIC_URL: string) => {
    t = await createTestServer({
      env: { PUBLIC_URL },
      platformCredentials: { resolve: async () => ({ apiKey: "platform-key" }) },
    });
    const agent = { orgId: crypto.randomUUID(), model: "claude-sonnet-5-5", credentialId: null };
    const has = [false, true].map((ownKeyOnly) => t?.engine.gateway.hasModelCredential(agent, ownKeyOnly));
    const said = await Promise.all(has);
    await t.close();
    t = undefined;
    return said;
  };
  expect(await answers("https://chat.example.com")).toEqual([true, true]);
  expect(await answers("https://app.agentes.chat")).toEqual([true, false]);
});
