import { expect, test } from "bun:test";
import type { AppNotification } from "@agenteschat/client";
import { ADA_ID, ATLAS_ID, controls, phone, press, seedState, show } from "../render";
import { notification } from "./fixtures";

const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");

const DAY = 86_400_000;
const from = (ms: number) => new Date(Date.now() + ms).toISOString();

/** The one row of an inbox that holds only this notice, as a screen reader says it. */
async function row(n: AppNotification) {
  const state = seedState();
  state.notifications = [n];
  await show(<ActivityScreen />, { state });
  return controls().find((name) => name.includes("Claude")) ?? controls().join(" | ");
}

test("a plan almost at its limit says when it resets, after the model it is of, and opens my AI accounts", async () => {
  const near = (latest: AppNotification["latest"]) =>
    notification({
      id: "near",
      kind: "plan_near_limit",
      actors: [],
      source: {},
      latest: { plan: "Claude Max", provider: "claude_code", percent: 90, window: "seven_day", ...latest },
    });
  expect(await row(near({ resetsAt: from(3 * DAY) }))).toMatch(
    /^Claude Max used 90% of its weekly limit, Resets .+ at .+, /,
  );
  expect(await row(near({ resetsAt: from(3 * DAY), window: "seven_day_opus" }))).toContain(", Opus · Resets ");
  expect(await row(near({ resetsAt: from(3 * DAY), window: "monthly" }))).toContain("90% of its monthly limit");
  // Once it has reset there is nothing more to say.
  expect(await row(near({ resetsAt: from(-DAY) }))).not.toContain("Resets");
  await press(/^Claude Max used/);
  expect(phone.opened).toEqual(["/ai-accounts"]);
});

const overBudget = notification({
  id: "dept",
  kind: "department_budget",
  actors: [],
  source: { label: "Engineering" },
  latest: { percent: 109, text: "Engineering used 109% of this month's budget." },
});

test("a department near its budget says which and how much, once, in the inbox", async () => {
  const said = await row(overBudget);
  expect(said.match(/Engineering used 109% of this month's budget/g)).toHaveLength(1);
  expect(said).not.toContain("Update the app");
});

test("routines that wait on one plan say how many and when it is back, while that is still ahead", async () => {
  const waiting = (count: number, resetsAt?: string) =>
    notification({
      id: "waits",
      kind: "routine_waiting_plan",
      actors: [{ type: "agent", id: ATLAS_ID }],
      count,
      source: { routineId: "r1", label: "Backup" },
      latest: { title: "Backup", plan: "Claude", ...(resetsAt ? { resetsAt } : {}) },
    });
  expect(await row(waiting(3, from(3 * DAY)))).toMatch(
    /^3 routines are waiting for Claude to come back .+ at .+, Backup, /,
  );
  for (const at of [undefined, from(-DAY)])
    expect(await row(waiting(1, at))).toContain("Routine waiting for the plan to reset");
});

test("an ask several people made names them all, whatever it is for", async () => {
  const joao = { type: "user" as const, id: "u-joao" };
  const walter = { type: "user" as const, id: "u-walter" };
  const ask = (reason: string, actors: AppNotification["actors"]) =>
    notification({
      id: "ask",
      kind: "admin_ask",
      actors,
      count: actors.length,
      source: { agentId: ADA_ID, label: "Ada" },
      latest: { reason, title: "GitHub" },
    });
  for (const reason of ["channel_agent", "webhook", "voice", "connector", "agent_ai"]) {
    for (const [actors, says] of [
      [[joao], / asks (you to|for) /],
      [[joao, walter], / and .+ ask (you to|for) /],
    ] as const) {
      const state = seedState();
      state.notifications = [ask(reason, [...actors])];
      await show(<ActivityScreen />, { state });
      expect(controls().join(" | ")).toMatch(says);
    }
  }
});

test("a department near its budget, or over it: one sentence, which opens the usage by department", async () => {
  const name = await row(
    notification({
      id: "budget",
      kind: "department_budget",
      actors: [],
      source: { label: "Claude desk" },
      latest: { text: "82%", percent: 82 },
    }),
  );
  expect(name).toMatch(/^Claude desk used 82% of this month's budget\., (?!Claude desk|82%)/);
  await press(/^Claude desk used/);
  expect(phone.opened).toEqual(["/usage?view=departments"]);
});
