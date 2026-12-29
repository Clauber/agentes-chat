import { expect, test } from "bun:test";
import type { AppNotification } from "@agenteschat/client";
import { ATLAS_ID, controls, phone, press, seedState, show } from "../render";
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
