import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import { systemText } from "@agenteschat/providers";
import { buildRunContext, ensureRightHand, insertMessage, openPersonAgentDm, RIGHT_HAND, thisTurnText } from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/** What agents read of a full disk (ADR 0115, addendum of 2026-12-29). */

let f: Fixture;
let machineId: string;
const ACCESS = {
  folders: [],
  tools: { claude: true, codex: true, commands: true, browser: true, desktop: true, terminal: true },
};
type Load = NonNullable<typeof schema.machines.$inferSelect.load>;

const machine = (set: Partial<typeof schema.machines.$inferInsert>) =>
  f.db.update(schema.machines).set(set).where(eq(schema.machines.id, machineId));

const disk = (over: Partial<Load> = {}) =>
  machine({
    load: {
      loadAvg: 0,
      loadPeak: 0,
      memoryAvg: 0,
      memoryPeak: 0,
      hours: 1,
      diskUse: 0.92,
      diskFreeGb: 30,
      diskGb: 400,
      at: new Date().toISOString(),
      ...over,
    },
  });

const agentRow = async (id: string) => {
  const [row] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, id));
  if (!row) throw new Error("no agent");
  return row;
};

/** What a turn of `agentId` reads, on `userId`'s message in their DM with it or in `channelId`. */
async function reads(
  agentId: string,
  userId: string,
  more: { channelId?: string; background?: boolean; routine?: boolean } = {},
) {
  const channelId = more.channelId ?? (await openPersonAgentDm(f.db, f.org.id, userId, agentId)).id;
  const trigger = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "person", userId },
    body: "Run the tests again, please",
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId,
      channelId,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "mention",
      hop: 1,
      stretchId: trigger.id,
      background: more.background ?? false,
    })
    .returning();
  if (!run) throw new Error("no run");
  const { system } = await buildRunContext(f.db, run, await agentRow(agentId), {
    maxMessages: 10,
    toolsAvailable: true,
    routine: more.routine,
  });
  const all = systemText(system);
  return {
    all,
    /** The blocks outside "# This turn": the cached text. */
    settled: systemText(system.filter((b) => !(b as { turn?: boolean }).turn)),
    block:
      /(#+ Disk of|If asked to free up space on) [\s\S]*?(?=\n\n#|$)/.exec(
        thisTurnText(system, new Date(), { found: true }),
      )?.[0] ?? "",
  };
}

const SUGGESTS = "This once, you may raise it.";
const QUIET = "Don't bring the disk up";
const FIGURES = /\d+(%| GB (free|when))/;
const LOOK = "look at the sizes of your own folders";
const YES = "Clear only what the person agreed to, and only what is yours";
const VOLUMES = "never open one to look: looking can delete it.";
const HABIT = "when a task is over delete the copies, builds and downloads you made only to do it";

describe("what agents read of their computer's disk", () => {
  let small: string;
  beforeEach(async () => {
    f = await setup({ machines: true });
    ({ machineId } = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { name: "Build box" }));
    await machine({ kind: "host", executors: { mode: "system" }, access: ACCESS as never });
    const [added] = await f.db
      .insert(schema.agents)
      .values({ ...(await agentRow(f.agent.id)), id: undefined, name: "Small", handle: "small" })
      .returning();
    small = added?.id as string;
    await f.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.orgId, f.org.id));
    await disk({ diskAgents: { [f.agent.id]: 120, [small]: 19 } });
  });
  afterEach(() => f.close());

  test("under the line nothing is added, and the cached text is the same on both sides of it", async () => {
    await disk({ diskUse: 0.84, diskAgents: { [f.agent.id]: 120 } });
    const under = await reads(f.agent.id, f.owner.id);
    expect(under.block).toBe("");
    expect(under.settled).toContain(HABIT);
    await disk({ diskAgents: { [f.agent.id]: 120 } });
    const past = await reads(f.agent.id, f.owner.id);
    expect(past.block).toContain("It is 92% full, 30 GB free. Your home there held 120 GB");
    expect(past.settled).toBe(under.settled);
  });

  test("one suggestion for the whole computer, by the agent that keeps the most, and what a yes means", async () => {
    const first = (await reads(f.agent.id, f.owner.id)).block;
    for (const said of [SUGGESTS, LOOK, YES, VOLUMES]) expect(first).toContain(said);
    expect(first).not.toContain(QUIET);
    const again = (await reads(f.agent.id, f.owner.id)).block;
    for (const said of [QUIET, YES, VOLUMES]) expect(again).toContain(said);
    expect(again).not.toContain(SUGGESTS);
    // Nobody holds enough for a clean-up to help: no suggestion.
    await disk({ diskAgents: { [f.agent.id]: 19 } });
    expect((await reads(f.agent.id, f.owner.id)).block).not.toContain(SUGGESTS);
  });

  test("of two runs at once, one takes the suggestion", async () => {
    const both = await Promise.all([reads(f.agent.id, f.owner.id), reads(f.agent.id, f.owner.id)]);
    expect(both.filter((r) => r.block.includes(SUGGESTS))).toHaveLength(1);
  });

  test("figures and the suggestion only in the DM of someone who may decide, who just wrote there", async () => {
    const quiet = async (r: ReturnType<typeof reads>) => {
      const { block } = await r;
      expect(block).toStartWith('If asked to free up space on "Build box", or told yes to it: never touch');
      expect(block).not.toMatch(FIGURES);
      expect(block).not.toContain(SUGGESTS);
    };
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await f.db.update(schema.agents).set({ ownerUserId: f.owner.id }).where(eq(schema.agents.id, f.agent.id));
    await quiet(reads(f.agent.id, bia.id));
    await quiet(reads(f.agent.id, f.owner.id, { channelId: f.general.id }));
    await quiet(reads(f.agent.id, f.owner.id, { background: true }));
    await quiet(reads(f.agent.id, f.owner.id, { routine: true }));
    // Only the agent that keeps the most suggests; another one asked by who may decide still knows what a yes means.
    await disk({ diskAgents: { [f.agent.id]: 90, [small]: 100 } });
    const other = (await reads(f.agent.id, f.owner.id)).block;
    expect(other).toContain(YES);
    expect(other).not.toMatch(FIGURES);
    expect(other).not.toContain(SUGGESTS);
    // The agent's own owner may decide, whatever their role.
    await disk({ diskAgents: { [f.agent.id]: 120 } });
    await f.db.update(schema.agents).set({ ownerUserId: bia.id }).where(eq(schema.agents.id, f.agent.id));
    expect((await reads(f.agent.id, bia.id)).block).toContain(SUGGESTS);
  });

  test("where every command asks a person: no tidying, and a suggestion that runs nothing", async () => {
    await f.db.insert(schema.orgSandboxSettings).values({ orgId: f.org.id, requireApproval: true });
    const dm = await reads(f.agent.id, f.owner.id);
    expect(dm.block).toContain(SUGGESTS);
    expect(dm.block).not.toContain(LOOK);
    expect(dm.all).toContain("Check the free space before putting more than 1 GB there.");
    expect(dm.all).not.toContain(HABIT);
    await f.db.delete(schema.orgSandboxSettings);
    await f.db.update(schema.agents).set({ approvalsLevel: "always" }).where(eq(schema.agents.id, f.agent.id));
    expect((await reads(f.agent.id, f.owner.id)).all).not.toContain(HABIT);
  });

  test("a measure of over a day ago says nothing, and spends no suggestion", async () => {
    const at = new Date(Date.now() - 25 * 3600_000).toISOString();
    await disk({ at, diskAgents: { [f.agent.id]: 120 } });
    expect((await reads(f.agent.id, f.owner.id)).block).toBe("");
    await disk({ diskAgents: { [f.agent.id]: 120 } });
    expect((await reads(f.agent.id, f.owner.id)).block).toContain(SUGGESTS);
  });

  test("once suggested, the rules stay under the line and with an old measure: the yes may come then", async () => {
    await ensureRightHand(f.db, f.org.id);
    const [lodi] = await f.db.select().from(schema.agents).where(eq(schema.agents.builtin, RIGHT_HAND));
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const diskAsked = new Date().toISOString();
    const at = new Date(Date.now() - 25 * 3600_000).toISOString();
    const diskAgents = { [f.agent.id]: 120 };
    for (const now of [{ diskUse: 0.84 }, { at }]) {
      await disk({ ...now, diskAgents, diskAsked });
      for (const id of [f.agent.id, lodi?.id as string]) {
        const { block } = await reads(id, f.owner.id);
        expect(block).toContain(YES);
        expect(block).toContain(VOLUMES);
        expect(block).not.toContain(SUGGESTS);
        if ("at" in now) expect(block).not.toMatch(/\d+(%| GB)/);
      }
      const { block } = await reads(f.agent.id, bia.id);
      expect(block).toContain(VOLUMES);
      expect(block).not.toContain(YES);
    }
  });

  test("a person's own computer: the standing sentence, never its state", async () => {
    await machine({ kind: "connected", executors: {} });
    const own = await reads(f.agent.id, f.owner.id);
    expect(own.block).toBe("");
    expect(own.all).toContain(HABIT);
  });

  test("the right hand: who keeps the most and whom to ask, only for someone who sees that disk", async () => {
    await ensureRightHand(f.db, f.org.id);
    const [lodi] = await f.db
      .select()
      .from(schema.agents)
      .where(and(eq(schema.agents.orgId, f.org.id), eq(schema.agents.builtin, RIGHT_HAND)));
    if (!lodi) throw new Error("no right hand");
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    expect((await reads(lodi.id, bia.id)).block).toBe("");
    expect((await reads(lodi.id, f.owner.id, { channelId: f.general.id })).block).toBe("");
    // With the workspace's commands off nobody there can clear anything: nothing said, no suggestion spent.
    await f.db.insert(schema.orgSandboxSettings).values({ orgId: f.org.id, enabled: false });
    expect((await reads(lodi.id, f.owner.id)).block).toBe("");
    await f.db.delete(schema.orgSandboxSettings);
    const handle = (await agentRow(f.agent.id)).handle;
    const first = (await reads(lodi.id, f.owner.id)).block;
    expect(first).toContain(`The agents keeping the most: @${handle} 120 GB.`);
    expect(first).toContain("tell_agent");
    expect(first).toContain(SUGGESTS);
    expect(first).toContain(YES);
    expect((await reads(lodi.id, f.owner.id)).block).toContain(QUIET);
    expect((await reads(f.agent.id, f.owner.id)).block).toContain(QUIET);
    // Nobody to name (every agent one user there, or none holds much): only the total, and only a list asked of them.
    await disk({ diskAgents: { [small]: 5 } });
    const few = (await reads(lodi.id, f.owner.id)).block;
    await machine({ executors: {} });
    await disk();
    const total = (await reads(lodi.id, f.owner.id)).block;
    for (const block of [few, total]) {
      expect(block).toContain("It is 92% full, 30 GB free. When this person asks to free up space, ask the agents");
      expect(block).toContain("deleting nothing");
      expect(block).toContain(YES);
      expect(block).not.toContain("only its own files");
      expect(block).toContain(SUGGESTS);
      expect(block).not.toContain("which agent keeps the most");
    }
  });
});
