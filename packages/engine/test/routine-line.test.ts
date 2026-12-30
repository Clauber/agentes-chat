import { afterEach, describe, expect, test } from "bun:test";
import { userTopic } from "@agenteschat/adapters";
import { and, eq, inArray, like, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import {
  applyWidgetUpdate,
  createDashboard,
  createReminder,
  drainOutbox,
  enqueue,
  executeRoutineRun,
  fireDueRoutines,
  insertWidget,
  openDm,
  operatorJobSummary,
  processOutbox,
  queueRoutineRun,
  setAgentHold,
  setOrgStanding,
  setRoutineActive,
  stopRoutineRun,
  syncWidgetRoutine,
  transitionRun,
  ValidationError,
} from "../src";
import { routineBriefOfRun } from "../src/background";
import { deliverRoutineReport } from "../src/hand-off";
import { AGENT_QUEUE_MS, AGENT_QUEUE_POLL_MS } from "../src/routine-firing";
import { keepLinePlace, wakeNextRoutine } from "../src/routine-line";
import { type Fixture, setup } from "./fixtures";
import { agentRunRow, channelRoutine, fire, routineDeps, routineRow, routineRunRow } from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

type RunStatus = Parameters<typeof transitionRun>[2];

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const later = (ms: number) => new Date(Date.now() + ms);
const routineJobs = {
  "routine.run": (job: { payload: Record<string, unknown> }) =>
    executeRoutineRun(routineDeps(f), String(job.payload.routineRunId)),
};
const work = (workerId = "w", options: { batchSize?: number; now?: Date } = {}) =>
  processOutbox(f.db, routineJobs, { workerId, ...options });
const jobsWhere = (where: SQL | undefined) =>
  f.db.select().from(schema.outbox).where(where).orderBy(schema.outbox.nextAttemptAt);
const dueNow = async () =>
  (
    await jobsWhere(
      and(eq(schema.outbox.status, "pending"), inArray(schema.outbox.kind, ["routine.run", "agent_run.execute"])),
    )
  ).filter((j) => j.nextAttemptAt.getTime() <= Date.now());
/** The waiting look of a routine's run: the job it goes back in line with. */
const lookOf = async (routineRunId: string) => {
  const [job] = await jobsWhere(
    and(eq(schema.outbox.status, "pending"), like(schema.outbox.dedupeKey, `routine.run:${routineRunId}:after:%`)),
  );
  if (!job) throw new Error("no look");
  return job;
};
const moved = (id: string | null, from: RunStatus, to: RunStatus) => transitionRun(f.db, id ?? "", from, to);

/** One routine of `@dev` at work and `waiting` others behind it, their slots a minute apart, the oldest first. */
async function line(waiting: number) {
  f = await setup();
  const busy = await fire(f, (await channelRoutine(f, { name: "Busy" })).id, ago(10 * MINUTE), "schedule");
  const behind: string[] = [];
  for (let i = 0; i < waiting; i++) {
    const routine = await channelRoutine(f, { name: `Behind ${i}` });
    const run = await queueRoutineRun({ db: f.db }, await routineRow(f, routine.id), ago((9 - i) * MINUTE), "schedule");
    behind.push(run?.id ?? "");
  }
  await f.db.update(schema.routineRuns).set({ createdAt: sql`${schema.routineRuns.at}` });
  await f.db
    .update(schema.outbox)
    .set({ nextAttemptAt: ago(MINUTE) })
    .where(eq(schema.outbox.kind, "routine.run"));
  await work();
  const statuses = await Promise.all(behind.map(async (id) => (await routineRunRow(f, id)).status));
  expect(statuses).toEqual(behind.map(() => "queued"));
  expect(await dueNow()).toHaveLength(1); // the busy run's own job
  return { busy, behind };
}

/** A widget with data on it, and the routine that redoes it. */
async function widgetOf() {
  const deps = routineDeps(f);
  const board = await createDashboard(deps, f.owner.id, f.org.id, {
    title: "Sales",
    audience: "private",
    editPolicy: "owner",
  });
  const widget = await insertWidget(deps, {
    orgId: f.org.id,
    dashboardId: board.id,
    agentId: f.agent.id,
    title: "Sales today",
    prompt: "Today's sales.",
    format: "kpi",
    schedule: "manual",
    spec: { kind: "kpi", value: 100 },
    createdByUserId: f.owner.id,
  });
  return { widget, refresh: (await syncWidgetRoutine(deps, f.org.id, widget.id, { ensure: true })) ?? "" };
}

/** The test's database, with `before` done just before every transaction. */
const beforeTx = (before: () => PromiseLike<unknown>) =>
  new Proxy(f.db, {
    get: (db, key) =>
      key === "transaction"
        ? async (run: Parameters<typeof db.transaction>[0]) => {
            await before();
            return db.transaction(run);
          }
        : Reflect.get(db, key),
  });

describe("the agent's next routine is due as soon as the agent is free", () => {
  const ways: [string, RunStatus, RunStatus][] = [
    ["ends", "running", "done"],
    ["fails", "running", "failed"],
    ["is canceled", "running", "canceled"],
    ["is canceled before a slot took it", "queued", "canceled"],
    ["waits for an answer", "running", "waiting_input"],
    ["waits for an approval", "running", "waiting_approval"],
  ];
  test.each(ways)("the one before it %s: the oldest one waiting is woken, alone", async (_how, from, to) => {
    const { busy, behind } = await line(2);
    if (from === "running") {
      await moved(busy.agentRunId, "queued", "running");
      expect((await lookOf(behind[0] ?? "")).nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    }
    await moved(busy.agentRunId, from, to);
    expect((await lookOf(behind[0] ?? "")).nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect((await lookOf(behind[1] ?? "")).nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    await work();
    expect((await routineRunRow(f, behind[0] ?? "")).status).toBe("started");
    expect((await routineRunRow(f, behind[1] ?? "")).status).toBe("queued");
  });

  test("the one before it reports: the next is woken, and the turn left of the first wakes no other", async () => {
    const { busy, behind } = await line(2);
    await moved(busy.agentRunId, "queued", "running");
    const run = await agentRunRow(f, busy.agentRunId);
    const brief = await routineBriefOfRun(f.db, run);
    if (!brief) throw new Error("no brief");
    await f.db.transaction((tx) => deliverRoutineReport(tx, { run, brief, text: "All good." }));
    await work();
    expect((await routineRunRow(f, behind[0] ?? "")).status).toBe("started");
    await moved(busy.agentRunId, "running", "done");
    expect((await lookOf(behind[1] ?? "")).nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    // Each one's end wakes the one after it.
    const next = (await routineRunRow(f, behind[0] ?? "")).agentRunId;
    await moved(next, "queued", "running");
    await moved(next, "running", "done");
    await work();
    expect((await routineRunRow(f, behind[1] ?? "")).status).toBe("started");
  });

  test("a widget's refresh that wrote its data wakes the next", async () => {
    f = await setup();
    const deps = routineDeps(f);
    const { widget, refresh } = await widgetOf();
    const first = await fire(f, refresh, new Date(), "schedule");
    const next = await fire(f, (await channelRoutine(f)).id, new Date(), "schedule");
    expect(next.status).toBe("queued");
    await applyWidgetUpdate(deps, {
      orgId: f.org.id,
      widgetId: widget.id,
      routineRunId: first.id,
      agentRunId: first.agentRunId ?? "",
      update: { spec: { kind: "kpi", value: 120 }, summary: "120" },
    });
    expect((await lookOf(next.id)).nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  test("a woken one that turns out not to run leaves its turn to the one after it", async () => {
    const { busy, behind } = await line(2);
    const { routineId } = await routineRunRow(f, behind[0] ?? "");
    await f.db.update(schema.routines).set({ active: false }).where(eq(schema.routines.id, routineId));
    await moved(busy.agentRunId, "queued", "canceled");
    await work();
    expect(await routineRunRow(f, behind[0] ?? "")).toMatchObject({ status: "skipped", code: "paused" });
    await work();
    expect((await routineRunRow(f, behind[1] ?? "")).status).toBe("started");
  });

  const stops: [string, (routineId: string) => Promise<unknown>][] = [
    ["stopped", (id) => stopRoutineRun(routineDeps(f), f.owner.id, f.org.id, id)],
    ["paused", (id) => setRoutineActive(routineDeps(f), f.owner.id, f.org.id, id, false)],
  ];
  test.each(stops)("a woken one %s by a person before its look leaves its turn", async (_how, stop) => {
    const { busy, behind } = await line(2);
    await moved(busy.agentRunId, "queued", "canceled");
    await stop((await routineRunRow(f, behind[0] ?? "")).routineId);
    expect((await lookOf(behind[1] ?? "")).nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    await work();
    expect((await routineRunRow(f, behind[0] ?? "")).status).toBe("canceled");
    await work();
    expect((await routineRunRow(f, behind[1] ?? "")).status).toBe("started");
  });

  test("a woken one stopped as it is being started leaves its turn", async () => {
    const { busy, behind } = await line(2);
    await moved(busy.agentRunId, "queued", "canceled");
    const db = beforeTx(() =>
      f.db
        .update(schema.routineRuns)
        .set({ status: "canceled", finishedAt: new Date() })
        .where(eq(schema.routineRuns.id, behind[0] ?? "")),
    );
    await executeRoutineRun({ ...routineDeps(f), db }, behind[0] ?? "");
    expect((await lookOf(behind[1] ?? "")).nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  test("a woken one that fails for good as it starts leaves its turn", async () => {
    const { busy, behind } = await line(2);
    await moved(busy.agentRunId, "queued", "canceled");
    const db = beforeTx(() => Promise.reject(new ValidationError("no room")));
    await executeRoutineRun({ ...routineDeps(f), db }, behind[0] ?? "");
    expect((await routineRunRow(f, behind[0] ?? "")).status).toBe("failed");
    expect((await lookOf(behind[1] ?? "")).nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  test("another agent's routines are not woken", async () => {
    const { busy, behind } = await line(1);
    const [other] = await f.db
      .insert(schema.agents)
      .values({ ...f.agent, id: undefined, handle: "ops", name: "Ops" })
      .returning();
    await f.db.update(schema.routines).set({ agentId: other?.id }).where(eq(schema.routines.name, "Behind 0"));
    await moved(busy.agentRunId, "queued", "canceled");
    expect((await lookOf(behind[0] ?? "")).nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  });

  test("a missed wake is found at its next look, a minute on", async () => {
    const { busy, behind } = await line(1);
    // Ended with nobody woken, as when it ends in the instant the other one looks.
    await f.db
      .update(schema.agentRuns)
      .set({ status: "done" })
      .where(eq(schema.agentRuns.id, busy.agentRunId ?? ""));
    expect(await work()).toBe(0);
    expect(await work("w", { now: later(AGENT_QUEUE_POLL_MS) })).toBe(1);
    expect((await routineRunRow(f, behind[0] ?? "")).status).toBe("started");
  });

  test("30 minutes past its slot it starts beside the one at work, woken or not", async () => {
    const { behind } = await line(1);
    await f.db
      .update(schema.routineRuns)
      .set({ at: ago(AGENT_QUEUE_MS) })
      .where(eq(schema.routineRuns.id, behind[0] ?? ""));
    await work("w", { now: later(AGENT_QUEUE_POLL_MS) });
    expect((await routineRunRow(f, behind[0] ?? "")).status).toBe("started");
  });
});

describe("its place in a full line", () => {
  /** A job of the background lane that became due `ms` ago and still waits for a slot. */
  const standing = (name: string, ms: number) =>
    enqueue(f.db, {
      orgId: f.org.id,
      kind: "routine.run",
      payload: { routineRunId: Bun.randomUUIDv7() },
      dedupeKey: `standing:${name}`,
      runAt: ago(ms),
    });
  const order = async () => (await dueNow()).map((j) => j.dedupeKey?.split(":").slice(0, 2).join(":"));

  test("a woken one goes before what became due after it, behind what was due before, and its run too", async () => {
    const { busy, behind } = await line(1);
    await standing("before", 9.5 * MINUTE);
    await standing("after", 8 * MINUTE);
    await standing("last", 2 * MINUTE);
    await moved(busy.agentRunId, "queued", "canceled");
    await f.db.delete(schema.outbox).where(eq(schema.outbox.kind, "agent_run.execute"));
    expect(await order()).toEqual(["standing:before", `routine.run:${behind[0]}`, "standing:after", "standing:last"]);
    await work("w", { batchSize: 2 });
    const run = (await routineRunRow(f, behind[0] ?? "")).agentRunId;
    expect(await order()).toEqual([`agent_run.execute:${run}`, "standing:after", "standing:last"]);
  });

  test("the time it waited for its agent is no wait for a slot", async () => {
    const { busy } = await line(1);
    await moved(busy.agentRunId, "queued", "canceled");
    await f.db.delete(schema.outbox).where(eq(schema.outbox.kind, "agent_run.execute"));
    const summary = await operatorJobSummary(f.db, { kind: "routine.run" });
    expect(summary.oldestDueSeconds).toBeLessThan(MINUTE / 2_000);
    const waits: number[] = [];
    const handlers = { ...routineJobs, "agent_run.execute": async () => {} };
    const onTiming = (_name: string, ms: number) => void waits.push(ms);
    for (let i = 0; i < 2; i++) await processOutbox(f.db, handlers, { workerId: "w", onTiming });
    expect(waits).toHaveLength(2); // the look, then its run
    expect(Math.max(...waits)).toBeLessThan(MINUTE / 2);
  });

  test("a run's end finds the next by the open jobs' index, never through every job", async () => {
    const { busy } = await line(1);
    const plans: string[] = [];
    const explained = {
      execute: async (query: SQL) => {
        const rows = rowsOf<Record<string, string>>(await f.db.execute(sql`explain ${query}`));
        plans.push(rows.map((r) => Object.values(r)[0]).join("\n"));
      },
    };
    await f.db.execute(sql`insert into ${schema.outbox} (id, kind, payload, status, dedupe_key, next_attempt_at)
      select gen_random_uuid(), 'routine.run', '{}', (case when n % 4 = 0 then 'pending' else 'done' end)::outbox_status,
        'routine.run:' || gen_random_uuid() || ':after:1', now() + interval '1 minute' from generate_series(1, 4000) n`);
    await f.db.execute(sql`analyze ${schema.outbox}`);
    await wakeNextRoutine(explained as never, f.org.id, f.agent.id);
    await keepLinePlace(explained as never, busy.id, busy.agentRunId ?? "");
    expect(plans).toHaveLength(2);
    for (const plan of plans) {
      expect(plan).toMatch(/outbox_open_dedupe2_idx on outbox l .*\n\s+Index Cond: .*~>=~/);
      expect(plan).not.toContain("Seq Scan on outbox");
    }
  });
});

describe("one at a time, whoever looks", () => {
  test("two routines of one agent looked at in the same instant: one starts, the other waits for it", async () => {
    f = await setup();
    const runs: string[] = [];
    for (const name of ["Morning", "Evening"]) {
      const routine = await channelRoutine(f, { name });
      runs.push(
        (await queueRoutineRun({ db: f.db }, await routineRow(f, routine.id), new Date(), "schedule"))?.id ?? "",
      );
    }
    await Promise.all(["w0", "w1"].map((id) => work(id, { batchSize: 1 })));
    const rows = await Promise.all(runs.map((id) => routineRunRow(f, id)));
    expect(rows.map((r) => r.status).sort()).toEqual(["queued", "started"]);
    const started = rows.find((r) => r.status === "started");
    const waiting = rows.find((r) => r.status === "queued");
    expect(waiting?.event?.waitingFor).toBe((await routineRow(f, started?.routineId ?? "")).name);
    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(1);
  });

  test("two processes on one woken routine start it once", async () => {
    const { busy, behind } = await line(3);
    await Promise.all([moved(busy.agentRunId, "queued", "canceled"), moved(busy.agentRunId, "queued", "canceled")]);
    await Promise.all(["w0", "w1"].map((id) => work(id)));
    const statuses = await Promise.all(behind.map(async (id) => (await routineRunRow(f, id)).status));
    expect(statuses).toEqual(["started", "queued", "queued"]);
    expect((await f.db.select().from(schema.agentRuns)).filter((r) => r.status !== "canceled")).toHaveLength(1);
  });
});

describe("a widget is being redone once its refresh started", () => {
  const status = async (id: string) =>
    (await f.db.select().from(schema.dashboardWidgets).where(eq(schema.dashboardWidgets.id, id)))[0]?.status;

  test("one that lost its start to another routine of its agent leaves the widget as it was", async () => {
    f = await setup();
    const { widget, refresh } = await widgetOf();
    const other = await fire(f, (await channelRoutine(f, { name: "Other" })).id, new Date(), "schedule");
    await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id }); // else its start isn't the first transaction
    // It ended for the first look, and is at work for the one in the transaction that starts the refresh.
    const its = eq(schema.agentRuns.id, other.agentRunId ?? "");
    await f.db.update(schema.agentRuns).set({ status: "done" }).where(its);
    const db = beforeTx(() => f.db.update(schema.agentRuns).set({ status: "running" }).where(its));
    const run = await queueRoutineRun({ db: f.db }, await routineRow(f, refresh), new Date(), "schedule");
    await executeRoutineRun({ ...routineDeps(f), db }, run?.id ?? "");
    expect(await routineRunRow(f, run?.id ?? "")).toMatchObject({ status: "queued", event: { waitingFor: "Other" } });
    expect(await status(widget.id)).toBe("ok");
  });

  test("one that started says so", async () => {
    f = await setup();
    const { widget, refresh } = await widgetOf();
    const told: unknown[] = [];
    f.pubsub.subscribe(userTopic(f.org.id, f.owner.id), (e) => void told.push(e));
    expect((await fire(f, refresh, new Date(), "schedule")).status).toBe("started");
    expect(await status(widget.id)).toBe("updating");
    expect(told).toMatchObject([{ type: "dashboard.widget", widgetId: widget.id, status: "updating" }]);
  });
});

describe("a slot whose agent may not work", () => {
  const org = (set: Partial<typeof schema.organizations.$inferInsert>) =>
    f.db.update(schema.organizations).set(set).where(eq(schema.organizations.id, f.org.id));
  const standing = (state: "active" | "hold" | "suspended") =>
    setOrgStanding({ db: f.db, pubsub: f.pubsub }, f.org.id, { state, reason: null, notice: "silent" });
  const agentHold = (held: boolean) => setAgentHold(f.db, f.org.id, f.agent.id, { held, reason: null });
  const slotAt = async (ms: number) => {
    const at = ago(ms);
    await f.db.update(schema.routines).set({ nextRunAt: at }).where(eq(schema.routines.active, true));
    return at;
  };
  const slots = () => f.db.select().from(schema.routineRuns).orderBy(schema.routineRuns.createdAt);

  const holds: [string, string, () => Promise<unknown>][] = [
    ["a workspace on hold", "org_paused", () => standing("hold")],
    ["a suspended workspace", "org_suspended", () => standing("suspended")],
    ["a workspace being deleted", "org_deleting", () => org({ deletionDueAt: later(24 * 60 * MINUTE) })],
    ["an agent on hold", "agent_paused", () => agentHold(true)],
    ["agents an admin paused", "org_paused", () => org({ agentsPausedAt: ago(20 * MINUTE) })],
  ];
  test.each(holds)("%s: the slot passes with no job and the record its job wrote", async (_what, code, hold) => {
    f = await setup();
    const { id } = await channelRoutine(f);
    await hold();
    // As a job that finds the hold writes it (one put on after the slot was queued).
    const byJob = await fire(f, id, ago(60 * MINUTE), "schedule");
    const [before, jobs, notices] = [
      await routineRow(f, id),
      (await f.db.select().from(schema.outbox)).length,
      (await f.db.select().from(schema.notifications)).length,
    ];
    // Past the minute a daily routine may fire after its slot, and no more.
    const at = await slotAt(2 * MINUTE);
    const fired = await Promise.all([fireDueRoutines(routineDeps(f)), fireDueRoutines(routineDeps(f))]);
    expect(fired).toEqual([0, 0]);
    expect((await f.db.select().from(schema.outbox)).length).toBe(jobs);
    expect((await f.db.select().from(schema.notifications)).length).toBe(notices);
    const bySweep = (await slots()).filter((r) => r.id !== byJob.id);
    const { id: _id, at: _at, createdAt: _made, finishedAt, ...record } = byJob;
    expect(bySweep).toMatchObject([{ ...record, code, status: "skipped", at }]);
    expect(finishedAt).not.toBeNull();
    expect(bySweep[0]?.finishedAt).not.toBeNull();
    // The routine keeps its schedule, with nothing else of it changed.
    const { nextRunAt, updatedAt: _updated, ...kept } = await routineRow(f, id);
    expect(before).toMatchObject(kept);
    expect(nextRunAt?.getTime()).toBeGreaterThan(Date.now());
  });

  test("many at once: each on its own next slot, a one-time one on none, a plain reminder said all the same", async () => {
    f = await setup();
    const daily = await Promise.all(Array.from({ length: 5 }, (_, i) => channelRoutine(f, { name: `Daily ${i}` })));
    const hourly = await channelRoutine(f, { name: "Hourly", trigger: { type: "schedule", phrase: "a cada hora" } });
    const remind = (askAgent: boolean) =>
      createReminder(routineDeps(f), f.owner.id, f.org.id, {
        agentId: f.agent.id,
        channelId: f.general.id,
        threadId: null,
        at: later(MINUTE),
        timezone: "UTC",
        description: "today",
        message: "Water the plants",
        askAgent,
      });
    const [plain, asks] = [await remind(false), await remind(true)];
    await org({ agentsPausedAt: ago(20 * MINUTE) });
    // Past the ten minutes an hourly routine may fire after its slot, too.
    await slotAt(12 * MINUTE);
    expect(await fireDueRoutines(routineDeps(f))).toBe(1);
    await work();
    const ended = new Map((await slots()).map((r) => [r.routineId, `${r.status}:${r.code}`]));
    expect(ended.get(plain.id)).toBe("reported:reminder_sent");
    for (const r of [...daily, hourly, asks]) expect(ended.get(r.id)).toBe("skipped:org_paused");
    expect(ended.size).toBe(8);
    const nextOf = async (id: string) => (await routineRow(f, id)).nextRunAt?.getTime() ?? null;
    expect(await nextOf(hourly.id)).toBeLessThanOrEqual(later(60 * MINUTE).getTime());
    expect(await nextOf(daily[0]?.id ?? "")).toBeGreaterThan(Date.now());
    expect(await nextOf(asks.id)).toBeNull();
    expect((await routineRow(f, asks.id)).active).toBe(true);
  });

  test("resumed before the sweep writes the record, it runs; resumed after it, nothing is replayed", async () => {
    f = await setup();
    const { id } = await channelRoutine(f);
    await org({ agentsPausedAt: ago(20 * MINUTE) });
    const at = await slotAt(2 * MINUTE);
    // Resumed as the sweep has just read the pause.
    let resumed = false;
    const db = new Proxy(f.db, {
      get: (target, key) =>
        key === "transaction"
          ? (run: (tx: unknown) => Promise<unknown>) =>
              target.transaction((tx) => {
                const execute = tx.execute.bind(tx);
                tx.execute = (async (query: SQL) => {
                  if (!resumed) await tx.update(schema.organizations).set({ agentsPausedAt: null });
                  resumed = true;
                  return execute(query);
                }) as never;
                return run(tx);
              })
          : Reflect.get(target, key),
    });
    expect(await fireDueRoutines({ ...routineDeps(f), db })).toBe(0);
    expect(resumed).toBe(true);
    expect(await slots()).toEqual([]);
    expect((await routineRow(f, id)).nextRunAt).toEqual(at);
    expect(await fireDueRoutines(routineDeps(f))).toBe(1);
    await work();
    expect(await slots()).toMatchObject([{ routineId: id, status: "started", at }]);

    const { id: late } = await channelRoutine(f, { name: "Late" });
    await org({ agentsPausedAt: new Date() });
    await f.db
      .update(schema.routines)
      .set({ nextRunAt: ago(2 * MINUTE) })
      .where(eq(schema.routines.id, late));
    await fireDueRoutines(routineDeps(f));
    await org({ agentsPausedAt: null });
    expect(await fireDueRoutines(routineDeps(f))).toBe(0);
    expect((await slots()).filter((r) => r.routineId === late)).toMatchObject([
      { status: "skipped", code: "org_paused" },
    ]);
  });

  test("put on hold after the slot was queued, its job still finds it", async () => {
    f = await setup();
    await channelRoutine(f);
    await slotAt(2 * MINUTE);
    expect(await fireDueRoutines(routineDeps(f))).toBe(1);
    await standing("hold");
    await drainOutbox(f.db, routineJobs);
    expect(await slots()).toMatchObject([{ status: "skipped", code: "org_paused" }]);
  });

  test("a routine a person paused is never passed for a hold", async () => {
    f = await setup();
    const { id } = await channelRoutine(f);
    await setRoutineActive(routineDeps(f), f.owner.id, f.org.id, id, false);
    await standing("hold");
    await f.db.update(schema.routines).set({ nextRunAt: ago(2 * MINUTE) });
    expect(await fireDueRoutines(routineDeps(f))).toBe(0);
    expect(await slots()).toEqual([]);
  });
});
