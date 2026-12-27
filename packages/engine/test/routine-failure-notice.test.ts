import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { ProviderError } from "@agenteschat/providers";
import * as engine from "../src";
import { providerFailureText } from "../src/runs";
import { addMember, addUser, everyoneWithout, type Fixture, setup } from "./fixtures";
import {
  agentRunRow,
  channelRoutine,
  fire,
  minutesFromNow,
  notificationsOf,
  routineDeps,
  routineRow,
  routineRunRow,
} from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const ledger = () => ({ db: f.db, pubsub: f.pubsub });
const again = (routineId: string, runId: string, actorId = f.owner.id) =>
  engine.runFailedRoutineAgain(routineDeps(f), actorId, f.org.id, routineId, runId);

async function weekly() {
  const routine = await channelRoutine(f, { name: "Weekly reviews" });
  await f.db
    .update(schema.routines)
    .set({ nextRunAt: minutesFromNow(7 * 24 * 60) })
    .where(eq(schema.routines.id, routine.id));
  return routine;
}

async function fail(
  routineId: string,
  at: Date,
  error = "provider_error: invalid_key@Claude: key was refused",
  trigger: "schedule" | "manual" = "schedule",
) {
  const row = await fire(f, routineId, at, trigger);
  const run = await agentRunRow(f, row.agentRunId);
  await f.db.update(schema.agentRuns).set({ status: "failed", error }).where(eq(schema.agentRuns.id, run.id));
  await engine.closeRoutineRun(ledger(), run, { status: "failed", code: engine.routineFailureCode(error) });
  return row;
}

test("the first outside failure held for the right hand stays quiet until its retry fails", async () => {
  f = await setup({ rightHand: true });
  const routine = await weekly();
  await fail(routine.id, minutesFromNow(-60), "provider_error: down@Claude: 529 overloaded");
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(0);
  const retry = (await f.db.select().from(schema.routineRuns)).find((r) => r.status === "queued");
  if (!retry) throw new Error("no queued retry");
  await engine.endRoutineRun(
    ledger(),
    { orgId: f.org.id, routineId: routine.id, routineRunId: retry.id },
    { status: "failed", code: "lost" },
  );
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(1);
  await fail(routine.id, minutesFromNow(-30), "provider_error: invalid_key@Claude: refused");
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(2);
});

test("event failures carry their slot but no Run now, and a lapsed approval has neither", async () => {
  f = await setup();
  const routine = await weekly();
  const [event] = await f.db
    .insert(schema.routineRuns)
    .values({ orgId: f.org.id, routineId: routine.id, at: minutesFromNow(-60), trigger: "event" })
    .returning();
  if (!event) throw new Error("no event firing");
  await engine.endRoutineRun(
    ledger(),
    { orgId: f.org.id, routineId: routine.id, routineRunId: event.id },
    { status: "failed", code: "lost" },
  );
  await engine.notifyRoutineFailed(ledger(), {
    orgId: f.org.id,
    routineId: routine.id,
    streakKey: "approval",
    reason: "ahead_lapsed",
  });
  const notices = await notificationsOf(f, "routine_failed");
  expect(notices).toHaveLength(2);
  expect(notices.find((n) => n.latest.reason === "lost")?.latest.ranAt).toBe(event.at.toISOString());
  for (const notice of notices) expect(notice.source.routineRunId).toBeUndefined();
  expect(notices.find((n) => n.latest.reason === "ahead_lapsed")?.latest.ranAt).toBeUndefined();
});

test("each final weekly failure tells only its creator the slot and the redacted provider cause", async () => {
  f = await setup();
  await addMember(f.db, f.org.id, "owner", "other-owner");
  const routine = await weekly();
  const refusal = new ProviderError(
    "401",
    false,
    401,
    undefined,
    "refused Authorization: Bearer secret-provider-token",
  );
  refusal.provider = "Claude";
  const error = providerFailureText("provider_error", refusal);
  const first = await fail(routine.id, minutesFromNow(-120), error);
  const second = await fail(routine.id, minutesFromNow(-60), error);
  const notices = await notificationsOf(f, "routine_failed");
  expect(notices).toHaveLength(2);
  for (const row of [first, second]) {
    const notice = notices.find((n) => n.groupKey.endsWith(row.id));
    expect(notice).toMatchObject({
      userId: f.owner.id,
      count: 1,
      source: { routineId: routine.id, routineRunId: row.id },
      latest: {
        title: "Weekly reviews",
        ranAt: row.at.toISOString(),
        reason: "provider_error",
        failure: { code: "provider_invalid_key", params: { provider: "Claude" } },
      },
    });
    expect(JSON.stringify(notice)).toContain("refused");
    expect(JSON.stringify(notice)).not.toContain("secret-provider-token");
    const history = await engine.listRoutineRuns(f.db, f.owner.id, f.org.id, routine.id);
    const view = history.find((r) => r.id === row.id);
    expect(notice?.latest.failure).toEqual({ code: view?.code, params: view?.codeParams });
  }
});

test("a confidential failure keeps its reason but copies no error outside the thread", async () => {
  f = await setup();
  const routine = await weekly();
  const row = await fire(f, routine.id, minutesFromNow(-60), "schedule");
  const run = await agentRunRow(f, row.agentRunId);
  await f.db
    .insert(schema.confidentialThreads)
    .values({ orgId: f.org.id, channelId: run.channelId, rootMessageId: run.threadRootId });
  await f.db
    .update(schema.agentRuns)
    .set({ status: "failed", error: "provider_error: invalid_key@Claude: private provider words" })
    .where(eq(schema.agentRuns.id, run.id));
  await engine.closeRoutineRun(ledger(), run, { status: "failed", code: "provider_error" });
  const [notice] = await notificationsOf(f, "routine_failed");
  expect(notice?.latest.reason).toBe("provider_error");
  expect(notice?.latest.failure).toBeUndefined();
  expect(JSON.stringify(notice)).not.toContain("private provider words");
});

test("a close next slot keeps one notice per streak, and no next slot tells each failure", async () => {
  f = await setup();
  const routine = await weekly();
  await f.db
    .update(schema.routines)
    .set({ nextRunAt: minutesFromNow(30) })
    .where(eq(schema.routines.id, routine.id));
  await fail(routine.id, minutesFromNow(-120));
  await fail(routine.id, minutesFromNow(-90));
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(1);
  await f.db.update(schema.routines).set({ nextRunAt: null }).where(eq(schema.routines.id, routine.id));
  await fail(routine.id, minutesFromNow(-60));
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(2);
});

test("sequential and concurrent presses claim one manual run and resolve the failure for every recipient", async () => {
  f = await setup();
  const routine = await weekly();
  const failed = await fail(routine.id, minutesFromNow(-60));
  const recipient = await addMember(f.db, f.org.id, "owner", "second-owner");
  await engine.notify(ledger(), {
    orgId: f.org.id,
    userIds: [recipient.id],
    kind: "routine_failed",
    groupKey: `routine_failed:${routine.id}:${failed.id}`,
    actor: { type: "agent", id: f.agent.id },
    source: { routineId: routine.id, routineRunId: failed.id },
    latest: { reason: "provider_error" },
  });
  await again(routine.id, failed.id);
  await Promise.all(Array.from({ length: 4 }, () => again(routine.id, failed.id)));
  const runs = await f.db.select().from(schema.routineRuns);
  const manual = runs.filter((r) => r.trigger === "manual");
  expect(manual).toHaveLength(1);
  const [replacement] = manual;
  if (!replacement) throw new Error("no manual firing");
  await engine.executeRoutineRun(routineDeps(f), replacement.id);
  const notices = await notificationsOf(f, "routine_failed");
  expect(notices).toHaveLength(2);
  expect(notices.every((notice) => notice.doneAt !== null)).toBe(true);
  await engine.endRoutineRun(
    ledger(),
    { orgId: f.org.id, routineId: routine.id, routineRunId: replacement.id },
    { status: "missed", code: "lost" },
  );
  const held = await engine.queueRoutineRun(ledger(), await routineRow(f, routine.id), minutesFromNow(15), "schedule");
  if (!held) throw new Error("no held retry");
  await again(routine.id, failed.id);
  expect((await routineRunRow(f, held.id)).status).toBe("queued");
  expect((await f.db.select().from(schema.routineRuns)).filter((r) => r.trigger === "manual")).toHaveLength(1);
});

test("simultaneous first presses leave exactly one run and one job", async () => {
  f = await setup();
  const routine = await weekly();
  const failed = await fail(routine.id, minutesFromNow(-60));
  await Promise.all(Array.from({ length: 5 }, () => again(routine.id, failed.id)));
  const rows = (await f.db.select().from(schema.routineRuns)).filter((r) => r.trigger === "manual");
  expect(rows).toHaveLength(1);
  const jobs = (await f.db.select().from(schema.outbox)).filter((j) => j.dedupeKey === `routine.run:${rows[0]?.id}`);
  expect(jobs).toHaveLength(1);
});

test("a failure held for a retry that never ran is told even when the next one waits for its AI", async () => {
  f = await setup({ rightHand: true });
  const routine = await weekly();
  await fail(routine.id, minutesFromNow(-60), "provider_error: down@Claude: 529 overloaded");
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(0);
  await f.db.update(schema.routineRuns).set({ status: "skipped" }).where(eq(schema.routineRuns.status, "queued"));
  await fail(routine.id, minutesFromNow(-30), "no_ai");
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(1);
});

test("only a routine manager can run a failure again, and refusals reveal no private content", async () => {
  f = await setup();
  const routine = await weekly();
  const failed = await fail(routine.id, minutesFromNow(-60));
  const member = await addMember(f.db, f.org.id, "member", "viewer");
  await everyoneWithout(f.db, f.org.id, "manage_routines");
  await everyoneWithout(f.db, f.org.id, "manage_agents");
  await expect(again(routine.id, failed.id, member.id)).rejects.toBeInstanceOf(engine.ForbiddenError);
  const outsider = await addUser(f.db, "outsider");
  await expect(again(routine.id, failed.id, outsider.id)).rejects.toBeInstanceOf(engine.ForbiddenError);
  const other = await weekly();
  await expect(again(other.id, failed.id)).rejects.toBeInstanceOf(engine.NotFoundError);
  for (const status of ["silent", "reported", "canceled", "superseded"]) {
    await f.db.update(schema.routineRuns).set({ status }).where(eq(schema.routineRuns.id, failed.id));
    await expect(again(routine.id, failed.id)).rejects.toBeInstanceOf(engine.NotFoundError);
  }
  await f.db
    .update(schema.routineRuns)
    .set({ status: "failed", trigger: "event" })
    .where(eq(schema.routineRuns.id, failed.id));
  await expect(again(routine.id, failed.id)).rejects.toBeInstanceOf(engine.NotFoundError);
  expect((await f.db.select().from(schema.routineRuns)).filter((r) => r.trigger === "manual")).toHaveLength(0);
});

test("silent, reported, canceled and superseded runs never send a failure notice", async () => {
  f = await setup();
  const routine = await weekly();
  for (const [index, status] of ["silent", "reported", "canceled", "superseded"].entries()) {
    const row = await fire(f, routine.id, minutesFromNow(-60 + index), "schedule");
    if (status === "reported")
      await f.db.update(schema.routineRuns).set({ status }).where(eq(schema.routineRuns.id, row.id));
    await engine.closeRoutineRun(
      ledger(),
      await agentRunRow(f, row.agentRunId),
      status === "silent" || status === "reported"
        ? { status: "done", text: "" }
        : { status: status as "canceled" | "superseded", code: status },
    );
  }
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(0);
});

test("manual failures keep their existing one notice per run", async () => {
  f = await setup();
  const routine = await weekly();
  await fail(routine.id, minutesFromNow(-120), "too_many_tool_calls", "manual");
  await fail(routine.id, minutesFromNow(-60), "too_many_tool_calls", "manual");
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(2);
});

test("each weekly slot that found no AI is told, also while a run waits for it", async () => {
  f = await setup();
  const routine = await weekly();
  await fail(routine.id, minutesFromNow(-120), "no_ai");
  await fail(routine.id, minutesFromNow(-60), "no_ai");
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(2);
});

test("a press skipped because the routine is at work keeps the notice, and the next press runs once", async () => {
  f = await setup();
  const routine = await weekly();
  const failed = await fail(routine.id, minutesFromNow(-60));
  const working = await fire(f, routine.id, minutesFromNow(-5), "schedule");
  await again(routine.id, failed.id);
  const manual = async () => (await f.db.select().from(schema.routineRuns)).filter((r) => r.trigger === "manual");
  await engine.executeRoutineRun(routineDeps(f), (await manual())[0]?.id ?? "");
  expect(await manual()).toMatchObject([{ status: "skipped", code: "previous_running" }]);
  expect((await notificationsOf(f, "routine_failed"))[0]?.doneAt).toBeNull();

  const run = await agentRunRow(f, working.agentRunId);
  await engine.closeRoutineRun(ledger(), run, { status: "canceled", code: "stopped" });
  await Promise.all([again(routine.id, failed.id), again(routine.id, failed.id)]);
  const queued = (await manual()).filter((r) => r.status === "queued");
  expect(queued).toHaveLength(1);
  await engine.executeRoutineRun(routineDeps(f), queued[0]?.id ?? "");
  expect((await routineRunRow(f, queued[0]?.id ?? "")).status).toBe("started");
  expect((await notificationsOf(f, "routine_failed"))[0]?.doneAt).not.toBeNull();
  await again(routine.id, failed.id);
  expect(await manual()).toHaveLength(2);
});

test("closing a run twice or concurrently and reaping twice leaves one notice with count one", async () => {
  f = await setup();
  const routine = await weekly();
  const row = await fire(f, routine.id, minutesFromNow(-60), "schedule");
  const run = await agentRunRow(f, row.agentRunId);
  await Promise.all(
    Array.from({ length: 3 }, () => engine.closeRoutineRun(ledger(), run, { status: "failed", code: "lost" })),
  );
  await engine.closeRoutineRun(ledger(), run, { status: "failed", code: "lost" });
  await engine.reapRoutineRuns(ledger());
  await engine.reapRoutineRuns(ledger());
  expect(await notificationsOf(f, "routine_failed")).toMatchObject([{ count: 1 }]);
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(1);
});

test("the reaper tells a stranded failed run once, and a second sweep does nothing", async () => {
  f = await setup();
  const routine = await weekly();
  const row = await fire(f, routine.id, minutesFromNow(-60), "schedule");
  await f.db
    .update(schema.agentRuns)
    .set({
      status: "failed",
      error: "provider_error: said@Claude: The service refused this model",
      updatedAt: minutesFromNow(-10),
    })
    .where(eq(schema.agentRuns.id, row.agentRunId ?? ""));
  expect(await engine.reapRoutineRuns(ledger())).toBe(1);
  expect(await engine.reapRoutineRuns(ledger())).toBe(0);
  expect(await notificationsOf(f, "routine_failed")).toMatchObject([
    {
      count: 1,
      source: { routineRunId: row.id },
      latest: { failure: { params: { detail: "The service refused this model" } } },
    },
  ]);
  expect(await notificationsOf(f, "routine_failed")).toHaveLength(1);
});

test("a firing that waited names its original slot, and CLI causes match its history", async () => {
  f = await setup();
  const routine = await weekly();
  const row = await fire(f, routine.id, minutesFromNow(-60), "schedule");
  const ranAt = minutesFromNow(-7 * 24 * 60).toISOString();
  await f.db
    .update(schema.routineRuns)
    .set({ event: { waitedSince: ranAt } })
    .where(eq(schema.routineRuns.id, row.id));
  const run = await agentRunRow(f, row.agentRunId);
  await f.db
    .update(schema.agentRuns)
    .set({ status: "failed", error: "cli_failed: Codex: The program exited" })
    .where(eq(schema.agentRuns.id, run.id));
  await engine.closeRoutineRun(ledger(), run, { status: "failed", code: "cli_failed" });
  const [notice] = await notificationsOf(f, "routine_failed");
  const history = await engine.listRoutineRuns(f.db, f.owner.id, f.org.id, routine.id);
  expect(notice?.latest.ranAt).toBe(ranAt);
  expect(notice?.latest.failure).toEqual({ code: history[0]?.code, params: history[0]?.codeParams });
  expect(notice?.latest.failure).toMatchObject({
    params: {
      brain: "Codex",
      detail: "The program exited",
      error: "cli_failed",
    },
  });
});
