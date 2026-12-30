import { expect, test } from "bun:test";
import {
  type ApiClient,
  type CallRecapCard,
  type CallRecapItem,
  type Message,
  NetworkError,
  type RecapTaskInput,
  type RecapTasksMade,
} from "@agenteschat/client";
import { useEffect } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fakeVoiceCalls } from "../../../web/test/fakes/calls";
import { live, message, openChat, pass } from "../chat";
import { chatList, styleOf } from "../native";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  meWithRole,
  on,
  phone,
  press,
  pressable,
  seedState,
  settle,
  toPress,
  type,
  until,
  words,
} from "../render";

const { RecapScreen } = await import("../../src/features/calls/RecapScreen");
const { useStepChoice } = await import("../../src/features/calls/recap-now");

/** A call's recap in its conversation: its first steps, and the choice of which become tasks. */

let calls = 0;
/** Each its own: what one test leaves picked waits there for the next. */
const nextCall = () => `call-${++calls}`;
const step = (n: number, over: Partial<CallRecapItem> = {}): CallRecapItem => ({
  id: `s${n}`,
  text: `Step ${n}`,
  owner: null,
  due: null,
  taskNumber: null,
  ...over,
});
const steps = (count: number) => Array.from({ length: count }, (_, i) => step(i + 1));
const recap = (over: Partial<CallRecapCard> = {}): CallRecapCard => ({
  v: 1,
  callId: nextCall(),
  title: "Weekly plan",
  startedAt: new Date(Date.now() - 40 * 60_000).toISOString(),
  endedAt: new Date(Date.now() - 60_000).toISOString(),
  durationMs: 39 * 60_000,
  participants: [
    { kind: "person", id: "u-walter", name: "Walter" },
    { kind: "agent", id: ADA_ID, name: "Ada" },
  ],
  actionItems: steps(3),
  decisions: [],
  sections: [],
  words: 900,
  state: "posted",
  ...over,
});
const posted = (card: CallRecapCard): Message =>
  message({
    id: "m-recap",
    channelId: ENG_ID,
    author: { type: "agent", id: ADA_ID },
    body: "Call recap",
    createdAt: new Date().toISOString(),
    meta: { bodyCode: "call_recap", callRecap: card } as Message["meta"],
  });

/** The conversation with this recap in it. */
async function drawn(
  card: CallRecapCard,
  {
    server,
    state = seedState(),
    over,
  }: { server?: (api: ApiClient) => void; state?: FakeState; over?: React.ReactNode } = {},
) {
  state.voiceCalls = fakeVoiceCalls({ recaps: { [card.callId]: card } });
  state.messages.push(posted(card));
  await openChat({ state, ...(server ? { server } : {}), over });
  return state;
}
const sent = (state: FakeState) => asked(state, "calls.makeTasks").map((args) => args[1] as RecapTaskInput[]);
/** The recap's rows on screen, by their words. */
const shown = (count = 40) => steps(count).filter(({ text }) => on().queryAllByText(text).length > 0).length;
/** The server's news of a recap: these of its steps (by place) have a task, #70 on. */
async function news(state: FakeState, card: CallRecapCard, places: number[]) {
  const actionItems = card.actionItems.map((s, i) => (places.includes(i) ? { ...s, taskNumber: 70 + i } : s));
  const now = { ...card, actionItems };
  if (state.voiceCalls) state.voiceCalls.recaps[card.callId] = now;
  await live(ENG_ID, {
    type: "call_recap.updated",
    channelId: ENG_ID,
    threadId: null,
    messageId: "m-recap",
    recap: now,
  } as never);
}

test("the card shows its first steps, opens ten more in place at each press, and folds them back", async () => {
  await drawn(recap({ actionItems: steps(34) }));
  expect(shown()).toBe(3);
  const more = (count: number) => press(`Action items: and ${count} more`);
  await more(31);
  expect(shown()).toBe(13);
  await more(21);
  await more(11);
  // A single one is never held back.
  expect(shown()).toBe(34);
  await press("Action items: Show less");
  expect(shown()).toBe(3);
});

test("the steps with a task lead and open it, and a taker the meeting only named keeps the name", async () => {
  const actionItems = [step(1), step(2, { ownerName: "Bia Nunes" }), step(3, { taskNumber: 42, due: "2020-03-08" })];
  await drawn(recap({ actionItems }));
  expect(words()).toMatch(/Step 3.*Task #42 · Due Mar 8, 2020.*Step 1.*Step 2.*Bia Nunes/);
  // Nobody said they would do it, and the task may be somebody's by now.
  expect(words()).not.toContain("No owner");
  await press(/^Task #42, Step 3/);
  expect(phone.opened).toEqual(["/issues/42"]);
  expect(controls()).toContain("Create more tasks");
});

test("nobody who can't write there is offered the tasks, nor anybody once every step has one", async () => {
  const state = seedState();
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "post");
  await drawn(recap(), { state });
  expect(controls()).toContain("Open the recap");
  expect(pressable("Create tasks")).toBeNull();
  await drawn(recap({ state: "tasks_made", actionItems: [step(1, { taskNumber: 9 })] }));
  expect(controls().filter((name) => /^Create/.test(name))).toEqual([]);
});

test("nothing is ticked or made at first; only the steps ticked are sent, as they were written, and the rest stays for later", async () => {
  const started: unknown[] = [];
  const state = await drawn(recap(), {
    server: (api) => {
      api.issues.askAgent = async (...args) => {
        started.push(args.at(-1));
        return { runId: "r-1" } as never;
      };
    },
  });
  await press("Create tasks");
  expect(pressable("Create tasks")).toBeNull();
  // Its title alone: centred, as a short row, not laid out as one with something under it.
  expect(styleOf(toPress("Step 1")).alignItems).toBe("center");
  await press("Step 1");
  // Writing in a step ticks it.
  await press("Edit Step 3");
  await type("Title", "Book the big room");
  await type("Description (optional)", "For twelve people");
  await press("Nobody");
  await press("João, @joao");
  await press(/^Ada/);
  await press("Back");
  expect(words()).toContain("The agent starts as soon as");
  await press(/^Due, /);
  await press("Tomorrow");
  await press("Done");
  expect(words()).toMatch(/Book the big room.*João · Due tomorrow · .*Ada starts/);
  expect(styleOf(toPress(/^Book the big room/)).alignItems).toBe("flex-start");
  expect(sent(state)).toEqual([]);
  await press("Create 2 tasks");
  const [first] = sent(state);
  expect(first).toMatchObject([
    { id: "s1", title: "Step 1", description: "", assignees: [], dueDate: null },
    { id: "s3", title: "Book the big room", description: "For twelve people" },
  ]);
  // The agent is asked to start once the task exists, not given it before.
  expect(first?.[1]?.assignees).toEqual([{ type: "person", id: "u-joao" }]);
  await until(() => expect(started).toEqual([ADA_ID]));
  expect(words()).toMatch(/Step 1.*Task #100.*Step 3.*Task #102.*Step 2/);
  // One is left: its fields open at once.
  await press("Create more tasks");
  expect(on().getByLabelText<HTMLTextAreaElement>("Title", { selector: "textarea" }).value).toBe("Step 2");
  await press("Create task");
  expect(sent(state).at(-1)).toMatchObject([{ id: "s2" }]);
  expect(controls().filter((name) => /^Create/.test(name))).toEqual([]);
});

test("Select all takes every step or none; closed, nothing is made and what was picked waits", async () => {
  const state = await drawn(recap({ actionItems: steps(34) }));
  await press("Create tasks");
  await press("Select all");
  expect(controls()).toContain("Create 34 tasks");
  await press("Select all");
  await press("Step 7");
  await press("Close");
  expect(sent(state)).toEqual([]);
  await press("Create tasks");
  expect(controls()).toContain("Create 1 task");
});

test("while it sends nothing can be pressed nor closed; a refusal stays on its own step, the others made", async () => {
  const answer = Promise.withResolvers<RecapTasksMade>();
  const card = recap();
  await drawn(card, {
    server: (api) => {
      api.calls.makeTasks = () => answer.promise;
    },
  });
  await press("Create tasks");
  await press("Select all");
  await press("Create 3 tasks");
  expect(pressable("Step 1")).toBeNull();
  expect(pressable("Edit Step 1")).toBeNull();
  await press("Close");
  expect(words()).toContain("Select all");
  const actionItems = [step(1, { taskNumber: 5 }), step(2), step(3, { taskNumber: 6 })];
  answer.resolve({
    ...card,
    actionItems,
    made: [
      { id: "s1", issueId: "i5", number: 5 },
      { id: "s3", issueId: "i6", number: 6 },
    ],
    failed: [{ id: "s2", code: "call.task_people" }],
  });
  await settle();
  expect(words()).toContain("1 task wasn't created.");
  expect(words()).toMatch(/Step 2.*This conversation has too many people/);
  // VoiceOver reads a row as one element: the reason is in it.
  expect(controls().some((name) => /^Step 2, This conversation has too many people/.test(name))).toBe(true);
  // The one refused is still picked, to be pressed again.
  expect(controls()).toContain("Create 1 task");
});

test("an answer that is lost makes no task twice, and offers to start the agent picked", async () => {
  let lost = true;
  const started: unknown[] = [];
  const state = await drawn(recap(), {
    server: (api) => {
      const { makeTasks } = api.calls;
      api.calls.makeTasks = async (...args) => {
        const made = await makeTasks(...args);
        if (!lost) return made;
        lost = false;
        throw new NetworkError(new Error("no answer"));
      };
      api.issues.get = async () => ({ id: "i-100", number: 100, assignees: [] }) as never;
      api.issues.askAgent = async (...args) => {
        started.push(args.at(-1));
        return { runId: "r-1" } as never;
      };
    },
  });
  await press("Create tasks");
  await press("Edit Step 1");
  await press("Nobody");
  await press(/^Atlas/);
  await press("Back");
  await press("Done");
  await press("Create 1 task");
  expect(words()).toContain("Step 1");
  expect(asked(state, "calls.makeTasks")).toHaveLength(1);
  await press("Create 1 task");
  // The server made none this time: the step had its task.
  expect(sent(state)).toHaveLength(2);
  expect(words()).toContain("Task #100");
  // Read and copied there until the sheet closes; what is said of it stands over the sheet.
  await press("Close");
  await press("Ask again");
  await until(() => expect(started).toEqual([ATLAS_ID]));
});

test("agents picked for tasks whose answer was lost are offered once the news says they exist, the sheet closed", async () => {
  const started: unknown[] = [];
  const card = recap();
  const state = await drawn(card, {
    server: (api) => {
      api.calls.makeTasks = async () => {
        throw new NetworkError(new Error("no answer"));
      };
      api.issues.get = async (_org, number) => ({ id: `i-${number}`, number, assignees: [] }) as never;
      api.issues.askAgent = async (...args) => {
        started.push(args.at(-1));
        return { runId: "r-1" } as never;
      };
    },
  });
  await press("Create tasks");
  for (const [n, agent] of [
    [1, /^Atlas/],
    [2, /^Ada/],
  ] as const) {
    await press(`Edit Step ${n}`);
    await press("Nobody");
    await press(agent);
    await press("Back");
    await press("Done");
  }
  await press("Create 2 tasks");
  expect(words()).toContain("Can't reach");
  await press("Close");
  expect(words()).not.toContain("didn't start");
  await news(state, card, [0, 1]);
  expect(words()).toContain("2 tasks were created, but their agents didn't start.");
  await press("Ask again");
  await until(() => expect(started).toEqual([ATLAS_ID, ADA_ID]));
});

test("the news that a press with no answer made its tasks takes its error away", async () => {
  const card = recap();
  const state = await drawn(card, {
    server: (api) => {
      api.calls.makeTasks = async () => {
        throw new NetworkError(new Error("no answer"));
      };
    },
  });
  await press("Create tasks");
  await press("Step 1");
  await press("Step 2");
  await press("Create 2 tasks");
  await news(state, card, [2]);
  expect(words()).toContain("Can't reach");
  await news(state, card, [0, 1]);
  expect(words()).not.toContain("Can't reach");
});

test("a title past its limit says so on its step, which holds the button", async () => {
  await drawn(recap());
  await press("Create tasks");
  await press("Edit Step 1");
  await type("Title", "x".repeat(400));
  await press("Done");
  expect(controls().some((name) => /The text has 400 characters and the limit is 300/.test(name))).toBe(true);
  expect(pressable("Create 1 task")).toBeNull();
  // Not picked, it holds nothing.
  await press(/^x+, The text has 400/);
  await press("Step 2");
  expect(words()).not.toContain("The text has 400");
  expect(pressable("Create 1 task")).not.toBeNull();
});

test("a press sends once, however many times it is touched before it is drawn", async () => {
  const state = await drawn(recap());
  await press("Create tasks");
  await press("Step 1");
  const button = pressable("Create 1 task");
  await act(async () => {
    button?.click();
    button?.click();
  });
  await settle();
  expect(sent(state)).toHaveLength(1);
});

test("the checks stay on their rows until the sheet has gone", async () => {
  const card = recap();
  /** Whether the sheet's list was still on screen at each change of what is picked. */
  const seen: string[] = [];
  const Watch = () => {
    const [{ on: picked }] = useStepChoice(card.callId);
    useEffect(() => {
      seen.push(`${picked.length} picked, ${on().queryAllByText("Select all").length > 0 ? "open" : "gone"}`);
    }, [picked]);
    return null;
  };
  await drawn(card, { over: <Watch /> });
  await press("Create tasks");
  await press("Step 1");
  await press("Create 1 task");
  expect(seen.slice(-2)).toEqual(["1 picked, open", "0 picked, gone"]);
});

test("a step made elsewhere leaves the sheet as it is open, unless somebody wrote in it; with none left it closes", async () => {
  const card = recap();
  const state = await drawn(card);
  await press("Create tasks");
  await press("Edit Step 2");
  await type("Description (optional)", "Mine");
  await press("Done");
  await news(state, card, [0, 1]);
  expect(controls()).not.toContain("Step 1");
  expect(words()).toMatch(/Step 2.*Task #71 was already created\./);
  expect(pressable("Edit Step 2")).toBeNull();
  await press("Step 2");
  expect(on().getByLabelText<HTMLTextAreaElement>("Description (optional)", { selector: "textarea" }).value).toBe(
    "Mine",
  );
  await press("Done");
  await press("Close");
  await press("Create more tasks");
  await news(state, card, [0, 1, 2]);
  expect(words()).toContain("Task #72 was already created.");
  expect(controls().filter((name) => /^Create/.test(name))).toEqual([]);
});

test("the opened recap follows its message, which may be scrolled far above", async () => {
  const card = recap();
  const state = await drawn(card, { over: <RecapScreen callId={card.callId} /> });
  const row = () => /Step 2.*Task #71/.test(words());
  expect(row()).toBe(false);
  await news(state, card, [1]);
  expect(row()).toBe(true);
});

test("a recap up among the older messages follows its news too", async () => {
  const card = recap();
  const state = seedState();
  const old = { ...posted(card), createdAt: message().createdAt };
  state.messages = [old, ...Array.from({ length: 130 }, () => message())];
  state.voiceCalls = fakeVoiceCalls({ recaps: { [card.callId]: card } });
  await openChat({ state });
  await act(async () => chatList.props.onStartReached());
  await pass();
  await news(state, card, [0]);
  expect(words()).toMatch(/Step 1.*Task #70/);
  expect(controls()).toContain("Create more tasks");
});

test("among the older messages the answer alone turns the card", async () => {
  const card = recap();
  const state = seedState();
  const old = { ...posted(card), createdAt: message().createdAt };
  state.messages = [old, ...Array.from({ length: 130 }, () => message())];
  state.voiceCalls = fakeVoiceCalls({ recaps: { [card.callId]: card } });
  await openChat({ state });
  await act(async () => chatList.props.onStartReached());
  await pass();
  await press("Create tasks");
  await press("Step 1");
  await press("Create 1 task");
  expect(words()).toMatch(/Step 1.*Task #100/);
  await press("Create more tasks");
  expect(controls()).not.toContain("Step 1");
});
