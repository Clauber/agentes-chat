import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  addChannelMember,
  calendarRange,
  createChannel,
  createReminderFromApp,
  createRoutine,
  deleteRoutine,
  getRoutineView,
  listRoutineRuns,
  listRoutines,
  liveWork,
  NotFoundError,
  openDm,
  setRoutineActive,
  updateRoutine,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const deps = () => ({ db: f.db, pubsub: f.pubsub, context: f.context });
const HOUR = 3_600_000;
const daily = { type: "schedule" as const, phrase: "0 8 * * *" };

/** Two people who both talk to the same agent: the owner sets things up, Walter only looks. */
async function world() {
  f = await setup();
  const walter = await addMember(f.db, f.org.id, "member", "walter");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: walter.id });
  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "atlas", visibility: "private" });
  await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { agentId: f.agent.id });

  const reminder = await createReminderFromApp(deps(), f.owner.id, f.org.id, {
    channelId: dm.id,
    agentId: f.agent.id,
    at: new Date(Date.now() + 2 * HOUR),
    text: "Call the Northwind office",
  });
  const routine = async (name: string, target: Parameters<typeof createRoutine>[3]["target"]) =>
    createRoutine(deps(), f.owner.id, f.org.id, {
      agentId: f.agent.id,
      name,
      prompt: `Prompt of ${name}.`,
      target,
      trigger: daily,
    });
  const own = await routine("Water the plants", { type: "dm" });
  const closed = await routine("Atlas weekly numbers", { type: "channel", channelId: room.id });
  const open = await routine("Morning summary", { type: "channel", channelId: f.general.id });
  return { walter, dm, room, hidden: [reminder.id, own.id, closed.id], reminder, own, closed, open };
}

const listed = async (userId: string) => (await listRoutines(f.db, userId, f.org.id)).map((r) => r.id).sort();
const scheduled = async (userId: string) => {
  const from = new Date(Date.now() - HOUR).toISOString();
  const to = new Date(Date.now() + 48 * HOUR).toISOString();
  return JSON.stringify(await calendarRange({ db: f.db }, userId, f.org.id, from, to));
};

describe("a routine or reminder of a private conversation", () => {
  test("is unknown to another person who talks to the same agent: list, direct read, runs and calendar", async () => {
    const w = await world();
    expect(await listed(w.walter.id)).toEqual([w.open.id]);
    for (const id of w.hidden) {
      await expect(getRoutineView(f.db, w.walter.id, f.org.id, id)).rejects.toBeInstanceOf(NotFoundError);
      await expect(listRoutineRuns(f.db, w.walter.id, f.org.id, id)).rejects.toBeInstanceOf(NotFoundError);
    }
    const calendar = await scheduled(w.walter.id);
    expect(calendar).toContain("Morning summary");
    for (const name of ["Call the Northwind office", "Water the plants", "Atlas weekly numbers"])
      expect(calendar).not.toContain(name);

    // Who set them up still sees all of them.
    expect(await listed(f.owner.id)).toEqual([...w.hidden, w.open.id].sort());
    const own = await scheduled(f.owner.id);
    for (const name of ["Call the Northwind office", "Water the plants", "Atlas weekly numbers"])
      expect(own).toContain(name);
  });

  test("a private channel's shows to who joins it; a direct conversation's still doesn't", async () => {
    const w = await world();
    await addChannelMember(f.db, f.owner.id, f.org.id, w.room.id, { userId: w.walter.id });
    expect(await listed(w.walter.id)).toEqual([w.closed.id, w.open.id].sort());
  });

  test("can't be turned on or off, changed or deleted by another member", async () => {
    const w = await world();
    for (const id of w.hidden) {
      await expect(setRoutineActive(deps(), w.walter.id, f.org.id, id, false)).rejects.toThrow();
      await expect(updateRoutine(deps(), w.walter.id, f.org.id, id, { name: "Mine now" })).rejects.toThrow();
      await expect(deleteRoutine(deps(), w.walter.id, f.org.id, id)).rejects.toThrow();
    }
    const rows = await f.db.select().from(schema.routines).where(eq(schema.routines.orgId, f.org.id));
    expect(rows.filter((r) => r.active && !r.deletedAt)).toHaveLength(4);
    expect(rows.map((r) => r.name)).not.toContain("Mine now");
  });

  test("its running work isn't named to who can't know of it", async () => {
    const w = await world();
    const running = async (routineId: string) => {
      const [run] = await f.db
        .insert(schema.agentRuns)
        .values({
          orgId: f.org.id,
          agentId: f.agent.id,
          channelId: w.dm.id,
          threadRootId: crypto.randomUUID(),
          triggerMessageId: crypto.randomUUID(),
          trigger: "mention",
          hop: 0,
          status: "running",
          background: true,
          startedAt: new Date(),
        })
        .returning();
      await f.db.insert(schema.routineRuns).values({
        orgId: f.org.id,
        routineId,
        agentRunId: run?.id,
        at: new Date(),
        trigger: "schedule",
        status: "running",
      });
    };
    await running(w.own.id);
    const names = async (userId: string) => JSON.stringify(await liveWork(f.db, f.org.id, userId));
    expect(await names(f.owner.id)).toContain("Water the plants");
    expect(await names(w.walter.id)).not.toContain("Water the plants");
  });
});
