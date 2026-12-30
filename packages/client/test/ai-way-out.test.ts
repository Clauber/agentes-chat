import { expect, test } from "bun:test";
import type { TFunction } from "i18next";
import type { AiStatus, OrgSummary } from "../src";
import { aiWayOut, askLabel, isAiFailure, isSideOffer, runNeedsAi } from "../src/lib/ai-way-out";

type Ai = AiStatus["agents"][number];
const org = { role: "member", permissions: [] } as unknown as OrgSummary;
const keys = { role: "member", permissions: ["manage_credentials"] } as unknown as OrgSummary;
const ai = (over: Partial<Ai> = {}): Ai => ({ agentId: "a-1", state: "ready", ...over });
const agent = { ownerUserId: "u-joao", canManage: false };
const joao = { id: "u-joao", owns: false };
const nina = { id: "u-nina", owns: false };
const signedOut = { accountId: "acc-1", label: "Claude", machineId: "m-1", ownerUserId: "u-joao" };

test("the one way out: another AI for who may change it, an AI for an agent with none, whom to ask for anyone else", () => {
  expect(aiWayOut(agent, ai(), joao, org)).toEqual({ to: "useAnother" });
  expect(aiWayOut({ ...agent, canManage: true }, ai(), nina, org)).toEqual({ to: "useAnother" });
  expect(aiWayOut(agent, ai(), { ...nina, owns: true }, org)).toEqual({ to: "useAnother" });
  expect(aiWayOut(agent, ai({ state: "no_ai" }), joao, org)).toEqual({ to: "connect" });
  expect(aiWayOut(agent, ai({ state: "no_ai" }), nina, org)).toEqual({ to: "ask" });
  expect(aiWayOut(agent, ai(), nina, org)).toEqual({ to: "ask" });
  // Whoever only keeps the keys brings one; anyone brings their own to the right hand.
  expect(aiWayOut(agent, ai(), nina, keys)).toEqual({ to: "connect" });
  expect(aiWayOut({ ownerUserId: null, builtin: "right_hand" }, ai(), nina, org)).toEqual({ to: "connect" });
});

test("another AI and the ask are side offers on a line; Connect and Sign in again are what the line is there for", () => {
  expect((["useAnother", "ask", "connect", "signInAgain"] as const).map(isSideOffer)).toEqual([
    true,
    true,
    false,
    false,
  ]);
});

test("an account that is only signed out is signed in again by whose it is; another account at work, or a hold, isn't", () => {
  const out = (over = {}) => ai({ state: "no_ai", signedOut: { ...signedOut, ...over } });
  expect(aiWayOut(agent, out(), joao, org)).toEqual({ to: "signInAgain", accountId: "acc-1" });
  expect(aiWayOut(agent, out(), nina, org)).toEqual({ to: "ask" });
  expect(aiWayOut(agent, out({ hold: {} }), joao, org)).toEqual({ to: "connect" });
  expect(aiWayOut(agent, { ...out({ via: "Work" }), state: "ready" }, joao, org)).toEqual({ to: "useAnother" });
});

test("a routine's run held or failed by its agent's AI needs it; one that found none is over once there is one", () => {
  const none = ai({ state: "no_ai" });
  for (const [status, code] of [
    ["waiting", "waiting_plan"],
    ["waiting", "waiting_ai"],
    ["failed", "provider_no_credit"],
    ["failed", "account_missing"],
    ["failed", "credential_revoked"],
  ] as const)
    expect([code, runNeedsAi({ status, code }, ai())]).toEqual([code, true]);
  for (const [status, code] of [
    ["failed", "no_ai"],
    ["queued", "waiting_ai_back"],
    ["missed", "ai_late"],
  ] as const)
    expect([code, runNeedsAi({ status, code }, none), runNeedsAi({ status, code }, ai())]).toEqual([code, true, false]);
  // The agent answered since: that key works again, or it thinks with another one.
  expect(runNeedsAi({ status: "failed", code: "provider_no_credit", aiBack: true }, ai())).toBe(false);
  // A routine never falls back on another brain: its own state for background work decides.
  expect(runNeedsAi({ status: "failed", code: "no_ai" }, ai({ background: "no_ai" }))).toBe(true);
  for (const [status, code] of [
    // Skipped or missed for its plan: that wait is over.
    ["skipped", "waiting_plan"],
    ["missed", "waiting_plan_late"],
    ["failed", "computer_failed"],
    ["failed", "stuck"],
    ["waiting", "waiting_budget"],
    ["reported", "provider_no_credit"],
    ["silent", null],
  ] as const)
    expect([code, runNeedsAi({ status, code }, none)]).toEqual([code, false]);
});

test("a failed answer is its AI's doing for a key, an account or none at all, with or without the run's prefix", () => {
  expect(["run.provider_invalid_key", "no_ai", "run.account_missing"].map(isAiFailure)).toEqual([true, true, true]);
  expect(["run.computer_failed", "run.model_unlisted", undefined].map(isAiFailure)).toEqual([false, false, false]);
});

test("the ask names the owner by first name or the role; with none, or one too long for a button, an admin", () => {
  const t = ((key: string, o?: { owner: string }) => (o ? `${key} ${o.owner}` : key)) as unknown as TFunction;
  expect(askLabel(t, {}, "João Lima")).toBe("agentPage.facts.ask João");
  expect(askLabel(t, { ownerRoleId: "r" }, "Customer care")).toBe("agentPage.facts.ask Customer care");
  expect(askLabel(t, { ownerRoleId: "r" }, "Customer success and onboarding, evening")).toBe("adminAsk.ask");
  expect(askLabel(t, {}, undefined)).toBe("adminAsk.ask");
});
