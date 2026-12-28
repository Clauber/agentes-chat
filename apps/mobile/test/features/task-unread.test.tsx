import { expect, test } from "bun:test";
import type { Issue, UnreadTask } from "@agenteschat/client";
import { controls, ORG_ID, phone, press, seedState, show, words } from "../render";

const { IssuesScreen } = await import("../../src/features/issues/IssuesScreen");

/** The tasks list, with two replies I haven't read in #131's conversation. */
async function open(over: Partial<Issue> = {}, counts: Partial<UnreadTask> = {}) {
  await show(<IssuesScreen />, {
    state: seedState(),
    server: (api) => {
      const { list, get } = api.issues;
      const changed = (i: Issue) => (i.number === 131 ? { ...i, title: "Fix the login", ...over } : i);
      api.issues.list = async (...args) => (await list(...args)).map(changed);
      api.issues.get = async (...args) => changed(await get(...args));
      if (api.reads)
        api.reads.unreadTasks = async () => {
          const { id } = await get(ORG_ID, 131);
          return [{ issueId: id, number: 131, title: "Fix the login", unread: 2, mentions: 0, ...counts }];
        };
    },
  });
}
const row = () => controls().filter((name) => name.startsWith("Fix the login"));
const NOT_SHOWN = "Unread, not shown below";

test("a task with replies I haven't read says so on its own row in the list, mentions of me too", async () => {
  await open();
  expect(row()).toHaveLength(1);
  expect(row()[0]).toMatch(/, 2 unread messages$/);
  expect(words()).not.toContain(NOT_SHOWN);
  await open({}, { mentions: 1 });
  expect(row()[0]).toMatch(/, 2 unread messages, 1 mention/);
});

test("one the list leaves out (canceled) comes first under its own header, and so does one no list has", async () => {
  await open({ status: "canceled" });
  expect(words()).toMatch(new RegExp(`${NOT_SHOWN}.*Fix the login.*In review`, "s"));
  expect(row()).toHaveLength(1);
  expect(row()[0]).toMatch(/, 2 unread messages$/);
  // Nothing is known of it but its number.
  await open({}, { issueId: "archived", number: 7 });
  expect(words()).toMatch(new RegExp(`${NOT_SHOWN}.*#7 · 2 unread messages.*In review`, "s"));
  await press("Fix the login, 2 unread messages");
  expect(phone.opened.at(-1)).toBe("/issues/7");
});
