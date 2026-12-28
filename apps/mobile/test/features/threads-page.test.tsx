import { expect, test } from "bun:test";
import type { ThreadInfo } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { pressBack } from "../native";
import { asked, controls, GENERAL_ID, phone, press, seedState, settle, show, type, words } from "../render";
import { thread } from "./fixtures";

const { ThreadsScreen } = await import("../../src/features/chats/ThreadsScreen");

/** Three threads open, one of which only somebody else may close, and one closed already. */
const THREADS: ThreadInfo[] = [
  thread({ id: "t-shipping", title: "Shipping at zero", channelId: GENERAL_ID }),
  thread({ id: "t-window", title: "A photo of the window", channelId: GENERAL_ID }),
  thread({ id: "t-rent", title: "The rent", channelId: GENERAL_ID, canManage: false }),
  thread({ id: "t-fair", title: "The stand at the fair", channelId: GENERAL_ID, state: "closed" }),
];

async function open(state = seedState()) {
  const threads = THREADS.map((x) => ({ ...x }));
  await show(<ThreadsScreen />, {
    state,
    server: (api) => {
      const { act } = api.threads;
      api.threads.list = async () => ({ threads: threads.map((x) => ({ ...x })), nextCursor: null });
      api.threads.act = async (orgId, threadId, action) => {
        const kept = threads.find((x) => x.id === threadId);
        if (kept && action === "close") kept.state = "closed";
        await act(orgId, threadId, action).catch(() => undefined);
        return { ...kept } as ThreadInfo;
      };
    },
  });
  return state;
}

test("the glass holds the threads picked to close, and gives the page back once they are", async () => {
  const state = await open(withRightHand(seedState()));
  expect(controls()).toContain("What's still open?");
  await press("Select");
  // Only what I may close is left to pick from.
  expect(words()).toContain("Shipping at zero");
  expect(words()).not.toContain("The rent");
  expect(words()).not.toContain("The stand at the fair");
  expect(controls()).toContain("Close (off)");
  await press(/^Shipping at zero/);
  expect(words()).toContain("1 selected");
  await press("Select all");
  expect(words()).toContain("2 selected");
  expect(controls()).not.toContain("Select all");
  await press("Close");
  expect(asked(state, "threads.act").map(([, id, action]) => [id, action])).toEqual([
    ["t-shipping", "close"],
    ["t-window", "close"],
  ]);
  expect(words()).toContain("2 threads closed");
  expect(controls()).toContain("What's still open?");
});

test("Android's back lets go of what is picked before it leaves the page", async () => {
  await open();
  expect(pressBack()).toBe(false);
  await press("Select");
  await press(/^Shipping at zero/);
  expect(pressBack()).toBe(true);
  await settle();
  expect(words()).not.toContain("1 selected");
  expect(controls()).toContain("Select");
});

test("the right hand is asked what was left open, in their conversation, and the page stays", async () => {
  const state = await open(withRightHand(seedState()));
  await press("What's still open?");
  await type("What's still open?", "Which of these can I close?");
  await press("Send");
  const [[, , sent] = []] = asked(state, "chat.post");
  expect(sent).toMatchObject({ body: "Which of these can I close?" });
  expect(asked(state, "dms.open").at(-1)?.at(-1)).toMatchObject({ agentId: LODI_ID });
  expect(words()).toContain("Sent to Lodi");
  expect(phone.opened).toEqual([]);
});
