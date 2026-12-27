import { expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { seedDm } from "../../../web/test/fake-api";
import { draft, flickDown, openChat, pass, say } from "../chat";
import { now } from "../native";
import { ADA_ID, asked, on, press, pressable, seedState, show, tell, words } from "../render";

const { settleSharing } = await import("../../src/features/ai-sharing/ask");
const { placeKey } = await import("../../src/lib/server");
const { AccountPage } = await import("../../src/features/me/AccountPage");

const TITLE = "Allow sending to AI?";
const HELD = "Not sent. AI isn't allowed yet.";
const refusal = new ApiError(403, "ai.sharing", "Allow sending to AI first");

/** The seed's person, who hasn't chosen yet. */
function unasked(choice: boolean | null = null) {
  const state = seedState();
  if (state.me) state.me.user.aiSharing = choice;
  return state;
}
const posted = (state: ReturnType<typeof seedState>) => asked(state, "chat.post").length;

test("the first message to agents waits for the yes with the words still in the field, then goes once", async () => {
  const state = unasked();
  await openChat({ state });
  await say("hello team");
  expect(words()).toContain(TITLE);
  expect(draft()).toBe("hello team");
  expect(posted(state)).toBe(0);
  await press("Allow and send");
  await pass();
  expect(asked(state, "account.setAiSharing")).toEqual([[true]]);
  expect(asked(state, "chat.post").map(([, , input]) => (input as { body: string }).body)).toEqual(["hello team"]);
  expect(draft()).toBe("");
  // Once: the next one goes by itself.
  await say("another");
  expect(words()).not.toContain(TITLE);
  expect(posted(state)).toBe(2);
});

test("not now: nothing goes, the words stay, and Review asks again and sends what is written by then", async () => {
  const state = unasked();
  await openChat({ state });
  await say("hello");
  await press("Not now");
  await pass();
  expect(posted(state)).toBe(0);
  expect(draft()).toBe("hello");
  expect(words()).toContain(HELD);
  await press("Review");
  expect(words()).toContain(TITLE);
  await press("Allow and send");
  await pass();
  expect(posted(state)).toBe(1);
  expect(words()).not.toContain(HELD);
});

test("a flick down is a no", async () => {
  const state = unasked(false);
  await openChat({ state });
  await say("hello");
  await flickDown();
  expect(posted(state)).toBe(0);
  expect(draft()).toBe("hello");
  expect(words()).toContain(HELD);
});

test("a yes the server didn't save sends nothing, and says so on the sheet", async () => {
  const state = unasked();
  await openChat({
    state,
    server: (api) => {
      api.account.setAiSharing = async () => {
        throw new ApiError(503, "unavailable", "Try again");
      };
    },
  });
  await say("hello");
  await press("Allow and send");
  await pass();
  expect(posted(state)).toBe(0);
  expect(words()).toContain(TITLE);
  expect(pressable("Allow and send")).not.toBeNull();
  await press("Not now");
  await pass();
  expect(draft()).toBe("hello");
});

test("between people nothing is asked; naming an agent there is", async () => {
  const state = unasked();
  seedDm(state, { type: "person", id: "u-joao" });
  await openChat({ state, channelId: "dm-u-joao" });
  await say("lunch?");
  expect(words()).not.toContain(TITLE);
  expect(posted(state)).toBe(1);
  const ada = state.agents.find((a) => a.id === ADA_ID);
  await say(`@${ada?.handle} what do you think?`);
  expect(words()).toContain(TITLE);
  expect(posted(state)).toBe(1);
});

test("a server from before the question never asks", async () => {
  const state = seedState();
  await openChat({ state });
  await say("hello");
  expect(words()).not.toContain(TITLE);
  expect(posted(state)).toBe(1);
});

test("what the server holds is asked once for all that waits, and a no stands for the rest of the queue", async () => {
  await show(null, { state: unasked() });
  const settle = settleSharing(placeKey());
  let both: Promise<boolean[]> | undefined;
  await tell(() => {
    both = Promise.all([settle(refusal), settle(refusal)]);
  });
  expect(on().getAllByText(TITLE)).toHaveLength(1);
  await press("Not now");
  expect(await both).toEqual([false, false]);
  expect(await settle(refusal)).toBe(false);
  expect(words()).not.toContain(TITLE);
});

test("nothing is asked behind another app, for another account, or for another refusal", async () => {
  await show(null, { state: unasked() });
  expect(await settleSharing("https://other.example.com")(refusal)).toBe(false);
  expect(await settleSharing(placeKey())(new ApiError(403, "forbidden", "No"))).toBe(false);
  const was = now.app;
  now.app = "background";
  try {
    expect(await settleSharing(placeKey())(refusal)).toBe(false);
  } finally {
    now.app = was;
  }
  expect(words()).not.toContain(TITLE);
});

test("Conta: the switch gives and takes back the same choice, and shows only where the server knows it", async () => {
  const state = unasked();
  await show(<AccountPage />, { state });
  const isOn = () => on().getByRole("switch", { name: "Allow sending to AI" }).getAttribute("aria-checked");
  expect(isOn()).toBe("false");
  await press("Allow sending to AI");
  await press("Allow sending to AI");
  expect(asked(state, "account.setAiSharing")).toEqual([[true], [false]]);
  expect(isOn()).toBe("false");
  await show(<AccountPage />, { state: seedState() });
  expect(on().queryByRole("switch", { name: "Allow sending to AI" })).toBeNull();
});
