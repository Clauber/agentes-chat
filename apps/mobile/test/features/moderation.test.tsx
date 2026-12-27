import { expect, test } from "bun:test";
import { ApiError, type Message } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { seedDm } from "../../../web/test/fake-api";
import { above, layOut, message, openChat, pansOf, pass } from "../chat";
import { given } from "../native";
import {
  ADA_ID,
  asked,
  type FakeState,
  GENERAL_ID,
  on,
  phone,
  press,
  pressAction,
  pressable,
  seedState,
  show,
  toPress,
  until,
  words,
} from "../render";

const { ReportScreen } = await import("../../src/features/moderation/ReportScreen");
const { BlockScreen } = await import("../../src/features/moderation/BlockScreen");
const { BlockedPeoplePage } = await import("../../src/features/moderation/BlockedPeople");
const { reportingNow, setReporting } = await import("../../src/features/moderation/draft");
const { HoldMenu } = await import("../../src/features/chat/hold/HoldMenu");
const { ConversationListScreen } = await import("../../src/features/chats/ConversationListScreen");

const JOAO = { type: "person" as const, id: "u-joao" };
const FOLDED = "Message from someone you blocked";

/** The seed's person on a server that knows blocks and reports. */
function knowing(over: Partial<FakeState> = {}) {
  const state = seedState({ authConfig: { feedback: true, cloud: true }, ...over });
  if (state.me) state.me.user.aiSharing = true;
  return state;
}

/** Holds the message that says `text`, up to its menu. */
async function hold(text: string) {
  const pan = pansOf(on().getByText(text)).find((p) => p.activateAfterLongPress);
  await act(async () => pan?.onActivate({ absoluteX: 0, absoluteY: 0 }));
  await pass();
  const sized = [...above(toPress("Close"))].find((at) => given.get(at)?.onLayout) as Element;
  await act(async () => layOut(sized, { width: 390, height: 844 }));
  await pass();
}

/** Opens the menu's "More", measured as a phone does. */
async function more() {
  await press("More");
  const sized = [...document.querySelectorAll("*")].filter(
    (at) => given.get(at)?.onLayout && at.textContent?.includes("Copy message link"),
  );
  await act(async () => layOut(sized.at(-1) as Element, { width: 250, height: 300 }));
  await pass();
}

test("a message of somebody else is reported from its menu's More", async () => {
  const state = knowing();
  const theirs = message({ body: "Give me your password" });
  state.messages = [theirs];
  await openChat({ state, over: <HoldMenu /> });
  await hold("Give me your password");
  await more();
  await press("Report");
  await until(() => expect(phone.opened).toContain("/report-message"));
  expect(reportingNow()?.id).toBe(theirs.id);
});

test("my own message isn't", async () => {
  const state = knowing();
  state.messages = [message({ body: "My own words", author: { type: "person", id: state.me?.user.id ?? "" } })];
  await openChat({ state, over: <HoldMenu /> });
  await hold("My own words");
  await more();
  expect(pressable("Select text")).not.toBeNull();
  expect(pressable("Report")).toBeNull();
});

test("where nobody would read it, no report is offered", async () => {
  const state = knowing({ authConfig: { feedback: false } });
  state.messages = [message({ body: "Give me your password" })];
  await openChat({ state, over: <HoldMenu /> });
  await hold("Give me your password");
  await more();
  expect(pressable("Select text")).not.toBeNull();
  expect(pressable("Report")).toBeNull();
});

const report = async (m: Message, over: Partial<FakeState> = {}) => {
  const state = knowing(over);
  state.messages.push(m);
  setReporting(m);
  await show(<ReportScreen />, { state });
  return state;
};

test("a report goes with its one reason, says where the answer comes, and offers to block a person", async () => {
  const m = message();
  const state = await report(m);
  expect(pressable("Send report")).toBeNull();
  await press("Hate or discrimination");
  await press("Scam or lie");
  await press("Send report");
  await until(() => expect(words()).toContain("Report sent"));
  expect(asked(state, "moderation.report").map((args) => args.slice(1))).toEqual([[m.id, "scam"]]);
  expect(words()).toContain(state.me?.user.email ?? "?");
  await press("Block João");
  expect(asked(state, "moderation.block")).toHaveLength(0);
  await press("Block");
  await until(() => expect(phone.back).toBe(1));
  expect(state.personBlocks).toEqual(["u-joao"]);
});

test("an agent's message is reported, and an agent isn't blocked", async () => {
  await report(message({ author: { type: "agent", id: ADA_ID } }));
  await press("Something else");
  await press("Send report");
  await until(() => expect(words()).toContain("Report sent"));
  expect(pressable("Block Ada")).toBeNull();
});

test("a report that didn't go keeps the reason, to send it again", async () => {
  const state = await report(message(), { reportError: new ApiError(429, "rate_limited", "Slow down") });
  await press("Something illegal");
  await press("Send report");
  await until(() => expect(asked(state, "moderation.report")).toHaveLength(1));
  expect(words()).not.toContain("Report sent");
  state.reportError = undefined;
  await press("Send report");
  await until(() => expect(words()).toContain("Report sent"));
});

test("their direct conversation has the way back in the field's place, with what was said still there", async () => {
  const state = knowing({ personBlocks: ["u-joao"] });
  const channelId = seedDm(state, JOAO, { body: "See you at three" });
  await openChat({ state, channelId });
  expect(words()).toContain("You blocked João.");
  expect(words()).toContain("See you at three");
  expect(on().queryByLabelText("Message", { selector: "textarea" })).toBeNull();
  await press("Unblock");
  await until(() => expect(words()).not.toContain("You blocked João."));
  expect(state.personBlocks).toEqual([]);
});

test("a person is blocked from the menu of the conversation with them", async () => {
  const state = knowing();
  const channelId = seedDm(state, JOAO);
  await openChat({ state, channelId });
  await press("Options");
  await press("Block João");
  await until(() => expect(JSON.stringify(phone.opened)).toContain("block-person"));
  await show(<BlockScreen />, { state, params: { userId: "u-joao" } });
  await press("Cancel");
  expect(asked(state, "moderation.block")).toHaveLength(0);
});

test("in a channel what they write is one line, shown one by one, quotes of it too", async () => {
  const state = knowing({ personBlocks: ["u-joao"] });
  const [first, second] = [message({ body: "First insult" }), message({ body: "Second insult" })];
  const quote = {
    messageId: first.id,
    threadId: null,
    author: JOAO,
    authorName: "João",
    excerpt: "First insult",
  };
  state.messages = [
    first,
    second,
    message({ body: "Calm down", author: { type: "agent", id: ADA_ID }, meta: { replyTo: quote } as never }),
  ];
  await openChat({ state });
  expect(words()).toContain("Calm down");
  expect(words()).not.toContain("insult");
  await act(async () => on().getAllByText("Show")[1]?.click());
  await pass();
  expect(words()).toContain("Second insult");
  expect(words()).not.toContain("First insult");
});

test("the list of conversations doesn't say their words either", async () => {
  const state = knowing({ personBlocks: ["u-joao"] });
  const general = state.channels.find((c) => c.id === GENERAL_ID);
  if (general)
    general.lastMessage = {
      authorType: "person",
      authorId: "u-joao",
      authorName: "João",
      preview: "An insult",
      createdAt: new Date().toISOString(),
    } as never;
  await show(<ConversationListScreen key="" />, { state });
  await until(() => expect(words()).toContain(FOLDED));
  expect(words()).not.toContain("An insult");
});

test("Conta's list undoes a block, for this workspace", async () => {
  const state = knowing({ personBlocks: ["u-joao"] });
  await show(<BlockedPeoplePage />, { state });
  await until(() => expect(words()).toContain("João"));
  await pressAction("João", "Unblock João");
  await until(() => expect(words()).toContain("You haven't blocked anyone."));
  expect(state.personBlocks).toEqual([]);
});
