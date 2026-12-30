import { expect, test } from "bun:test";
import type { Message } from "@agenteschat/client";
import {
  ATLAS_ID,
  asked,
  controls,
  GENERAL_ID,
  meWithRole,
  phone,
  press,
  pressable,
  seedState,
  show,
  words,
} from "../render";

const { UsagePauseCard, UsageWaitCancel } = await import("../../src/features/ai/UsagePauseCard");

const waiting = {
  id: "m-wait",
  channelId: GENERAL_ID,
  threadId: null,
  author: { type: "agent", id: ATLAS_ID },
  body: "",
  meta: { bodyCode: "plan_limit_wait", usageWait: { runId: "r1" } },
  createdAt: "2026-10-01T00:00:00Z",
} as unknown as Message;

test("an agent that waits for its plan's limit has another AI in sight for who may change it, its owner to ask for anyone else", async () => {
  await show(<UsageWaitCancel message={waiting} />);
  expect(controls()).toEqual(["Use another AI", "More options"]);
  await press("Use another AI");
  expect(phone.opened).toEqual([`/agent-ai/${ATLAS_ID}`]);
  await press("More options");
  expect(controls().slice(0, 2)).toEqual(["Try now", "Connect an AI"]);

  const state = seedState();
  for (const a of state.agents) a.ownerUserId = "u-joao";
  meWithRole(state, []);
  await show(<UsageWaitCancel message={waiting} />, { state });
  expect(controls()).not.toContain("Use another AI");
  await press("Ask João");
  expect(asked(state, "notifications.askAdmins").map((args) => args[1])).toEqual([
    { what: "agent_ai", agentId: ATLAS_ID },
  ]);
});

test("whoever holds the role that answers for the agent decides as their owner does", async () => {
  const state = seedState();
  meWithRole(state, []);
  for (const a of state.agents) Object.assign(a, { ownerUserId: null, ownerRoleId: "role-makers" });
  const with_ = (meta: object) => ({ ...waiting, meta }) as unknown as Message;
  await show(<UsageWaitCancel message={waiting} />, { state });
  expect(controls()).toContain("Use another AI");

  const closed = { reason: "solved", at: new Date().toISOString(), askers: ["u-joao"] };
  await show(<UsageWaitCancel message={with_({ usageWait: { runId: "r1", closed } })} />, { state });
  expect(pressable("Answer anyway")).not.toBeNull();

  const card = { kind: "usage_paused", agentId: ATLAS_ID, percent: 96, runId: "r1", plan: "Claude" };
  await show(<UsagePauseCard message={with_({ actionCard: card })} />, { state });
  expect(pressable("Continue now")).not.toBeNull();
});

test("long work paused near its plan's limit: another AI behind Continue, its owner to ask for who may not continue it", async () => {
  const pause = (over: object = {}) => {
    const card = { kind: "usage_paused", agentId: ATLAS_ID, percent: 96, runId: "r1", plan: "Claude", ...over };
    return <UsagePauseCard message={{ ...waiting, meta: { actionCard: card } } as unknown as Message} />;
  };
  await show(pause());
  await press("More options");
  expect(controls().slice(0, 2)).toEqual(["Use another AI", "Don't run it"]);
  await show(pause({ source: "budget" }));
  await press("More options");
  expect(controls()).not.toContain("Use another AI");

  const state = seedState();
  for (const a of state.agents) a.ownerUserId = "u-joao";
  meWithRole(state, []);
  await show(pause(), { state });
  expect(controls()).toEqual(["Ask João"]);
  expect(words()).not.toContain("can continue now");
  await press("Ask João");
  expect(controls()).toEqual(["Ask João (off)"]);
  expect(asked(state, "notifications.askAdmins")).toHaveLength(1);
  await show(pause({ source: "budget" }), { state });
  expect(controls()).toEqual([]);
  expect(words()).toContain("can continue now");
});
