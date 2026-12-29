import { afterEach, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { rowsOf, schema, sql } from "@agenteschat/db";
import { createJobHandlers, drainOutbox, executeToolForRun, type ToolSource } from "../src";
import { takeBridgeResult } from "../src/run-tools";
import { computerAgent, post, scriptedComputerBrain, statusOf } from "./engine-brains-fixtures";
import { type Fixture, setup } from "./fixtures";

/**
 * What the bridge keeps of a computer turn's calls (`agent_runs.bridge`): written beside the transcript, and in it for
 * a run whose worker is a server from before the column.
 */

let f: Fixture;
afterEach(() => f?.close());

const { agentRuns } = schema;

/** `look` leaves nothing for the reply, `make_file` a card. */
const source: ToolSource = {
  name: "bridge",
  tools: async () =>
    ["look", "make_file"].map((name) => ({
      name,
      description: name,
      scope: "",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({
        content: "ok",
        ...(name === "make_file" ? { data: { artifact: { id: crypto.randomUUID(), version: 1, title: "a.md" } } } : {}),
      }),
    })),
};

const runNow = async () => (await f.db.select().from(agentRuns))[0] as typeof agentRuns.$inferSelect;
/** How much write-ahead log `work` wrote. */
async function walOf(work: () => Promise<unknown>) {
  const at = async () =>
    Number(
      rowsOf<{ at: string }>(await f.db.execute(sql`select pg_current_wal_insert_lsn() - '0/0'::pg_lsn as at`))[0]?.at,
    );
  const from = await at();
  await work();
  return (await at()) - from;
}

type Call = (name: string) => Promise<unknown>;
/** One run of an agent on its computer, `turn` standing for what its CLI does. Returns the log the run wrote. */
async function computerRun(turn: (call: Call) => Promise<void>) {
  f = await setup({ toolSources: [source] });
  const machineId = await computerAgent(f, {
    // A prompt of tens of KB once compressed, as a real agent's is.
    instructions: randomBytes(40_000).toString("base64"),
  });
  const { brain } = scriptedComputerBrain(async function* (_n, t) {
    const id = { orgId: t.orgId, agentId: t.agentId, runId: t.runId, machineId };
    let n = 0;
    await turn((name) => executeToolForRun(f.jobDeps, id, { id: `call-${++n}`, name, input: {} }));
    yield { type: "done", text: "All set." };
  });
  const handlers = createJobHandlers({
    ...f.jobDeps,
    brains: { claude_code: () => brain },
    machines: { status: async (id) => statusOf(id) },
  });
  await post(f, "@dev look around");
  return walOf(() => drainOutbox(f.db, handlers));
}

/** As a server from before `bridge` beats: it knows nothing of `bridge_beat`. */
const oldBeat = () => f.db.update(agentRuns).set({ heartbeatAt: new Date(Date.now() + 1000) });
const filesOf = (effects: unknown) => ((effects as { artifacts?: unknown[] } | null)?.artifacts ?? []).length;

test("a call through the bridge doesn't write the transcript again, and the reply has all they left", async () => {
  let calls = 0;
  const run = await computerRun(async (call) => {
    calls = await walOf(async () => {
      for (let i = 0; i < 10; i++) {
        await call("look");
        await call("make_file");
      }
    });
  });
  if (process.env.SHOW_WAL) console.log({ perCall: calls / 20, run });
  const row = await runNow();
  expect(row.status).toBe("done");
  const [size] = await f.db.select({ n: sql<number>`pg_column_size(${agentRuns.transcript})` }).from(agentRuns);
  expect(size?.n).toBeGreaterThan(40_000);
  // Both of a call's steps, its count and its file, each some KB at most.
  expect(calls / 20).toBeLessThan(20_000);
  expect(row.bridge).toBeNull();
  expect(row.transcript).toMatchObject({ executedCalls: 20 });
  const reply = (await f.db.select().from(schema.messages)).find((m) => m.authorType === "agent");
  expect(filesOf(reply?.meta)).toBe(10);
});

test("a run taken over by a server from before the column finds all of it in the transcript", async () => {
  await computerRun(async (call) => {
    await call("look");
    await call("make_file");
    expect((await runNow()).bridge).toMatchObject({ calls: 2 });
    expect((await runNow()).transcript).not.toHaveProperty("bridgeCalls");

    await oldBeat();
    // From here on what this server's bridge keeps goes there too, added to what is there.
    await call("make_file");
    await call("look");
    const old = await runNow();
    expect(old.bridge).toBeNull();
    expect(old.transcript).toMatchObject({ bridgeCalls: 4 });
    expect(filesOf(old.transcript?.bridgeEffects)).toBe(2);
    expect(old.transcript).toHaveProperty("system");
  });
  // Back on this version: taken from there, and gone from there.
  const row = await runNow();
  expect(row.transcript).toMatchObject({ executedCalls: 4 });
  expect(row.transcript).not.toHaveProperty("bridgeCalls");
  expect(row.transcript).not.toHaveProperty("bridgeEffects");
});

test("what a bridge from before the column kept in the transcript is taken with the rest", async () => {
  await computerRun(async (call) => {
    await call("make_file");
    const file = { id: crypto.randomUUID(), version: 1, title: "b.md" };
    await f.db.update(agentRuns).set({
      transcript: sql`${agentRuns.transcript} || ${JSON.stringify({ bridgeCalls: 3, bridgeEffects: { artifacts: [file] } })}::jsonb`,
    });
    const taken = await takeBridgeResult(f.db, (await runNow()).id);
    expect(taken.calls).toBe(4);
    expect(filesOf(taken.effects)).toBe(2);
    expect(await takeBridgeResult(f.db, (await runNow()).id)).toEqual({ effects: null, calls: 0 });
  });
});
