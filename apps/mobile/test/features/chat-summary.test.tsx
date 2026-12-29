import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { seedDm } from "../../../web/test/fake-api";
import { draft, openChat, pass, say } from "../chat";
import {
  ADA_ID,
  asked,
  ENG_ID,
  type FakeState,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  type,
  words,
} from "../render";

const { currentComposerRequest, takeComposerRequest } = await import("../../src/features/chat/composer-request");

const FIELD = /^(Message|Reply)/;
const QUESTION = "Sum up the chat for me: what happened while I was away?";
const noKey = (agentId: string | null) =>
  new ApiError(409, "summary.no_model", "This workspace has no API key a summary can use", { agentId });
const older = new ApiError(404, "not_found", "Not found");

async function sumUp(state: FakeState, props: Parameters<typeof openChat>[0] = {}) {
  await openChat({ state, ...props });
  await press("Attach and more");
  await pass();
  await press("Sum up the chat");
  await pass();
}
const withSummary = (summary: FakeState["summary"]) => seedState({ summary });

describe("Sum up the chat", () => {
  test("shows the summary to whoever asked, from the agent that wrote it, and posts nothing", async () => {
    const state = withSummary({ text: "The login fix **shipped**.", agentId: ADA_ID });
    await sumUp(state);
    expect(words()).toContain("Ada summed up the chat");
    expect(words()).toContain("Only you see this.");
    expect(words()).toContain("The login fix shipped.");
    expect(asked(state, "chat.summary")).toEqual([[ORG_ID, ENG_ID, undefined]]);
    expect(asked(state, "chat.post")).toEqual([]);
  });

  test("/summary in a thread asks for that thread alone", async () => {
    const state = withSummary({ text: "Two replies.", agentId: null });
    await openChat({ state, threadId: "m-1" });
    await say("/summary");
    expect(words()).toContain("Two replies.");
    expect(asked(state, "chat.summary")).toEqual([[ORG_ID, ENG_ID, "m-1"]]);
    expect(asked(state, "chat.post")).toEqual([]);
  });

  test("a failure says why and asks again by hand; nothing to sum up has no way to ask again", async () => {
    const state = withSummary(new ApiError(429, "rate_limited", "Slow down"));
    await sumUp(state);
    expect(asked(state, "chat.summary")).toHaveLength(1);
    state.summary = new ApiError(409, "summary.nothing", "There is nothing to sum up here");
    await press("Try again");
    await pass();
    expect(asked(state, "chat.summary")).toHaveLength(2);
    expect(words()).toContain("There's nothing to sum up here.");
    expect(pressable("Try again")).toBeNull();
  });

  for (const [what, refusal] of [
    ["with no key a summary can use", noKey(ADA_ID)],
    ["on a server from before this", older],
  ] as const)
    test(`${what}, the agent is asked in their own chat, and nothing is sent`, async () => {
      const state = withSummary(refusal);
      const dm = seedDm(state, { type: "agent", id: ADA_ID });
      await sumUp(state);
      await press("Ask Ada");
      await pass();
      const request = currentComposerRequest();
      expect(request).toMatchObject({ channelId: dm, text: `${QUESTION} #eng` });
      if (request) takeComposerRequest(request.at);
      expect(phone.opened).toContainEqual(expect.stringContaining(dm));
      // The sheet is gone, and the conversation it was asked in is still there to go back to.
      expect(pressable("Ask Ada")).toBeNull();
      expect(phone.back).toBe(0);
      expect(asked(state, "chat.post")).toEqual([]);
    });

  test("in the agent's own chat the question waits in this field", async () => {
    const state = withSummary(noKey(ADA_ID));
    const dm = seedDm(state, { type: "agent", id: ADA_ID });
    await sumUp(state, { channelId: dm });
    await press("Ask Ada");
    await pass();
    expect(draft()).toBe(QUESTION);
    expect(asked(state, "chat.post")).toEqual([]);
  });

  test("words already in that field stay, under the question", async () => {
    const state = withSummary(noKey(ADA_ID));
    const dm = seedDm(state, { type: "agent", id: ADA_ID });
    await openChat({ state, channelId: dm });
    await type(FIELD, "and the invoice");
    await press("Attach and more");
    await pass();
    await press("Sum up the chat");
    await pass();
    await press("Ask Ada");
    await pass();
    expect(draft()).toBe(`${QUESTION}\n\nand the invoice`);
  });

  test("words that came back to that field before don't come again with it", async () => {
    const state = withSummary(noKey(ADA_ID));
    const dm = seedDm(state, { type: "agent", id: ADA_ID });
    await openChat({ state, channelId: dm });
    state.failPosts = new ApiError(413, "message.too_long", "Too long");
    await say("all of the report");
    state.failPosts = false;
    await press("Edit");
    await pass();
    await say("half of the report");
    await press("Attach and more");
    await pass();
    await press("Sum up the chat");
    await pass();
    await press("Ask Ada");
    await pass();
    expect(draft()).toBe(QUESTION);
  });

  test("on a server from before this, a chat with no agent says the server is old, with nothing to try again", async () => {
    const state = withSummary(older);
    const dm = seedDm(state, { type: "person", id: "u-joao" });
    await sumUp(state, { channelId: dm });
    expect(words()).toContain("needs an update to work with this app.");
    expect(pressable("Try again")).toBeNull();
  });

  test("with no key and no agent here, it says what is missing", async () => {
    await sumUp(withSummary(noKey(null)));
    expect(words()).toContain("Summing up chats needs an API key.");
    expect(pressable(/^Ask /)).toBeNull();
  });

  test("the conversation goes to AI only after the yes", async () => {
    const state = withSummary({ text: "All quiet.", agentId: null });
    if (state.me) state.me.user.aiSharing = null;
    await sumUp(state);
    expect(words()).toContain("Allow sending to AI?");
    expect(asked(state, "chat.summary")).toEqual([]);
    await press("Allow and send");
    await pass();
    expect(words()).toContain("All quiet.");
  });
});
