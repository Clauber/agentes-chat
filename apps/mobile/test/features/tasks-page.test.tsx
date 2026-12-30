import { expect, test } from "bun:test";
import { type ApiClient, ApiError, type Issue } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { asked, controls, meWithRole, phone, press, pull, seedState, show, type, words } from "../render";

const { IssuesScreen } = await import("../../src/features/issues/IssuesScreen");

const ME = { type: "person" as const, id: "u-walter" };
const TASKS: Record<number, Partial<Issue> & { title: string }> = {
  128: { title: "Plan", status: "done" },
  129: { title: "Shelves", status: "in_progress" },
  130: { title: "Labels", status: "in_progress" },
  131: { title: "Coupon", status: "in_review" },
  132: { title: "Menu", status: "todo", assignees: [ME] },
};

/** The workspace's tasks: one in review, two being done, one of mine to do, one done today. */
async function open(state = seedState(), more: (api: ApiClient) => void = () => {}) {
  await show(<IssuesScreen />, {
    state,
    server: (api) => {
      more(api);
      const { list } = api.issues;
      api.issues.list = async (...args) =>
        (await list(...args))
          .filter((i) => i.number in TASKS)
          .map((i) => ({ ...i, updatedAt: new Date().toISOString(), ...TASKS[i.number] }));
    },
  });
  return state;
}
/** The tasks on the page, in the order they stand. */
const rows = () => {
  const said = words();
  return Object.values(TASKS)
    .map((task) => task.title)
    .filter((title) => said.includes(title))
    .sort((a, b) => said.indexOf(a) - said.indexOf(b));
};

test("the words over the list keep everyone's open tasks, mine with how many, or the ones done", async () => {
  await open();
  expect(words()).toMatch(/In review.*In progress.*To do/s);
  expect(rows()[0]).toBe("Coupon");
  expect(rows()).not.toContain("Plan");
  await press("For me, 1");
  expect(rows()).toEqual(["Menu"]);
  await press("Done");
  expect(rows()).toEqual(["Plan"]);
  expect(words()).toContain("Done today");
});

test("the menu turns the list into the board, whose stages take the words' place, and the choice is kept", async () => {
  await open();
  await press("More options");
  await press("Board");
  expect(controls().filter((name) => /^(To do|In progress|In review|Done)(, \d)?$/.test(name))).toHaveLength(4);
  expect(rows()).toContain("Plan");
  await open();
  expect(controls()).not.toContain("For me, 1");
  await press("More options");
  await press("List");
  expect(controls()).toContain("For me, 1");
});

test("the search looks in every task, done ones too, by its words or its number, and gives the page back", async () => {
  await open(withRightHand(seedState()));
  await press("Search tasks");
  await type("Search tasks", "pla");
  expect(rows()).toEqual(["Plan"]);
  await type("Search tasks", "nothing like it");
  expect(rows()).toEqual([]);
  await type("Search tasks", "#131");
  expect(rows()).toEqual(["Coupon"]);
  await press("Clear search");
  expect(rows().length).toBeGreaterThan(2);
});

test("the page's glass asks the right hand for something, in their conversation", async () => {
  const state = await open(withRightHand(seedState()));
  await press("Ask the team for something");
  await type("Ask the team for something", "Photos of the new shelves by Friday");
  await press("Send");
  const [[, , sent] = []] = asked(state, "chat.post");
  expect(sent).toMatchObject({ body: "Photos of the new shelves by Friday" });
  expect(asked(state, "dms.open").at(-1)?.at(-1)).toMatchObject({ agentId: LODI_ID });
  expect(words()).toContain("Sent to Lodi");
  expect(phone.opened).toEqual([]);
});

test("a new task is written where the page asks: of the project in sight, and what was asked there waits", async () => {
  const project = { id: "p-1", name: "Spring", color: "graphite", archived: false, open: 1 } as const;
  await open(withRightHand(seedState()), (api) => {
    api.issues.projects = async () => ({ projects: [project], unfiled: 0 });
  });
  await press("More options");
  await press(/^Project/);
  await press(/^Spring/);
  await press("Ask the team for something");
  await type("Ask the team for something", "Photos of the new shelves");
  await press("New task");
  expect(controls()).toContain("Spring, Project");
  await press("Close");
  // The page's own glass, at rest: what was typed there is on it, and its search beside.
  expect(words()).toContain("Photos of the new shelves");
  expect(controls()).toContain("Search tasks");
  expect(phone.opened).toEqual([]);
});

test("who may not write there still has the search, and no other way to begin a task", async () => {
  const state = withRightHand(seedState());
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "post");
  await open(state);
  expect(controls()).toContain("Search tasks");
  expect(controls()).not.toContain("New task");
  expect(controls()).not.toContain("Ask the team for something");
});

/** Two tasks nobody touched for a month, one of them past what the list reads; `count` is what the server counts. */
async function withIdle(count: () => number | Promise<number>, view: "list" | "board" = "list") {
  const idleSince = new Date(Date.now() - 47 * 86_400_000 - 60_000).toISOString();
  const state = seedState();
  await show(<IssuesScreen />, {
    state,
    server: (api) => {
      const { list } = api.issues;
      api.issues.idleCount = async (...args) => {
        state.calls.push({ method: "issues.idleCount", args });
        return count();
      };
      api.issues.list = async (orgId, filters = {}) => {
        const { idle, ...rest } = filters;
        const all = (await list(orgId, rest)).filter((i) => i.number in TASKS || (idle && i.number === 127));
        return all
          .map((i): Issue => {
            const old = i.number === 130 || i.number === 127;
            const over = i.number === 127 ? { title: "Old sign", status: "todo" as const } : TASKS[i.number];
            return { ...i, ...over, work: null, blocked: null, ...(old ? { idleSince } : {}) };
          })
          .filter((i) => !idle || i.idleSince);
      };
    },
  });
  if (view === "board") {
    await press("More options");
    await press("Board");
  }
  return state;
}

test("tasks nobody touched for a month say so and are counted over the list, which then shows only them", async () => {
  await withIdle(() => 2);
  expect(controls().find((name) => name.startsWith("Labels"))).toContain(" · Idle for 47 days");
  expect(controls().find((name) => name.startsWith("Shelves"))).not.toContain("Idle");
  await press("2 idle");
  expect(rows()).toEqual(["Labels"]);
  expect(words()).toContain("Old sign");
  await press("Team");
  expect(rows()).toContain("Shelves");
});

test("with none left everyone's tasks are back, and one more later doesn't narrow them again", async () => {
  let count = 2;
  await withIdle(() => count);
  await press("2 idle");
  expect(rows()).toEqual(["Labels"]);
  count = 0;
  await pull();
  expect(rows()).toContain("Shelves");
  count = 1;
  await pull();
  expect(controls()).toContain("1 idle");
  expect(rows()).toContain("Shelves");
});

test("none idle, or a server that doesn't count them, has no word for them; the board's cards say it too", async () => {
  await withIdle(() => 0);
  expect(controls().join()).not.toMatch(/\d idle/);
  await withIdle(() => Promise.reject(new ApiError(404, "not_found", "Not found")));
  expect(controls().join()).not.toMatch(/\d idle/);
  expect(rows()).toContain("Shelves");
  await withIdle(() => 2, "board");
  expect(controls().find((name) => name.includes("Labels"))).toContain("Idle for 47 days");
});
