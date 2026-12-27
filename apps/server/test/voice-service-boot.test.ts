import { expect, test } from "bun:test";

const orgId = "11111111-1111-4111-8111-111111111111";
const callId = "22222222-2222-4222-8222-222222222222";
test("the image entrypoint runs voice without a database and SIGTERM closes the transcript before reporting the room finished", async () => {
  const events: { type: string; callId: string }[] = [];
  const bridge = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { events: { type: string; callId: string }[] };
      events.push(...body.events);
      return Response.json({ ok: true });
    },
  });
  const portLease = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("reserved") });
  const port = portLease.port;
  await portLease.stop(true);
  const child = Bun.spawn([process.execPath, "apps/server/src/main.ts", "voice"], {
    cwd: process.cwd(),
    env: {
      VOICE_SERVICE_PORT: String(port),
      VOICE_SERVICE_TOKEN: "s".repeat(32),
      VOICE_BRIDGE_TOKEN: "b".repeat(32),
      VOICE_BRIDGE_URL: `http://127.0.0.1:${bridge.port}`,
      VOICE_TTS_URL: "http://127.0.0.1:1/v1",
      VOICE_TTS_MODEL: "test",
      VOICE_TTS_VOICES: "clear",
      SPEECH_ENGINES: "local",
      LOCAL_SPEECH_URL: "http://127.0.0.1:1/v1",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  try {
    // A busy machine takes its time to start a process.
    const until = Date.now() + 30_000;
    for (;;) {
      try {
        const health = await fetch(`http://127.0.0.1:${port}/v1/health`);
        if (health.ok) break;
      } catch {}
      if (child.exitCode !== null) throw new Error(`voice ended: ${await stderr}`);
      if (Date.now() > until) throw new Error("voice boot timed out");
      await Bun.sleep(20);
    }
    const opened = await fetch(`http://127.0.0.1:${port}/v1/calls`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${"s".repeat(32)}`,
        "x-agentes-org": orgId,
        "content-type": "application/json",
      },
      body: JSON.stringify({ orgId, callId, kind: "dm", title: "Test call" }),
    });
    expect(opened.status).toBe(200);
    child.kill("SIGTERM");
    expect(await child.exited).toBe(0);
    expect(events.filter((e) => e.callId === callId).map((e) => e.type)).toEqual([
      "transcript_closed",
      "room_finished",
    ]);
    expect(await stdout).toContain("voice listening");
    expect(await stderr).toBe("");
  } finally {
    child.kill("SIGKILL");
    await child.exited;
    await bridge.stop(true);
  }
}, 45000);
