import { expect, test } from "bun:test";
import type { Issue } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { asked, controls, meWithRole, phone, press, seedState, show, type, words } from "../render";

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
async function open(state = seedState()) {
  await show(<IssuesScreen />, {
    state,
    server: (api) => {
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

test("who may not write there still has the search, and no other way to begin a task", async () => {
  const state = withRightHand(seedState());
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "post");
  await open(state);
  expect(controls()).toContain("Search tasks");
  expect(controls()).not.toContain("New task");
  expect(controls()).not.toContain("Ask the team for something");
});
