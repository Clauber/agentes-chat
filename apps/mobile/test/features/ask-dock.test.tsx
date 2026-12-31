import { describe, expect, test } from "bun:test";
import { generateSecretKeyPair } from "@agenteschat/adapters/secret-box";
import type { SecretRequest } from "@agenteschat/client";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import { meAsAdmin, withChatPrefs } from "../../../web/test/fake-api";
import { emailQuestion } from "../../../web/test/fakes/email-question";
import { above, drag, message, openChat, pass } from "../chat";
import { chatList, styleOf } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  field,
  on,
  press,
  pressable,
  seedState,
  toPress,
  type,
  until,
  words,
} from "../render";
import { approval } from "./fixtures";

/** Ada asks me for a secret in this message of #eng. */
const asks = (id: string, label: string, publicKey = "k") =>
  message({
    id,
    author: { type: "agent", id: ADA_ID },
    meta: {
      secretRequest: {
        id: `s-${id}`,
        agentId: ADA_ID,
        channelId: ENG_ID,
        threadId: null,
        messageId: id,
        requestedForUserId: "u-walter",
        name: label.toUpperCase(),
        label,
        purpose: "to publish the site",
        target: { kind: "env" },
        machineId: null,
        publicKey,
        status: "pending",
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
        deliveredAt: null,
        removed: false,
      } as unknown as SecretRequest,
    },
  });

describe("the requests over the field", () => {
  test("what I am writing in one stays there as an older one loads", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    const older = asks("m-old", "Old key");
    const talk = Array.from({ length: 130 }, (_, i) => message({ body: `line ${i}` }));
    state.messages = [older, ...talk, asks("m-new", "New key")];
    await openChat({ state });
    await press(field("New key"));
    await type("New key", "correct horse");
    await act(async () => chatList.props.onStartReached());
    await pass();
    expect(field("New key").value).toBe("correct horse");
  });

  test("a list of names over the field takes the open one's room: it is its pill meanwhile, and what was in it stays", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    state.messages = [message({ body: "hello" }), asks("m-new", "New key")];
    await openChat({ state });
    await type("New key", "correct horse");
    expect(controls()).toContain("Fold the request");
    await act(async () => field(/^Message/).focus());
    await type(/^Message/, "@");
    // The phone tells where the caret went after the words.
    await act(async () => void fireEvent.select(field(/^Message/)));
    await until(() => expect(controls().some((name) => name.includes("waiting for you"))).toBe(true));
    await type(/^Message/, "");
    await until(() => expect(controls()).toContain("Fold the request"));
    expect(field("New key").value).toBe("correct horse");
  });

  test("a card pulled down takes the edge of the next one with it: nothing stays where it stood", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    state.messages = [asks("m-1", "First key"), asks("m-2", "Second key")];
    await openChat({ state });
    const pulled = (el: Element) => {
      let y = 0;
      for (const move of styleOf(el).transform ?? []) y += move.translateY ?? 0;
      return y;
    };
    await drag(on().getByText("First key"), 0, 30);
    const card = [...above(toPress("Fold the request"))].find((at) => pulled(at) > 0) as Element;
    const dock = [...(card.parentElement?.children ?? [])];
    expect(new Set(dock.map(pulled))).toEqual(new Set([pulled(card)]));
  });

  test("a finger that moved over a question answers nothing with the choice it began on, one that taps does", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    const question = { id: "q1", agentId: ADA_ID, text: "Which color?", choices: ["Blue", "Green"], status: "open" };
    state.messages = [message({ id: "m-q", author: { type: "agent", id: ADA_ID }, meta: { question } as never })];
    await openChat({ state });
    await press(/Green$/, { slides: 40 });
    await press(/Green$/, { across: 40 });
    expect(asked(state, "questions.answer")).toEqual([]);
    await press(/Green$/);
    expect(asked(state, "questions.answer")).toHaveLength(1);
  });

  test("a question asked for an email says who wrote it, and a touch on its words opens the subject and the reason", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    const at = { agentId: ADA_ID, channelId: ENG_ID, createdAt: new Date().toISOString() };
    state.messages = [message({ body: "hello" }), emailQuestion(at).message];
    await openChat({ state });
    expect(words()).toContain("Rui Prado <rui.prado@example.net>");
    expect(words()).not.toMatch(/Shipping to Portugal|The wiki has the prices/);
    await press(/^Ada\. Do we ship to Portugal/);
    expect(words()).toContain("Shipping to Portugal");
    expect(words()).toContain("The wiki has the prices, but not where we deliver.");
  });

  test("any other question keeps its reason in sight", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    const question = { id: "q1", agentId: ADA_ID, text: "Can I post this?", choices: ["Yes", "No"], status: "open" };
    const meta = { question, why: "The review is at three." } as never;
    state.messages = [message({ id: "m-q", author: { type: "agent", id: ADA_ID }, meta })];
    await openChat({ state });
    expect(words()).toContain("The review is at three.");
  });

  test("answered over the field, a question is answered in the conversation too, with no word from the server", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    const at = { channelId: ENG_ID, threadId: null, messageId: "m-q" };
    const question = { id: "q1", agentId: ADA_ID, text: "Which color?", choices: ["Blue"], status: "open", ...at };
    state.messages = [message({ id: "m-q", author: { type: "agent", id: ADA_ID }, meta: { question } as never })];
    await openChat({ state });
    await press(/Blue$/);
    // The card over the field says it for a moment, then leaves the conversation's own to say it.
    await pass(1_600);
    expect(controls()).not.toContain("Skip");
    expect(pressable(/Blue$/)).toBeNull();
    expect(words()).toContain("BlueYou answered");
  });

  test("refused over the field because it had ended, a question stops asking in the conversation too", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    const at = { channelId: ENG_ID, threadId: null, messageId: "m-q" };
    const question = { id: "q1", agentId: ADA_ID, text: "Which color?", choices: ["Blue"], status: "open", ...at };
    state.messages = [message({ id: "m-q", author: { type: "agent", id: ADA_ID }, meta: { question } as never })];
    state.answeredElsewhere = new Set(["q1"]);
    await openChat({ state });
    await press(/Blue$/);
    await pass(1_600);
    expect(controls()).not.toContain("Skip");
    expect(words()).toContain("Closed without an answer.");
  });

  test("a secret sent in its message is still the same card while the Vault keeps it, and says so then", async () => {
    const { publicKey } = await generateSecretKeyPair();
    const state = seedState();
    state.messages = [asks("m-key", "Pages", publicKey)];
    const kept = Promise.withResolvers<never>();
    await openChat({
      state,
      server: (api) => {
        api.secrets.saveToVault = () => kept.promise;
      },
    });
    await type("Pages", "correct horse");
    await press("Send");
    await until(() => expect(asked(state, "secrets.deliver")).toHaveLength(1));
    await pass(100);
    expect(words()).not.toContain("Saved to the Vault");
    kept.resolve({} as never);
    await pass(100);
    expect(words()).toContain("Saved to the Vault");
  });

  test("an administrator who reads a channel they aren't in decides in the message: no field stands there", async () => {
    const state = withChatPrefs(seedState(), { dockRequests: true });
    meAsAdmin(state);
    for (const channel of state.channels) channel.isMember = false;
    const messageId = "m-merge";
    state.approvals = [approval({ id: "merge", agentId: ADA_ID, channelId: ENG_ID, threadId: null, messageId })];
    state.messages = [message({ id: messageId, author: { type: "agent", id: ADA_ID }, meta: { approvalId: "merge" } })];
    await openChat({ state });
    await press("Approve");
    expect(state.approvals[0]?.status).toBe("approved");
  });
});
