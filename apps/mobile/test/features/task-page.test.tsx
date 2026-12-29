import { afterEach, expect, setSystemTime, test } from "bun:test";
import { type ApiClient, ApiError, type Issue, type IssueColumn, type IssuePatch } from "@agenteschat/client";
import { message } from "../chat";
import {
  ADA_ID,
  asked,
  controls,
  meWithRole,
  ORG_ID,
  phone,
  press,
  Stacked,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { IssuesScreen } = await import("../../src/features/issues/IssuesScreen");
const { IssueScreen } = await import("../../src/features/issues/IssueScreen");
const { PickerHost } = await import("../../src/features/shared/PickerSheet");

const TALK = "Talk about the task";
const JOAO = { type: "person" as const, id: "u-joao" };
const Task = () => <IssueScreen number={129} />;

let talks = 0;
/** Each its own: what one test leaves in its field waits there for the next. */
const conversationOf = (count: number) => {
  const n = ++talks;
  const at = { channelId: `c-${n}`, rootId: `m-${n}`, count, lastAt: new Date().toISOString() };
  return { ...at, participants: [JOAO], working: false };
};
/** Nobody but administrators writes in a conversation. */
const quiet = () => {
  const state = seedState();
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "post");
  return state;
};

/** #129, which Ada works on, `over` it as the server has it; `sent`: what the page asked to change. */
async function open(
  over: Partial<Issue> = {},
  {
    state = seedState(),
    server,
    ui = <Task />,
  }: Partial<{
    state: ReturnType<typeof seedState>;
    server: (api: ApiClient) => void;
    ui: React.ReactNode;
  }> = {},
) {
  const sent: IssuePatch[] = [];
  let now = over;
  await show(ui, {
    state,
    server: (api) => {
      const { get, update } = api.issues;
      api.issues.get = async (...args) => ({ ...(await get(...args)), ...now });
      api.issues.update = async (org, id, patch) => {
        sent.push(patch);
        now = {};
        return update(org, id, patch);
      };
      server?.(api);
    },
  });
  await settle(4);
  return { state, sent };
}
const tile = (name: string) => controls().find((said) => said.startsWith(`${name}: `));

test("each thing one changes says how it is, and what is picked shows there at once", async () => {
  const { sent } = await open();
  expect(["Column", "Assignee", "Due date", "Priority"].map(tile)).toEqual([
    "Column: In progress",
    "Assignee: Ada",
    expect.stringContaining("Due date: "),
    "Priority: Normal",
  ]);
  await press("Column: In progress");
  await press("Done");
  expect(tile("Column")).toBe("Column: Done");
  expect(sent).toEqual([{ columnId: expect.any(String) }]);
});

test("beside their faces, the several a task has are named short, and whole to a screen reader", async () => {
  const state = seedState();
  for (const m of state.members) m.name = m.userId === JOAO.id ? "João Reis" : "Ana Prado";
  await open({ assignees: [{ type: "agent", id: ADA_ID }, JOAO, { type: "person", id: "u-walter" }] }, { state });
  expect(tile("Assignee")).toBe("Assignee: Ada, João Reis, and Ana Prado");
  expect(words()).toContain("Ada, João, and Ana");
});

test("a board with more columns than a menu holds lists them by stage", async () => {
  const board = {
    todo: ["Ideas", "Next"],
    in_progress: ["Cutting", "Sewing", "Painting"],
    in_review: ["Check"],
    done: ["Shipped", "Paid"],
    canceled: ["Dropped"],
  };
  const columns = Object.entries(board).flatMap(([stage, names]) =>
    names.map((name, position) => ({ id: name, stage: stage as IssueColumn["stage"], name, position })),
  );
  const { sent } = await open(
    {},
    {
      server: (api) => {
        api.issues.columns = async () => columns;
      },
    },
  );
  await press("Column: Cutting");
  expect(words()).toMatch(
    /To do.*Ideas.*In progress.*Cutting.*Sewing.*In review.*Check.*Done.*Paid.*Canceled.*Dropped/s,
  );
  await press("Sewing");
  expect(sent).toEqual([{ columnId: "Sewing" }]);
});

test("projects that didn't load are asked for again as one presses, and why they don't come is said", async () => {
  let down = true;
  const { sent } = await open(
    {},
    {
      server: (api) => {
        api.issues.projects = async () => {
          if (down) throw new ApiError(500, "internal", "Down");
          return { projects: [{ id: "p-1", name: "Spring", color: "graphite", archived: false, open: 0 }], unfiled: 0 };
        };
      },
    },
  );
  await press("More options");
  await press("Project");
  expect(words()).toContain("Something went wrong");
  down = false;
  await press("More options");
  await press("Project");
  await press("Spring");
  expect(sent).toEqual([{ projectId: "p-1" }]);
});

afterEach(() => void setSystemTime());

test("it may be due on any day from today on, picked on a month", async () => {
  setSystemTime(new Date(2026, 10, 18, 12));
  const ui = (
    <>
      <Task />
      <PickerHost />
    </>
  );
  const { sent } = await open({ dueDate: "2026-11-19" }, { ui });
  await press("Due date: tomorrow");
  await press("Choose a date");
  expect(controls()).toContain("Tuesday, November 17 (off)");
  await press("Monday, November 30");
  expect(sent).toEqual([{ dueDate: "2026-11-30" }]);
  await press("Due date: Nov 30");
  await press("None");
  expect(sent[1]).toEqual({ dueDate: null });
});

test("what its agent is doing leaves out the task's own number, which the page says", async () => {
  const at = new Date().toISOString();
  const steps = [129, 130].map((n) => ({ tool: "update_issue", detail: `#${n}`, at }));
  await open({ work: { agentId: ADA_ID, state: "running", since: at, runId: "r-1", steps } });
  expect(words()).toMatch(/Updat\w+ a task.*#130/s);
  // Said once, under its title.
  expect(words().match(/#129/g)).toHaveLength(1);
});

test("a pick the server refuses goes back to what it was", async () => {
  await open(
    {},
    {
      server: (api) => {
        api.issues.update = async () => {
          throw new ApiError(403, "forbidden", "Not yours to change");
        };
      },
    },
  );
  await press("Priority: Normal");
  await press("High");
  await settle(6);
  expect(tile("Priority")).toBe("Priority: Normal");
});

test("the first words about a task make its conversation, and reach its agent with nobody named", async () => {
  const { state } = await open();
  await press(TALK);
  await type(TALK, "Use the new prices");
  await press("Send");
  await settle(6);
  const [[, channel, input] = []] = asked(state, "chat.post");
  const { body, threadId } = input as { body: string; threadId: string };
  expect(body).toBe("Use the new prices");
  expect(words()).toContain("Sent to Ada");
  await press("Open");
  await settle(4);
  expect(phone.opened).toEqual([`/chat/${channel}?thread=${threadId}`]);
});

test("what somebody said there and I haven't read stands in the glass, and leads there", async () => {
  const conversation = conversationOf(1);
  const state = seedState();
  const at = { channelId: conversation.channelId, threadId: conversation.rootId };
  state.messages.push(message({ ...at, author: JOAO, body: "**Closed** on Friday" }));
  await open(
    { conversation },
    {
      state,
      server: (api) =>
        Object.assign(api, {
          reads: {
            ...api.reads,
            unreadTasks: async () => {
              const { id } = await api.issues.get(ORG_ID, 129);
              return [{ issueId: id, number: 129, title: "", unread: 1, mentions: 0 }];
            },
          },
        }),
    },
  );
  await press("João: Closed on Friday");
  await settle(4);
  expect(phone.opened).toEqual([`/chat/${at.channelId}?thread=${at.threadId}`]);
});

test("who may not write there still reads what was said, and has no glass where nothing was", async () => {
  await open({}, { state: quiet() });
  expect(controls()).not.toContain(TALK);
  const conversation = conversationOf(2);
  await open({ conversation }, { state: quiet() });
  await press(TALK);
  await settle(4);
  expect(phone.opened).toEqual([`/chat/${conversation.channelId}?thread=${conversation.rootId}`]);
});

test("a task opened from the list stands at once with what the list knew, while its own read is on its way", async () => {
  await open(
    {},
    {
      ui: <Stacked first={<IssuesScreen />} screens={{ "/issues/[id]": Task }} />,
      server: (api) => {
        const { list } = api.issues;
        api.issues.list = async (...args) =>
          (await list(...args)).map((i) => (i.number === 129 ? { ...i, title: "Shelves" } : i));
        api.issues.get = () => new Promise(() => {});
      },
    },
  );
  await press(/^Shelves/);
  expect(words()).toContain("Shelves");
  expect(tile("Assignee")).toBe("Assignee: Ada");
});

test("the task's name is written from the page's menu", async () => {
  const { sent } = await open();
  await press("More options");
  await press("Edit the title");
  await type("Edit the title", "Shelves for the shop");
  await press("Save");
  await settle(4);
  expect(sent).toEqual([{ title: "Shelves for the shop" }]);
  expect(words()).toContain("Shelves for the shop");
});

test("a merge by somebody with no account here goes by their GitHub name, not by who linked the pull request", async () => {
  await open(
    {},
    {
      server: (api) => {
        api.issues.activity = async () => [
          {
            id: "merged",
            kind: "event",
            event: "pr_merged",
            author: JOAO,
            text: "octo-dev merged pull request #42",
            textCode: "pr_merged",
            textParams: { login: "octo-dev", number: "42" },
            createdAt: new Date().toISOString(),
          },
        ];
      },
    },
  );
  expect(words()).toContain("octo-dev merged PR #42");
  expect(words()).not.toContain("João");
});
