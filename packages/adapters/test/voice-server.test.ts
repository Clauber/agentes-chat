import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createServerVoiceService, type ServerProof } from "../src/voice-server";

/** A self-hosted server's requests to agentes.chat's voice service, received by a real HTTP server on this machine. */

const ORG = "11111111-1111-4111-8111-111111111111";
const CALL = "22222222-2222-4222-8222-222222222222";
const PROOF: ServerProof = { id: "66687aad-f862-8d77-ac8f-c18b8e9f8e20", secret: "A".repeat(43), granted: true };

type Asked = { route: string; headers: Headers; body: Record<string, unknown> | null };
let stop = () => {};
afterEach(() => {
  stop();
  setSystemTime();
});

function service(
  over: {
    proof?: ServerProof | null;
    status?: (route: string) => number;
    version?: string;
    config?: Record<string, unknown>;
  } = {},
) {
  const asked: Asked[] = [];
  const linked: string[] = [];
  const failures: number[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const route = `${req.method} ${new URL(req.url).pathname}`;
      const text = await req.text();
      asked.push({ route, headers: req.headers, body: text ? JSON.parse(text) : null });
      const status = over.status?.(route) ?? 200;
      if (status !== 200) return new Response("no", { status, headers: { location: "/elsewhere" } });
      if (route.endsWith("/tokens")) return Response.json({ kind: "sfu", iceServers: [], expiresAt: "" });
      return Response.json({ calls: "on", orgs: "all", ownAiOrgs: "all", agentCallOrgs: "all", ...over.config });
    },
  });
  stop = () => void server.stop(true);
  const voice = createServerVoiceService({
    url: `http://127.0.0.1:${server.port}/`,
    version: over.version ?? "2026.12.29.1",
    proof: async () => (over.proof === undefined ? PROOF : over.proof),
    onCall: (callId) => void linked.push(callId),
    onFailure: ({ status }) => void failures.push(status),
  });
  return { voice, asked, linked, failures };
}

const person = {
  identity: "u:abc",
  name: "Ann",
  kind: "person" as const,
  publish: { audio: true, video: true, screen: true },
};
const agent = {
  agentId: "a1",
  name: "Ada",
  role: "Helper",
  voiceId: null,
  voiceSource: "auto" as const,
  voiceHint: "feminine" as const,
  takenVoiceIds: [],
  look: "calm" as const,
  pace: "normal" as const,
  locale: "en",
};

test("every request shows the proof and the protocol, and the server's id stands for the workspace's in the header and in a new call", async () => {
  const { voice, asked } = service();
  await voice.createCall({ callId: CALL, orgId: ORG, kind: "dm", title: "Ann" });
  await voice.mutePerson(ORG, CALL, "u:abc");
  await voice.voices(ORG);
  await voice.config();
  expect(asked.map((a) => a.headers.get("x-agentes-protocol"))).toEqual(Array(4).fill("1"));
  asked.pop();
  expect(asked.map((a) => a.headers.get("authorization"))).toEqual(Array(3).fill(`Bearer ${PROOF.id}.${PROOF.secret}`));
  expect(asked.map((a) => a.headers.get("x-agentes-org"))).toEqual(Array(3).fill(PROOF.id));
  expect(asked[0]?.body).toEqual({ callId: CALL, orgId: PROOF.id, kind: "dm", title: "Ann" });
  // The service refuses a body that doesn't say its length.
  expect(Number(asked[0]?.headers.get("content-length"))).toBeGreaterThan(0);
  expect(JSON.stringify(asked.map((a) => [...a.headers, a.body]))).not.toContain(ORG);
});

test("the version goes with the question alone, cut to what the service takes", async () => {
  const { voice, asked } = service({ version: `1.2.3+build_é ${"x".repeat(60)}` });
  await voice.config();
  await voice.voices(ORG);
  expect(asked.map((a) => a.headers.get("x-agentes-version"))).toEqual([`1.2.3+build${"x".repeat(29)}`, null]);
});

test("until the service said yes nothing is sent but the question itself, once", async () => {
  const waiting = service({ proof: { ...PROOF, granted: false } });
  expect(await waiting.voice.config()).toEqual({ calls: "off", orgs: [], ownAiOrgs: "all" });
  await expect(waiting.voice.voices(ORG)).rejects.toThrow("no calls");
  await expect(waiting.voice.hasCall(ORG, CALL)).rejects.toThrow("no calls");
  await expect(waiting.voice.createCall({ callId: CALL, orgId: ORG, kind: "dm", title: "Ann" })).rejects.toThrow();
  expect(waiting.asked).toEqual([]);
  expect((await waiting.voice.ask()).calls).toBe("on");
  expect(waiting.asked.map((a) => a.route)).toEqual(["GET /v1/config"]);
  stop();

  for (const status of [429, 503]) {
    const refused = service({ proof: { ...PROOF, granted: false }, status: () => status });
    await expect(refused.voice.ask()).rejects.toMatchObject({ status });
    expect(refused.asked).toHaveLength(1);
    stop();
  }

  const none = service({ proof: null });
  expect((await none.voice.config()).calls).toBe("off");
  await expect(none.voice.ask()).rejects.toThrow("no id");
  await expect(none.voice.createCall({ callId: CALL, orgId: ORG, kind: "dm", title: "Ann" })).rejects.toThrow(
    "no calls",
  );
  expect(none.asked).toEqual([]);
});

test("a switch that couldn't be read is asked for again after 15 seconds, not by each reader, and said once", async () => {
  for (const status of [429, 503]) {
    const { voice, asked, failures } = service({ status: () => status });
    const read = async () => {
      for (let i = 0; i < 20; i++) await expect(voice.config()).rejects.toThrow();
    };
    const at = Date.now();
    await read();
    expect(asked).toHaveLength(1);
    expect(failures).toEqual([status]);
    setSystemTime(at + 16_000);
    await read();
    expect(asked).toHaveLength(2);
    setSystemTime();
    stop();
  }
});

test("off for its protocol alone: the answer is that this server is outdated; a range that isn't one says nothing", async () => {
  const outdated = async (config: Record<string, unknown>) => {
    const { voice } = service({ config });
    const answers = [await voice.ask(), await voice.config()].map((a) => a.outdated);
    expect(answers[0]).toBe(answers[1]);
    stop();
    return answers[0];
  };
  const off = (protocol?: unknown) => outdated({ calls: "off", ...(protocol !== undefined && { protocol }) });
  expect(await off({ oldest: 2, newest: 3 })).toBe(true);
  const says = [
    undefined,
    null,
    "2",
    2,
    [2, 3],
    {},
    { oldest: "2", newest: "3" },
    { oldest: 2 },
    { oldest: 1.5, newest: 3 },
  ];
  // Served, or newer than the service: no update of this server would help.
  for (const range of [...says, { oldest: 1, newest: 1 }, { oldest: 0, newest: 0 }])
    expect([range, await off(range)]).toEqual([range, false]);
  expect(await outdated({ calls: "on", protocol: { oldest: 2, newest: 3 } })).toBe(false);
});

test("a protocol the service doesn't take (426) is a failure like any other: asked once, with no link", async () => {
  const { voice, asked, linked } = service({ status: () => 426 });
  await expect(voice.createCall({ callId: CALL, orgId: ORG, kind: "dm", title: "Ann" })).rejects.toMatchObject({
    status: 426,
  });
  await expect(voice.token(ORG, CALL, person)).rejects.toMatchObject({ status: 426 });
  expect(asked).toHaveLength(2);
  expect(linked).toEqual([]);
});

test("a redirect is an error: nothing goes to the address it names", async () => {
  const { voice, asked } = service({ status: (route) => (route.endsWith("/elsewhere") ? 200 : 307) });
  await expect(voice.addAgent(ORG, CALL, agent)).rejects.toThrow();
  await expect(voice.ask()).rejects.toThrow();
  expect(asked.map((a) => a.route)).not.toContain("POST /elsewhere");
  expect(asked.map((a) => a.route)).not.toContain("GET /elsewhere");
});

test("a call's link is made sure of after each way into it, and after its end whatever the answer", async () => {
  const up = service();
  await up.voice.createCall({ callId: "c1", orgId: ORG, kind: "dm", title: "Ann" });
  await up.voice.token(ORG, "c2", person);
  await up.voice.media(ORG, "c3", { ...person, request: { op: "open" } });
  await up.voice.addAgent(ORG, "c4", agent);
  await up.voice.endCall(ORG, "c5");
  await up.voice.hasCall(ORG, "c6");
  expect(up.linked).toEqual(["c1", "c2", "c3", "c4", "c5"]);
  stop();

  const gone = service({ status: (route) => (route.startsWith("DELETE") ? 500 : 409) });
  await expect(gone.voice.token(ORG, "c1", person)).rejects.toMatchObject({ status: 409 });
  await expect(gone.voice.endCall(ORG, "c2")).rejects.toMatchObject({ status: 500 });
  expect(gone.linked).toEqual(["c2"]);
  expect(gone.failures).toEqual([500]);
});
