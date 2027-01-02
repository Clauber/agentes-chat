import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Browser,
  browser,
  createTestServer,
  joinByInvitation,
  seedOrg,
  signUp,
} from "../../apps/server/test/harness";
import { hermes, seedProfile } from "./hermes";
import { startModel } from "./model";

/**
 * Everything the check runs against, all of it made up and on this machine: the real server over a fresh PGlite
 * database, three people, the agent Harbor connected as an administrator would, and the real Hermes gateway of a
 * disposable profile, whose model is `model.ts`. Between the two sits this server's own `fetch`, where a check can
 * lose, hold back or repeat what goes over the wire.
 */
const API = "/api/external-agent/v1";

export interface Message {
  id: string;
  body: string;
  threadId: string | null;
  author: { type: string; id: string | null; name?: string };
}

/** Waits for `read` to give something, looking often; after `ms`, fails saying what it waited for. */
export async function until<T>(what: string, read: () => T | Promise<T>, ms = 45_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const got = await read();
    if (got) return got as NonNullable<T>;
    if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`);
    await Bun.sleep(150);
  }
}

export async function createWorld(o: {
  port: number;
  webDir?: string;
  hermesBin: string;
  log: string;
  terminal?: boolean;
}) {
  const origin = `http://localhost:${o.port}`;
  const home = mkdtempSync(join(tmpdir(), "external-agent-"));
  const canary = join(home, "canary");
  mkdirSync(canary);
  const t = await createTestServer({
    // A model of ours that answered would say so in the conversation.
    reply: () => ({ chunks: ["NOT HERMES"] }),
    // An agent that another one names is always asked something.
    judge: (kind) => (kind === "mention_needs_nothing" ? 0 : undefined),
    ...(o.webDir ? { webDir: o.webDir } : {}),
    env: { PUBLIC_URL: origin },
  });

  /** What the wire does besides passing things on. */
  const wire = {
    calls: [] as { path: string; status: number }[],
    /** The next reply is posted and its answer never reaches Hermes; called once it is posted. */
    loseNextReply: null as (() => void) | null,
    /** Replies are refused as by a server that is down. */
    repliesDown: false,
    /** Called once an acknowledgment went through. */
    onAck: null as (() => void) | null,
    /** The last turn handed out and the last reply, as they went over the wire. */
    lastTurn: null as string | null,
    lastReply: null as { path: string; headers: Headers; body: string } | null,
    /** Given to the next claim in place of an answer of the server's. */
    repeatTurn: null as string | null,
  };
  const pass = (req: Request) => t.app.fetch(req);
  const external = async (req: Request): Promise<Response> => {
    const path = new URL(req.url).pathname.slice(API.length);
    if (path === "/turns/claim" && wire.repeatTurn) {
      const body = wire.repeatTurn;
      wire.repeatTurn = null;
      return new Response(body, { headers: { "content-type": "application/json" } });
    }
    if (path.endsWith("/reply")) {
      if (wire.repliesDown) {
        wire.calls.push({ path, status: 503 });
        return new Response("down", { status: 503 });
      }
      const body = await req.clone().text();
      wire.lastReply = { path: `${API}${path}`, headers: new Headers(req.headers), body };
    }
    const res = await pass(req);
    wire.calls.push({ path, status: res.status });
    if (path === "/turns/claim" && res.ok) {
      const body = await res.clone().text();
      if (JSON.parse(body).turn) wire.lastTurn = body;
    }
    if (path.endsWith("/reply") && res.ok && wire.loseNextReply) {
      const lost = wire.loseNextReply;
      wire.loseNextReply = null;
      lost();
      return new Promise(() => {});
    }
    if (path.endsWith("/ack") && res.ok) wire.onAck?.();
    return res;
  };
  const server = Bun.serve({
    port: o.port,
    hostname: "127.0.0.1",
    idleTimeout: 120,
    fetch: (req, srv) =>
      new URL(req.url).pathname.startsWith(API) ? external(req) : t.realtime.fetch(req, srv, (r) => pass(r)),
    websocket: t.realtime.websocket,
  });
  let over = false;
  const jobs = (async () => {
    while (!over) {
      await t.drain().catch((error) => console.error("a job failed:", error));
      await Bun.sleep(100);
    }
  })();

  const owner = browser(t, origin);
  await signUp(owner, "olga@example.com");
  const { orgId, channelId, agentId: devId } = await seedOrg(owner);
  const org = `/api/app/organizations/${orgId}`;
  const ok = async <T>(res: Response | Promise<Response>): Promise<T> => {
    const r = await res;
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    return (r.status === 204 ? null : await r.json()) as T;
  };
  const idOf = async (b: Browser) => (await ok<{ user: { id: string } }>(b("/api/app/me"))).user.id;
  // Mara may talk to Harbor; Nilo is in the same workspace and channel, and isn't on Hermes' own list.
  const mara = await joinByInvitation(t, owner, orgId, "mara@example.com", { origin });
  const nilo = await joinByInvitation(t, owner, orgId, "nilo@example.com", { origin });
  const made = await ok<{ agent: { agentId: string }; token: string }>(
    owner(`${org}/external-agents`, { json: { name: "Harbor", handle: "harbor", audienceMode: "everyone" } }),
  );
  const { agentId } = made.agent;
  await ok(owner(`${org}/channels/${channelId}/members`, { json: { agentId } }));

  const model = startModel(o.port + 1, canary);
  const profile = {
    bin: o.hermesBin,
    home,
    agentesUrl: origin,
    token: made.token,
    modelUrl: model.url,
    allowedUsers: [await idOf(owner), await idOf(mara)],
    log: o.log,
    terminal: o.terminal,
    canary,
  };
  seedProfile(profile);
  const gateway = hermes(profile);

  const inChannel = async (b: Browser, where: string) =>
    (await ok<{ messages: Message[] }>(b(`${org}/channels/${where}/messages`))).messages;
  /** All that Harbor posted in a conversation, oldest first. */
  const repliesIn = async (where = channelId, b = mara) =>
    (await inChannel(b, where)).filter((m) => m.author.type === "agent" && m.author.id === agentId);
  /** The state of the run a message started, if it did. */
  const runOf = async (messageId: string) => {
    const { rows } = (await t.db.execute(
      `select id, status, error from agent_runs where trigger_message_id = '${messageId}' and agent_id = '${agentId}'`,
    )) as unknown as { rows: { id: string; status: string; error: string | null }[] };
    return rows[0] ?? null;
  };
  return {
    t,
    origin,
    orgId,
    org,
    channelId,
    agentId,
    /** An agent of the workspace, which a model answers for. */
    devId,
    token: made.token,
    owner,
    mara,
    nilo,
    model,
    gateway,
    wire,
    home,
    canary,
    ok,
    idOf,
    inChannel,
    repliesIn,
    runOf,
    say: async (b: Browser, body: string, where = channelId, more = {}) =>
      ok<{ id: string }>(b(`${org}/channels/${where}/messages`, { json: { body, ...more } })),
    connected: (since: number) =>
      until("Hermes to connect", () => wire.calls.slice(since).some((c) => c.path === "/session" && c.status === 200)),
    async close() {
      await gateway.stop();
      over = true;
      await jobs;
      model.stop();
      server.stop(true);
      await t.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;
