import { expect, test } from "bun:test";
import type { Agent } from "@agenteschat/client";
import { ATLAS_ID, LODI_ID, seedDm, withRightHand } from "../../../web/test/fake-api";
import { controls, meWithRole, seedState, show } from "../render";

const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");

test("the right hand's field is on Chats for who may talk to it, not for who only edits it", async () => {
  for (const [over, there] of [
    [{}, true],
    [
      {
        ownerUserId: "u-joao",
        audience: { mode: "owner", userIds: [] },
        editors: { userIds: ["u-walter"], roleIds: [] },
      },
      false,
    ],
  ] satisfies [Partial<Agent>, boolean][]) {
    const state = withRightHand(seedState(), over);
    // A conversation from before, which would hold the field open.
    seedDm(state, { type: "agent", id: LODI_ID });
    meWithRole(state, []);
    await show(<ChatsScreen />, { state });
    expect(controls().includes("Message Lodi")).toBe(there);
  }
});

test("a colleague's unread report in its conversation shows in the field, under the colleague's name", async () => {
  const state = withRightHand(seedState());
  const dm = seedDm(state, { type: "agent", id: LODI_ID }, { unread: 1, body: "Asked Atlas." });
  await show(<ChatsScreen />, { state });
  expect(controls()).toContain("Lodi: Asked Atlas.");
  state.messages.push({
    id: "m-report",
    channelId: dm,
    threadId: null,
    author: { type: "agent", id: ATLAS_ID },
    body: "All 12 orders left.",
    mentionedAgentIds: [],
    agentRunId: "run-atlas",
    meta: { handedReport: { fromMessageId: "x" } },
    createdAt: new Date().toISOString(),
  });
  await show(<ChatsScreen />, { state });
  expect(controls()).toContain("Atlas: All 12 orders left.");
});
