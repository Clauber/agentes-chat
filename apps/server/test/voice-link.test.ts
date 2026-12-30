import { afterEach, expect, jest, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { forgetVoiceConfig } from "@agenteschat/engine";
import { serverCallsOf } from "../src/server-calls";
import { createServerLinks } from "../src/voice-bridge/link";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

/** The server's end of a call's link, against a voice service on this machine: what it takes, answers and refuses. */

const CALL = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PROOF = { id: "33333333-3333-8333-8333-333333333333", secret: "secret-for-tests", granted: true };
const TOKEN = "bridge-token-for-tests";

// biome-ignore lint/suspicious/noExplicitAny: frames read field by field
type Frame = Record<string, any>;

const clean: (() => unknown)[] = [];
afterEach(async () => {
  for (const undo of clean.splice(0).reverse()) await undo();
  forgetVoiceConfig();
});

async function until<T>(what: () => T | undefined | null | false | Promise<T | undefined>, ms = 5_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(5)) {
    const got = await what();
    if (got) return got;
  }
  throw new Error(`not in time: ${what}`);
}

/** The voice service's end: keeps every link opened to it and what each said. */
function voiceService() {
  const links: {
    path: string;
    proof: string | null;
    protocol: string | null;
    at: number;
    frames: Frame[];
    socket: Bun.ServerWebSocket<Data>;
  }[] = [];
  type Data = { path: string; proof: string | null; protocol: string | null };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const data = {
        path: new URL(req.url).pathname,
        proof: req.headers.get("authorization"),
        protocol: req.headers.get("x-agentes-protocol"),
      };
      return srv.upgrade(req, { data }) ? undefined : new Response(null, { status: 404 });
    },
    websocket: {
      data: {} as Data,
      open: (socket) => void links.push({ ...socket.data, at: Date.now(), frames: [], socket }),
      message: (socket, text) =>
        void links.find((l) => l.socket === socket)?.frames.push(JSON.parse(String(text)) as Frame),
    },
  });
  clean.push(() => server.stop(true));
  let last = 1_000;
  const link = (n = 0) => until(() => links[n]);
  const tell = async (frame: Frame, n = 0) => void (await link(n)).socket.send(JSON.stringify(frame));
  const of = async (id: number, t: string, n = 0) => (await link(n)).frames.filter((f) => f.id === id && f.t === t);
  return {
    url: `http://127.0.0.1:${server.port}`,
    links,
    link,
    tell,
    of,
    /** Sends a request whole; its answer once it is. */
    async ask(method: string, path: string, body?: unknown, n = 0) {
      const id = ++last;
      await tell({ t: "req", id, method, path }, n);
      await tell({ t: "body", id, text: body === undefined ? "" : JSON.stringify(body), last: true }, n);
      const { frames } = await link(n);
      await until(() => frames.some((f) => f.id === id && f.t === "body" && f.last));
      const [res] = await of(id, "res", n);
      const text = (await of(id, "body", n)).map((f) => f.text ?? "").join("");
      return { status: res?.status as number, type: res?.type as string, text };
    },
  };
}

/** The links, with `bridge` in the voice bridge's place: it echoes unless told otherwise, and keeps what reached it. */
function serverSide(url: string, bridge?: (request: Request) => Response | Promise<Response>) {
  const reached: Request[] = [];
  const logged: unknown[][] = [];
  const links = createServerLinks({
    url,
    proof: async () => PROOF,
    token: TOKEN,
    bridge: {
      fetch: (request) => {
        reached.push(request);
        return bridge ? bridge(request) : new Response(request.body, { headers: { "content-type": "text/plain" } });
      },
    },
    log: {
      info: (...line) => void logged.push(["info", ...line]),
      warn: (...line) => void logged.push(["warn", ...line]),
    },
  });
  clean.push(() => links.stop());
  return { links, reached, logged };
}

test("a call's link opens once, with the server's proof and protocol, and its requests reach the bridge as over HTTP", async () => {
  const service = voiceService();
  const { links, reached } = serverSide(service.url);
  links.open(CALL);
  links.open(CALL);
  const answer = await service.ask("POST", "/who?x=1", { callId: CALL, turn: "é 🙂" });
  expect(answer).toEqual({ status: 200, type: "text/plain", text: JSON.stringify({ callId: CALL, turn: "é 🙂" }) });
  expect(reached[0]?.url).toEndWith("/api/voice/v1/who?x=1");
  expect(reached[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  expect(service.links.map((l) => [l.path, l.proof, l.protocol])).toEqual([
    [`/v1/calls/${CALL}/link`, `Bearer ${PROOF.id}.${PROOF.secret}`, "1"],
  ]);
});

test("a server the service never said yes to opens no link, for a call it still has either", async () => {
  const service = voiceService();
  const links = createServerLinks({
    url: service.url,
    proof: async () => ({ ...PROOF, granted: false }),
    token: TOKEN,
    bridge: { fetch: () => new Response() },
    log: { info: () => {}, warn: () => {} },
  });
  clean.push(() => links.stop());
  links.open(CALL);
  await Bun.sleep(200);
  expect(service.links).toEqual([]);
});

test("a request in pieces is taken in piece by piece, and another asked meanwhile is answered first", async () => {
  const service = voiceService();
  const { links } = serverSide(service.url);
  links.open(CALL);
  await service.tell({ t: "req", id: 90, method: "POST", path: "/reply" });
  await service.tell({ t: "body", id: 90, text: `{"callId":"${CALL}",`, last: false });
  await until(async () => (await service.of(90, "more")).length === 1);
  expect((await service.ask("GET", `/calls/${CALL}/context?agentId=a`)).status).toBe(200);
  await service.tell({ t: "body", id: 90, text: '"n":1}', last: true });
  const { frames } = await service.link();
  await until(() => frames.some((f) => f.id === 90 && f.last));
  expect(frames.filter((f) => f.id === 90).map((f) => [f.t, f.text])).toEqual([
    ["more", undefined],
    ["more", undefined],
    ["res", undefined],
    ["body", `{"callId":"${CALL}","n":1}`],
    ["body", ""],
  ]);
});

test("a request whose end comes twice runs once", async () => {
  const service = voiceService();
  const held = Promise.withResolvers<Response>();
  const { links, reached } = serverSide(service.url, () => held.promise);
  links.open(CALL);
  await service.tell({ t: "req", id: 1, method: "POST", path: "/who" });
  const end = { t: "body", id: 1, text: JSON.stringify({ callId: CALL }), last: true };
  await service.tell(end);
  await service.tell({ ...end, text: "" });
  await service.tell({ t: "req", id: 2, method: "POST", path: "/who" });
  await service.tell({ ...end, id: 2 });
  await until(() => reached.length > 1);
  expect(await Promise.all(reached.map((r) => r.text()))).toEqual([end.text, end.text]);
  held.resolve(new Response("{}"));
  await until(async () => (await service.of(1, "res")).length);
  expect(reached.length).toBe(2);
});

test("a request about another call, or about none, is a 400 the bridge never sees", async () => {
  const service = voiceService();
  const { links, reached } = serverSide(service.url);
  links.open(CALL);
  const event = (callId?: string) => ({ id: "e1", type: "transcript_closed", callId });
  const refused: [string, string, unknown?][] = [
    ["GET", `/calls/${OTHER}/context?agentId=a`],
    ["GET", `/calls/${CALL}/../${OTHER}/context?agentId=a`],
    ["GET", `/calls/${CALL}/%2e%2e/${OTHER}/context?agentId=a`],
    // The bridge would decode these and take them for the other call's, or a recording's.
    ["GET", `/call%73/${OTHER}/context?agentId=a`, { callId: CALL }],
    ["POST", `/recording%73/${OTHER}/upload`, { callId: CALL, size: 1 }],
    ["GET", "/openapi.json"],
    ["POST", "/reply", { callId: OTHER }],
    ["POST", "/reply", {}],
    ["POST", "/reply"],
    ["POST", "/events", { events: [event(CALL), event(OTHER)] }],
    ["POST", "/events", { callId: CALL, events: [event(OTHER)] }],
    ["POST", "/events", { events: [event()] }],
    ["POST", `/calls/${CALL}/context`, { callId: OTHER }],
    ["POST", `/recordings/${OTHER}/upload`, { callId: CALL, size: 1 }],
  ];
  for (const [method, path, body] of refused)
    expect([method, path, body, (await service.ask(method, path, body)).status]).toEqual([method, path, body, 400]);
  await service.tell({ t: "req", id: 900, method: "POST", path: "/reply" });
  await service.tell({ t: "body", id: 900, text: "{", last: true });
  await until(async () => (await service.of(900, "res"))[0]?.status === 400);
  expect(reached).toEqual([]);
  expect((await service.ask("POST", "/events", { events: [event(CALL), event(CALL)] })).status).toBe(200);
  expect((await service.ask("POST", "/room", { callId: CALL, events: [{ kind: "face" }] })).status).toBe(200);
});

test("an answer goes as it is written, never cut inside a character", async () => {
  const service = voiceService();
  let write!: (bytes: Uint8Array) => void;
  let close!: () => void;
  const { links } = serverSide(service.url, () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        write = (bytes) => c.enqueue(bytes);
        close = () => c.close();
      },
    });
    return new Response(body, { headers: { "content-type": "application/x-ndjson" } });
  });
  links.open(CALL);
  await service.tell({ t: "req", id: 1, method: "POST", path: "/reply" });
  await service.tell({ t: "body", id: 1, text: JSON.stringify({ callId: CALL }), last: true });
  const { frames } = await service.link();
  const said = () => frames.filter((f) => f.id === 1 && f.t === "body").map((f) => f.text);
  await until(() => frames.some((f) => f.t === "res" && f.status === 200 && f.type === "application/x-ndjson"));
  const smile = new TextEncoder().encode("🙂");
  write(new Uint8Array([...new TextEncoder().encode("one "), ...smile.slice(0, 2)]));
  await until(() => said().length === 1);
  write(smile.slice(2));
  await until(() => said().length === 2);
  // One write larger than a frame, a character of 4 bytes across each frame's edge.
  const large = `x${"🙂".repeat(50_000)}`;
  write(new TextEncoder().encode(large));
  close();
  await until(() => frames.some((f) => f.last));
  expect(said().slice(0, 2)).toEqual(["one ", "🙂"]);
  expect(said().slice(2).join("")).toBe(large);
  for (const text of said()) expect(text.isWellFormed() && text.length <= 64 * 1024).toBe(true);
});

test("a cancel, before and after the first word, and a lost link stop the work, and nothing more is said", async () => {
  const service = voiceService();
  const signals: AbortSignal[] = [];
  let cancelled = 0;
  const { links } = serverSide(service.url, async (request) => {
    signals.push(request.signal);
    if (request.url.endsWith("/who")) await new Promise((stop) => request.signal.addEventListener("abort", stop));
    const body = new ReadableStream({
      start: (c) => c.enqueue(new TextEncoder().encode("a word")),
      cancel: () => void cancelled++,
    });
    return new Response(body);
  });
  links.open(CALL);
  const begin = async (id: number, path: string) => {
    await service.tell({ t: "req", id, method: "POST", path });
    await service.tell({ t: "body", id, text: JSON.stringify({ callId: CALL }), last: true });
    await until(() => signals.length === id);
  };
  const { frames, socket } = await service.link();
  await begin(1, "/who");
  await service.tell({ t: "cancel", id: 1 });
  await until(() => signals[0]?.aborted && cancelled === 1);

  await begin(2, "/reply");
  await until(() => frames.some((f) => f.id === 2 && f.t === "body"));
  await service.tell({ t: "cancel", id: 2 });
  await until(() => signals[1]?.aborted && cancelled === 2);

  await begin(3, "/reply");
  await until(() => frames.some((f) => f.id === 3 && f.t === "body"));
  socket.terminate();
  await until(() => signals[2]?.aborted && cancelled === 3);
  expect(frames.map((f) => [f.id, f.t])).toEqual([
    [1, "more"],
    [2, "more"],
    [2, "res"],
    [2, "body"],
    [3, "more"],
    [3, "res"],
    [3, "body"],
  ]);
});

test("a bridge that breaks is a 500, and mid-answer a last line that says so", async () => {
  const service = voiceService();
  const { links } = serverSide(service.url, (request) => {
    if (request.url.endsWith("/who")) throw new Error("broken");
    let pulls = 0;
    const body = new ReadableStream({
      pull(c) {
        if (pulls++) c.error(new Error("broken"));
        else c.enqueue(new TextEncoder().encode("half a l"));
      },
    });
    return new Response(body);
  });
  links.open(CALL);
  expect((await service.ask("POST", "/who", { callId: CALL })).status).toBe(500);
  expect(await service.ask("POST", "/reply", { callId: CALL })).toMatchObject({
    status: 200,
    text: 'half a l\n{"error":"internal_error"}\n',
  });
});

test("what a link's requests hold has one limit for them all: past it, a request is a 413 and isn't kept", async () => {
  const service = voiceService();
  const { links, reached } = serverSide(service.url);
  links.open(CALL);
  await service.tell({ t: "req", id: 1, method: "POST", path: "/reply" });
  await service.tell({ t: "body", id: 1, text: `{"callId":"${CALL}","x":"`, last: false });
  await until(async () => (await service.of(1, "more")).length === 1);
  await service.tell({ t: "req", id: 2, method: "POST", path: "/reply" });
  const text = "x".repeat(256 * 1024);
  // Each as the one before is taken in, as the service sends them: a socket drops what waits in it past its limit.
  const give = async (id: number, pieces: number, end: boolean) => {
    const taken = (await service.of(id, "more")).length;
    for (let i = 1; i <= pieces; i++) {
      await service.tell({ t: "body", id, text, last: end && i === pieces });
      await until(async () => (await service.of(id, "more")).length === taken + i);
    }
  };
  await give(1, 80, false);
  await give(2, 60, true);
  await until(async () => (await service.of(2, "res"))[0]?.status === 413);
  expect(reached).toEqual([]);
  await service.tell({ t: "body", id: 1, text: '"}', last: true });
  await until(async () => (await service.of(1, "res"))[0]?.status === 200);
});

test("a link holds 32 requests at once: one more is a 429, an id in use stays the first's, an unreadable one is left alone", async () => {
  const service = voiceService();
  const { links, reached } = serverSide(service.url);
  const uncaught: unknown[] = [];
  const hear = (error: unknown) => void uncaught.push(error);
  process.on("uncaughtException", hear);
  clean.push(() => process.off("uncaughtException", hear));
  links.open(CALL);
  await service.tell({ t: "req", id: 99, method: { toString: 1, valueOf: 1 }, path: "" });
  for (let id = 1; id <= 32; id++) await service.tell({ t: "req", id, method: "POST", path: "/reply" });
  await service.tell({ t: "req", id: 1, method: "POST", path: "/other" });
  expect((await service.ask("POST", "/who", { callId: CALL })).status).toBe(429);
  const { frames } = await service.link();
  await service.tell({ t: "body", id: 1, text: JSON.stringify({ callId: CALL }), last: true });
  await until(() => frames.some((f) => f.id === 1 && f.last));
  expect(reached.map((r) => new URL(r.url).pathname)).toEqual(["/api/voice/v1/reply"]);
  expect((await service.ask("POST", "/who", { callId: CALL })).status).toBe(200);
  expect(uncaught).toEqual([]);
});

test("a link that goes is opened again at once; one closed for good is not, until the call asks, and never after 4400", async () => {
  const service = voiceService();
  const { links, logged } = serverSide(service.url);
  links.open(CALL);
  const first = await service.link();
  await Bun.sleep(2_050);
  const cutAt = Date.now();
  first.socket.close(4408);
  const second = await service.link(1);
  expect(second.at - cutAt).toBeLessThan(1_000);
  // This one lived for a moment only: the next try waits for its turn.
  second.socket.terminate();
  expect((await service.link(2)).at - second.at).toBeGreaterThan(1_800);

  for (const [n, code] of [1000, 4401, 4426].entries()) {
    logged.length = 0;
    (await service.link(2 + n)).socket.close(code);
    await Bun.sleep(2_200);
    expect(service.links).toHaveLength(3 + n);
    expect(logged).toEqual([
      [code === 1000 ? "info" : "warn", expect.any(String), { callId: CALL, code, reason: expect.any(String) }],
    ]);
    links.open(CALL);
    await service.link(3 + n);
  }
  logged.length = 0;
  (await service.link(5)).socket.close(4400);
  await until(() => logged.length);
  links.open(CALL);
  await Bun.sleep(2_200);
  expect(service.links).toHaveLength(6);
  expect(logged).toHaveLength(1);
  links.open(OTHER);
  const other = await service.link(6);
  links.stop();
  await Bun.sleep(2_200);
  links.open(OTHER);
  await Bun.sleep(50);
  expect(service.links).toHaveLength(7);
  expect(other.socket.readyState).toBe(3);
}, 30_000);

/** Time and the network by hand. */
class FakeSocket extends EventTarget {
  static made: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  ended = false;
  constructor() {
    super();
    FakeSocket.made.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.ended = true;
  }
  terminate() {
    this.ended = true;
  }
  opens() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  says(frame: Frame) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
  }
  goes() {
    this.dispatchEvent(new CloseEvent("close", { code: 1006 }));
  }
}

test("pings each 5 s; 12 s of silence end a link; tries go on each 2 s, for 15 minutes with no word of the call", async () => {
  const real = globalThis.WebSocket;
  jest.useFakeTimers();
  clean.push(() => {
    jest.useRealTimers();
    globalThis.WebSocket = real;
    FakeSocket.made = [];
  });
  globalThis.WebSocket = FakeSocket as never;
  const { made } = FakeSocket;
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 500) {
      jest.advanceTimersByTime(Math.min(500, left));
      for (let i = 0; i < 5; i++) await Promise.resolve();
    }
  };
  const { links } = serverSide("http://voice.example.com");
  links.open(CALL);
  await pass(1);
  made[0]?.opens();
  await pass(10_000);
  expect(made[0]?.sent).toEqual(['{"t":"ping"}', '{"t":"ping"}']);
  made[0]?.says({ t: "ping" });
  await pass(11_500);
  expect(made).toHaveLength(1);
  await pass(1_000);
  expect(made[0]?.ended).toBe(true);
  expect(made).toHaveLength(2);
  // Nobody answers there any more.
  made[1]?.goes();
  for (let n = 2; n < 6; n++) {
    await pass(2_000);
    expect(made).toHaveLength(n + 1);
    made[n]?.goes();
  }
  const tries = async (ms: number) => {
    const before = made.length;
    for (let left = ms; left > 0; left -= 1_000) {
      await pass(1_000);
      made.at(-1)?.goes();
    }
    return made.length - before;
  };
  expect(await tries(10 * 60_000)).toBeGreaterThan(290);
  links.open(CALL);
  expect(await tries(14 * 60_000)).toBeGreaterThan(400);
  await tries(2 * 60_000);
  expect(await tries(60_000)).toBe(0);
  links.open(CALL);
  expect(await tries(10_000)).toBeGreaterThan(3);
});

test("a call made through the service has its link, over it the agent's context and what was said; a server started again opens it by itself", async () => {
  forgetVoiceConfig();
  const service = voiceService();
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    if (pathname === "/v1/config")
      return Response.json({ calls: "on", orgs: "all", ownAiOrgs: "all", agentCallOrgs: "all", recording: "off" });
    if (init?.method === "DELETE") return Response.json({ error: "down" }, { status: 503 });
    if (pathname.endsWith("/tokens"))
      return Response.json({ kind: "sfu", iceServers: [], expiresAt: "2030-01-01T00:00:00Z" });
    return Response.json({ ok: true });
  }) as typeof globalThis.fetch;
  const t = await createTestServer({
    env: { ALLOW_SIGNUP: "true" },
    callsFetch: fetch,
    callsLinksAt: `${service.url}/`,
  });
  clean.push(() => t.close());
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  await owner("/api/app/server-id/copied", { json: {} });
  const base = `/api/app/organizations/${org.orgId}`;
  const started = await owner(`${base}/channels/${org.channelId}/call`, { json: { clientId: "c1" } });
  expect(started.status).toBeLessThan(300);
  const { id } = ((await started.json()) as { call: { id: string } }).call;
  expect((await owner(`${base}/calls/${id}/agents`, { json: { agentId: org.agentId } })).status).toBeLessThan(300);

  expect((await service.link()).path).toBe(`/v1/calls/${id}/link`);
  const context = await service.ask("GET", `/calls/${id}/context?agentId=${org.agentId}`);
  expect(context.status).toBe(200);
  expect(JSON.parse(context.text)).toMatchObject({ call: { orgId: org.orgId }, agent: { name: "Dev" } });
  const items = [{ speaker: `a:${org.agentId}`, startMs: 0, endMs: 900, text: "Good morning, Ann.", lang: "en" }];
  const events = [{ id: "e1", type: "utterances", callId: id, items }];
  expect(await service.ask("POST", "/events", { events })).toMatchObject({ status: 200, text: '{"ok":true}' });
  const said = await t.db.select().from(schema.callUtterances).where(eq(schema.callUtterances.callId, id));
  expect(said.map((u) => u.text)).toEqual(["Good morning, Ann."]);

  // Another start of the server, here beside the first: it opens the links of the calls it finds, and no other.
  const again = async () => {
    const before = service.links.length;
    const other = serverCallsOf(t.config, {
      db: t.db,
      keyWrappers: () => [t.adapters.keyWrapper],
      log: { warn: () => {}, info: () => {}, error: () => {} } as never,
      linksAt: service.url,
    });
    const made = await other?.answer(t.engine.calls as never);
    await Bun.sleep(200);
    made?.stop();
    return service.links.slice(before).map((l) => l.path);
  };
  expect(await again()).toEqual([`/v1/calls/${id}/link`]);
  const { calls } = schema;
  const ended = (minutes: number) =>
    t.db
      .update(calls)
      .set({ state: "ended", endReason: "empty", endedAt: new Date(Date.now() - minutes * 60_000) })
      .where(eq(calls.id, id));
  await ended(9);
  expect(await again()).toHaveLength(1);
  await ended(11);
  expect(await again()).toEqual([]);
});
