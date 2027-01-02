import { describe, expect, test } from "bun:test";
import type { Agent, OrgSummary } from "@agenteschat/client";
import { agentLayout } from "../../src/agent/poses";
import { BODY, bodyBox, bodyMode, doorsOf, ROOM, ROOM_TOP, SHRINKS, TAKES } from "../../src/features/agents/page/head";
import { standing } from "../../src/features/shared/sky-head";

describe("the agent at the head of its page", () => {
  const up = (y: number) => standing(y, SHRINKS, false);

  test("it shrinks onto its name as the page goes up, and is gone by the time the bar says who", () => {
    expect(up(0)).toEqual({ scale: 1, opacity: 1 });
    const way = Array.from({ length: TAKES + 1 }, (_, y) => up(y));
    for (const [y, now] of way.entries()) {
      const before = way[y - 1] ?? now;
      expect(now.scale).toBeLessThanOrEqual(before.scale);
      expect(now.opacity).toBeLessThanOrEqual(before.opacity);
    }
    expect(up(TAKES).opacity).toBe(0);
    // It leaves in the bar, where its small face comes: from there on, the bar's own 44 points hold it.
    const feet = ROOM_TOP + ROOM - TAKES;
    expect(feet).toBeLessThan(0);
    expect(feet - bodyBox(BODY, true) * up(TAKES).scale).toBeGreaterThanOrEqual(-44);
  });

  test("a pull makes it a little larger and no more than that", () => {
    expect(up(-60).scale).toBeGreaterThan(1);
    expect(up(-4000)).toEqual({ scale: up(-120).scale, opacity: 1 });
  });

  test("with reduced motion it only fades", () => {
    for (const y of [-80, 0, 90, TAKES])
      expect(standing(y, SHRINKS, true)).toEqual({ scale: 1, opacity: up(y).opacity });
  });

  test("every agent has the same body, whatever it wears", () => {
    const body = (dressed: boolean) => agentLayout(bodyBox(BODY, dressed), dressed).inner;
    expect(Math.abs(body(true) - body(false))).toBeLessThan(1.5);
  });

  test("one at work or asleep shows its own eyes while its looks are tried on it", () => {
    const how = { trying: false, busy: true, out: true };
    expect([bodyMode(how), bodyMode({ ...how, busy: false })]).toEqual(["run", "sleep"]);
    expect([bodyMode({ ...how, trying: true }), bodyMode({ trying: true, busy: false, out: true })]).toEqual([
      "idle",
      "idle",
    ]);
  });
});

describe("what one can start with an agent", () => {
  const org = { id: "o", role: "member", permissions: ["dm_agents", "post"] } as unknown as OrgSummary;
  const agent = { id: "a", canTalk: true, canManageRoutines: true } as Agent;
  const doors = (over: Partial<Agent> = {}, where: OrgSummary = org, calls = true) =>
    doorsOf(where, { ...agent, ...over }, calls);

  test("a conversation, a call, a task and a routine, each only where this person may", () => {
    expect(doors()).toEqual(["chat", "call", "task", "routine"]);
    expect(doors({}, org, false)).toEqual(["chat", "task", "routine"]);
    expect(doors({ canManageRoutines: false })).toEqual(["chat", "call", "task"]);
    // My roles write to no agent in private: what isn't said there stays.
    expect(doors({}, { ...org, permissions: ["post"] } as unknown as OrgSummary)).toEqual(["task", "routine"]);
  });

  test("no call with one that thinks in its own program: it answers in writing only", () => {
    expect(doors({ external: true })).toEqual(["chat", "task", "routine"]);
  });

  test("nothing with one that doesn't answer me, by its audience or by its plan, nor before it is known", () => {
    expect(doors({ canTalk: false, canManage: true })).toEqual([]);
    expect(doors({ brain: { planOwnerOnly: { ownerUserId: "u-2" } } as unknown as Agent["brain"] })).toEqual([]);
    expect(doorsOf(org, undefined, true)).toEqual([]);
  });
});
