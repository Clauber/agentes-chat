import { afterEach, describe, expect, test } from "bun:test";
import { type ApiClient, keys, type Message } from "@agenteschat/client";
import { holdMessage, openChat } from "../chat";
import {
  asked,
  controls,
  type FakeState,
  GENERAL_ID,
  press,
  seedState,
  settle,
  show,
  tell,
  until,
  words,
} from "../render";

const { Platform } = await import("react-native");
const { NoAiCard } = await import("../../src/features/ai/NoAiCard");
const { HoldMenu } = await import("../../src/features/chat/hold/HoldMenu");
const { endOnboarding, onboardingNow, openOnboarding } = await import("../../src/features/onboarding/draft");
const { OnboardingPage } = await import("../../src/features/onboarding/OnboardingFlow");

const { OS } = Platform;
const on = (os: "ios" | "android") => Object.assign(Platform, { OS: os });
afterEach(() => {
  Object.assign(Platform, { OS });
  const open = onboardingNow();
  if (open) endOnboarding(open.id);
});

const EMAIL = "The plan's details come by email.";
const WEB = "Choose one on the web, at agentes.chat.";
const ADMIN = "I'll answer here once an admin sorts out the agentes.chat plan.";

/** The workspace on a billing hold, `role` its reader's. */
function held(role: "owner" | "member", reason = "payment"): FakeState {
  const state = seedState();
  const org = state.me?.organizations[0];
  if (org) Object.assign(org, { role, standing: { state: "hold", reason } });
  return state;
}
const agentId = seedState().agents[0]?.id ?? "";
const kept: Message = {
  id: "m-kept",
  channelId: GENERAL_ID,
  threadId: null,
  author: { type: "agent", id: agentId },
  body: "",
  mentionedAgentIds: [],
  agentRunId: "r-kept",
  meta: { bodyCode: "no_ai", noAi: { agentId, forUserId: "u-walter", reason: "plan_hold", intent: "task" } },
  createdAt: new Date().toISOString(),
};

describe("a message kept for after the plan says what comes next to its reader", () => {
  const server = (api: ApiClient) => {
    const { computerSetup } = api.machines;
    api.machines.computerSetup = async (orgId) => ({ ...(await computerSetup(orgId)), mode: "external" });
  };
  const said = async (state: FakeState) => {
    await show(<NoAiCard message={kept} />, { state, server });
    return words();
  };

  test("an owner on an iPhone is told their email has it, never to wait for an admin nor where to pay", async () => {
    on("ios");
    const first = await said(held("owner"));
    expect(first).toContain(`I'll answer here once the workspace has an agentes.chat plan. ${EMAIL}`);
    expect(first).not.toContain(ADMIN);
    expect(first).not.toContain(WEB);
    // Past the first plan no email is promised, and there is still nobody else to wait for.
    const ended = await said(held("owner", "ended"));
    expect(ended).toContain("I'll answer here once the workspace subscribes to agentes.chat again.");
    expect(ended).not.toContain(EMAIL);
    expect(ended).not.toContain(ADMIN);
  });

  test("on Android an owner reads where, and a member anywhere reads who can", async () => {
    on("android");
    expect(await said(held("owner"))).toContain(WEB);
    expect(await said(held("member"))).toContain(ADMIN);
    on("ios");
    expect(await said(held("member"))).toContain(ADMIN);
  });

  test("said once in the conversation, on the card, with its own words still there to select", async () => {
    const state = held("owner");
    state.messages = [{ ...kept, body: "Kept." }];
    await openChat({ state, server, over: <HoldMenu />, channelId: GENERAL_ID });
    expect(words().match(/I kept your message/g)).toHaveLength(1);
    await holdMessage("I kept your message");
    await press("Select text");
    await until(() => expect(words()).toContain("an agentes.chat plan and an AI connected."));
  });
});

test("a kept message is never a name with nothing under it: while the AI's state can't be read it says so alone", async () => {
  const state = seedState();
  state.messages = [{ ...kept, body: "Kept." }];
  const server = (api: ApiClient) => {
    api.agents.aiStatus = () => Promise.reject(new Error("offline"));
  };
  await openChat({ state, server, channelId: GENERAL_ID });
  expect(words()).toContain("I kept your message");
  expect(words()).not.toContain("Plan active");
});

test("told to answer, the agent is answering until it has, and only then is done", async () => {
  const state = seedState();
  state.aiStatus = { any: true, agents: [{ agentId, state: "ready" }] };
  const asks: Message = {
    ...kept,
    id: "m-noai",
    meta: { bodyCode: "no_ai", noAi: { agentId, forUserId: "u-walter", reason: "no_ai", intent: "task" } },
    createdAt: new Date(Date.now() - 1000).toISOString(),
  };
  // It said something else since the card: that is not its answer.
  const later = { ...asks, id: "m-later", body: "On Friday.", meta: undefined };
  later.createdAt = new Date(Date.now() - 500).toISOString();
  state.messages = [asks, later];
  const { client, org } = await show(<NoAiCard message={asks} />, { state });
  client.setQueryData(keys.messages(org, GENERAL_ID), [...state.messages]);
  await press("Answer now");
  expect(words()).toContain("is answering…");
  const answer: Message = {
    ...kept,
    id: "m-answer",
    body: "Three.",
    meta: undefined,
    createdAt: new Date(Date.now() + 1000).toISOString(),
  };
  state.messages.push(answer);
  await tell(() => void client.invalidateQueries());
  await settle();
  expect(words()).not.toContain("is answering…");
  expect(words()).toContain("has an AI now");
  expect(controls()).toEqual([]);
});

describe("the first run's plan step", () => {
  /** A workspace waiting for its first plan, its agent met: the plan is the step left. */
  const settingUp = () => {
    const state = seedState();
    state.authConfig = { billingUrl: "https://billing.example.com" };
    state.me?.organizations.push({
      id: "org-new",
      name: "Bakery",
      role: "owner",
      onboarding: { step: "agents", generalChannelId: GENERAL_ID },
      standing: { state: "hold", reason: "payment" },
    });
    return state;
  };
  const enter = async () => {
    openOnboarding({ another: "Acme", leave: null });
    const { state } = await show(<OnboardingPage step="plan" />, { state: settingUp() });
    await settle(10);
    const note = words();
    await press("Go to the workspace");
    await settle(10);
    return { note, saved: asked(state, "orgs.saveOnboarding").at(-1) };
  };

  test("on an iPhone it says the email has the rest, and has it sent as the workspace opens", async () => {
    on("ios");
    const { note, saved } = await enter();
    expect(note).toContain(EMAIL);
    expect(note).not.toContain(WEB);
    expect(saved).toEqual(["org-new", { finished: true, planByEmail: true }]);
  });

  test("on Android it says where, and the email keeps its hour", async () => {
    on("android");
    const { note, saved } = await enter();
    expect(note).toContain(WEB);
    expect(saved).toEqual(["org-new", { finished: true }]);
  });
});
