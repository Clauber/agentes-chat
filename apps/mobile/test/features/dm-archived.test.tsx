import { expect, test } from "bun:test";
import type { ApiClient } from "@agenteschat/client";
import { seedDm } from "../../../web/test/fake-api";
import { openChat } from "../chat";
import { ADA_ID, ORG_ID, on, press, pressable, seedState, until, words } from "../render";

const ARCHIVED = "This agent was archived.";

/** Ada's conversation, with what she said there, opened after she left the team. */
async function open(former: { canManage?: boolean } = {}) {
  const state = seedState();
  seedDm(state, { type: "agent", id: ADA_ID }, { body: "The report is ready." });
  await openChat({
    state,
    channelId: `dm-${ADA_ID}`,
    server: (a: ApiClient) => {
      void a.agents.archive(ORG_ID, ADA_ID);
      Object.assign(state.former?.[0] ?? {}, former);
    },
  });
  return state;
}
const field = () => on().queryByLabelText("Message Ada", { selector: "textarea" });

test("an archived agent's conversation stays to read, with that in the field's place and the way back", async () => {
  const state = await open();
  expect(words()).toContain("The report is ready.");
  expect(words()).toContain(ARCHIVED);
  expect(field()).toBeNull();
  await press("Restore");
  await until(() => expect(field()).not.toBeNull());
  expect(state.agents.some((a) => a.id === ADA_ID)).toBe(true);
  expect(words()).not.toContain(ARCHIVED);
});

test("who doesn't manage it reads that alone", async () => {
  await open({ canManage: false });
  expect(words()).toContain(ARCHIVED);
  expect(pressable("Restore")).toBeNull();
});
