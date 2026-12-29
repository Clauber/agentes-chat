import { expect, test } from "bun:test";
import { seedDm } from "../../../web/test/fake-api";
import { openChat } from "../chat";
import { ADA_ID, seedState, words } from "../render";

const ONLY_YOU = "Only you see this chat.";

test("an agent's chat with no messages yet says that only I see it, and a person's doesn't", async () => {
  const state = seedState();
  const ada = seedDm(state, { type: "agent", id: ADA_ID });
  const joao = seedDm(state, { type: "person", id: "u-joao" });
  await openChat({ state, channelId: ada });
  expect(words()).not.toContain(ONLY_YOU);
  state.messages = state.messages.filter((m) => m.channelId !== ada && m.channelId !== joao);
  await openChat({ state, channelId: joao });
  expect(words()).not.toContain(ONLY_YOU);
  await openChat({ state, channelId: ada });
  expect(words()).toContain(ONLY_YOU);
});
