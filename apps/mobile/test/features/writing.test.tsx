import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { type ApiClient, ApiError } from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { pressBack } from "../native";
import {
  ADA_ID,
  asked,
  controls,
  field,
  meWithRole,
  ORG_ID,
  on,
  phone,
  press,
  Stacked,
  seedState,
  settle,
  show,
  submit,
  swipeBack,
  type,
  words,
} from "../render";

const { useWriting } = await import("../../src/features/new/useWriting");
const { leave } = await import("../../src/features/new/written");
const { Dock } = await import("../../src/ui");
const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");
const { NewEventRoute } = await import("../../src/features/calendar/EventForm");
const { EventTray } = await import("../../src/features/calendar/EventTray");
const { default: NewRoutineRoute } = await import("../../app/(app)/(main)/routines/new");

const KINDS = ["task", "event", "routine"] as const;
type Kind = (typeof KINDS)[number];
/** The name of the field each is written in. */
const LINE = { task: /needs to be done/, event: /happening/, routine: /should be done/ } as const;
const WALTER = { type: "person", id: "u-walter" } as const;
const JOAO = { type: "person", id: "u-joao" } as const;

beforeEach(() => {
  // A Wednesday, at noon.
  setSystemTime(new Date(2026, 10, 18, 12));
  for (const kind of KINDS) leave(kind, ORG_ID);
});
afterEach(() => {
  setSystemTime();
});

/** A page where each of the three may be begun. */
function Page() {
  const { write, shape } = useWriting();
  return (
    <>
      {KINDS.map((kind) => (
        <button type="button" key={kind} onClick={() => write(kind)}>
          {`New ${kind}`}
        </button>
      ))}
      <Dock shape={shape} />
    </>
  );
}

/** The page, over the forms and the pages it leads to, and all it asks the server to make. */
async function open(server: (api: ApiClient) => void = () => {}, state = seedState()) {
  const made: { task: unknown[]; routine: unknown[]; asks: unknown[] } = { task: [], routine: [], asks: [] };
  const screens = {
    "/issues/new": NewIssueForm,
    "/calendar/new": NewEventRoute,
    "/calendar/event": EventTray,
    "/routines/new": NewRoutineRoute,
  };
  await show(<Stacked first={<Page />} screens={screens} />, {
    state,
    server: (api) => {
      const { create, askAgent } = api.issues;
      api.issues.create = async (org, input) => {
        made.task.push(input);
        return create(org, input);
      };
      api.issues.askAgent = async (org, id, agentId) => {
        made.asks.push(agentId);
        return askAgent(org, id, agentId);
      };
      const { create: createRoutine } = api.routines;
      api.routines.create = async (org, input) => {
        made.routine.push(input);
        return createRoutine(org, input);
      };
      server(api);
    },
  });
  return { state, made };
}
const begin = async (kind: Kind, line?: string) => {
  await press(`New ${kind}`);
  if (line !== undefined) await type(LINE[kind], line);
};
/** What waits in the glass of this kind, seen and left. */
const waiting = async (kind: Kind) => {
  await begin(kind);
  const { value } = field(LINE[kind]);
  await press("Close");
  return value;
};

describe("what one line makes", () => {
  test("a task: what it says and what is picked under it, said at once, and a press away", async () => {
    const { made } = await open();
    await begin("task", "Order the shelves tomorrow");
    expect(controls()).toContain("Tomorrow, Due date");
    await press("Who does it");
    await press("You");
    await press(/^Ada/);
    await press("Close");
    await press("Priority");
    await press("High");
    await press("Send");
    await settle(6);
    expect(made.task).toEqual([
      expect.objectContaining({
        title: "Order the shelves",
        dueDate: "2026-11-19",
        priority: "high",
        assignees: [WALTER],
        audience: { mode: "everyone" },
      }),
    ]);
    // The agent it was given to starts on it.
    expect(made.asks).toEqual([ADA_ID]);
    expect(words()).toContain("Task created");
    expect(words()).toMatch(/You and Ada · tomorrow/);
    await press("Open");
    expect(phone.opened).toEqual([expect.stringMatching(/^\/issues\/\d+$/)]);
  });

  test("an event: its day, its hours and who comes, and the way to it opens it", async () => {
    const { state } = await open();
    await begin("event", "Lunch with João tomorrow from 1pm to 3pm");
    expect(controls()).toEqual(expect.arrayContaining(["Tomorrow, Start date", "João, Participants"]));
    await press("Send");
    await settle(6);
    expect(asked(state, "calendar.create")).toEqual([
      [
        expect.objectContaining({
          title: "Lunch with João",
          start: new Date(2026, 10, 19, 13).toISOString(),
          end: new Date(2026, 10, 19, 15).toISOString(),
          participants: [WALTER, JOAO],
        }),
      ],
    ]);
    expect(words()).toContain("Event created");
    await press("Open");
    await settle(6);
    expect(words()).toContain("Lunch with João");
  });

  test("an event every week opens on its first day", async () => {
    const { state } = await open();
    await begin("event", "Team sync every Friday at 10am");
    await press("Send");
    await settle(6);
    expect(asked(state, "calendar.create")[0]?.[0]).toMatchObject({
      title: "Team sync",
      start: new Date(2026, 10, 20, 10).toISOString(),
      rule: { freq: "weekly", byWeekday: ["FR"] },
    });
    await press("Open");
    await settle(6);
    expect(words()).toMatch(/Team sync.*Fri, Nov 20/s);
  });

  test("a routine: what it does, when, and the agent it is given to", async () => {
    const { made } = await open();
    await begin("routine", "Every Friday at 5pm, sum up the sales");
    await press("Ada, Who does it");
    await press(/^Atlas/);
    await press("Send");
    await settle(6);
    expect(made.routine).toMatchObject([
      {
        prompt: "Sum up the sales",
        trigger: { type: "schedule", rule: { freq: "weekly", byWeekday: ["FR"], times: ["17:00"] } },
      },
    ]);
    expect(words()).toMatch(/Routine created.*Atlas/s);
    await press("Open");
    expect(phone.opened).toEqual([expect.stringMatching(/^\/routines\//)]);
  });

  test("Return makes it too, and nothing is made of no words", async () => {
    const { made } = await open();
    await begin("task");
    await submit(LINE.task);
    expect(made.task).toEqual([]);
    await type(LINE.task, "Order the shelves");
    await submit(LINE.task);
    expect(made.task).toHaveLength(1);
  });

  test("refused: the words are back with what was picked, and why is said", async () => {
    await open((api) => {
      api.issues.create = async () => {
        throw new ApiError(429, "rate_limited", "Slow down");
      };
    });
    await begin("task", "Order the shelves");
    await press("Priority");
    await press("High");
    await press("Send");
    await settle(8);
    expect(field(LINE.task).value).toBe("Order the shelves");
    expect(controls()).toContain("High, Priority");
    expect(words()).not.toContain("Task created");
    expect(words()).toMatch(/too many|moment|again/i);
  });
});

describe("what is half written", () => {
  test("waits for the next time, each kind its own, however the glass was left", async () => {
    await open();
    await begin("task", "Order the shelves");
    await press("Close");
    await begin("event", "Lunch with João");
    await act(async () => void pressBack());
    await settle();
    expect(await waiting("task")).toBe("Order the shelves");
    expect(await waiting("event")).toBe("Lunch with João");
    expect(await waiting("routine")).toBe("");
  });

  test("goes on as another thing, and what was picked for the first waits for it", async () => {
    await open();
    await begin("task", "Call the supplier tomorrow at 3pm");
    await press("Priority");
    await press("High");
    await press("Task, What to make");
    await press("Event");
    expect(field(LINE.event).value).toBe("Call the supplier tomorrow at 3pm");
    expect(controls().map((name) => name.replace(/\s/g, " "))).toEqual(
      expect.arrayContaining(["Tomorrow, Start date", "3:00 PM, Start"]),
    );
    await press("Event, What to make");
    await press("Task");
    expect(controls()).toContain("High, Priority");
  });

  test("stays in sight as the keyboard goes, and with nothing written the glass goes with it", async () => {
    await open();
    const letGo = async () => {
      await act(async () => field(LINE.task).focus());
      await act(async () => field(LINE.task).blur());
      await settle();
    };
    await begin("task", "Order the shelves");
    await letGo();
    expect(controls()).toContain("Send");
    await type(LINE.task, "");
    await letGo();
    expect(controls()).not.toContain("Task, What to make");
  });
});

test("only what one may start is there to turn into", async () => {
  const state = seedState();
  meWithRole(state, ["post"]);
  for (const agent of state.agents) agent.canManageRoutines = false;
  await open(undefined, state);
  await begin("task");
  await press("Task, What to make");
  expect(controls()).toEqual(["Task", "Event"]);
});

describe("More options goes on in the whole form", () => {
  const go = async (kind: Kind, line: string) => {
    const opened = await open();
    await begin(kind, line);
    await press("More options");
    await settle(6);
    return opened;
  };

  test.each([
    ["task", "Order the shelves tomorrow", "Title", "Order the shelves", /Due, Tomorrow/],
    ["event", "Lunch with João tomorrow at 1pm", "Title", "Lunch with João", /João/],
    ["routine", "Every Friday at 5pm, sum up the sales", "What to do", "Sum up the sales", /^When, Every Friday/],
  ] as const)("a %s's, with what was written and understood", async (kind, line, name, value, said) => {
    await go(kind, line);
    expect(field(name).value).toBe(value);
    expect(controls().some((control) => said.test(control))).toBe(true);
    // It is the form's from here on: left, it asks, and the line is empty for the next one.
    await swipeBack();
    expect(on().queryAllByRole("alertdialog")).toHaveLength(1);
    await press("Discard");
    expect(await waiting(kind)).toBe("");
  });
});
