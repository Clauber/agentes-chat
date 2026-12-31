import { expect, test } from "bun:test";
import { emailQuestion } from "../../../web/test/fakes/email-question";
import { notification } from "../../../web/test/fakes/notifications";
import { ADA_ID, press, seedState, show, words } from "../render";

const { QuestionScreen } = await import("../../src/features/activity/QuestionScreen");

const drawn = async (asked: Partial<Parameters<typeof emailQuestion>[0]> = {}) => {
  const at = { agentId: ADA_ID, channelId: `dm-${ADA_ID}`, createdAt: new Date().toISOString() };
  const actors = [{ type: "agent" as const, id: ADA_ID }];
  const { latest } = emailQuestion({ ...at, ...asked });
  const n = notification({
    ...{ id: "n-mail", kind: "agent_question", waiting: true, actors, latest },
    source: { channelId: at.channelId, questionId: "q-mail" },
  });
  await show(<QuestionScreen id="n-mail" />, { state: seedState({ notifications: [n] }) });
};

test("a question asked for an email, open from the inbox: who wrote it, the subject and the reason in its details", async () => {
  await drawn();
  expect(words()).toContain("Do we ship to Portugal, and how long does it take?");
  expect(words()).toContain("Rui Prado <rui.prado@example.net>");
  expect(words()).not.toMatch(/Shipping to Portugal|The wiki has the prices/);
  await press("See details");
  expect(words()).toContain("Shipping to Portugal");
  expect(words()).toContain("The wiki has the prices, but not where we deliver.");
});

test("with no subject and no reason there are no details to open", async () => {
  await drawn({ subject: "", why: "" });
  expect(words()).toContain("Rui Prado <rui.prado@example.net>");
  expect(words()).not.toContain("See details");
});
