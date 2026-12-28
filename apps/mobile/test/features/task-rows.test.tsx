import { expect, test } from "bun:test";
import type { Issue } from "@agenteschat/client";
import { ADA_ID, on, pressable, show } from "../render";

const { IssuesScreen } = await import("../../src/features/issues/IssuesScreen");

const open = async (over: Partial<Issue>) => {
  await show(<IssuesScreen />, {
    server: (api) => {
      const { list } = api.issues;
      api.issues.list = async (...args) =>
        (await list(...args)).map((i) => (i.number === 129 ? { ...i, title: "Fix the `login` **now**", ...over } : i));
    },
  });
  const row = pressable(/^Fix the login now/) as HTMLElement;
  return { name: row.getAttribute("aria-label"), on: on(row) };
};
const dueDate = "2099-05-04";
const work = (state: NonNullable<Issue["work"]>["state"], tool?: string) => ({
  work: {
    agentId: ADA_ID,
    runId: "r1",
    state,
    since: "2026-01-01T00:00:00Z",
    steps: tool ? [{ tool, at: "2026-01-01T00:00:00Z" }] : [],
  },
});

test("a task's row says in one sentence how it stands, and when it is for at the end of its title", async () => {
  const running = await open({ dueDate, blocked: null, ...work("running", "web_search") });
  running.on.getByText("Fix the login now");
  running.on.getByText(/^Ada is .*…$/);
  running.on.getByText(/^May 4/);
  expect((await open({ dueDate, ...work("waiting_approval") })).name).toMatch(
    /^Fix the login now, Ada is waiting for you, May 4/,
  );
  // Nothing to say of it: who has it.
  expect((await open({ dueDate, work: null, blocked: null })).name).toMatch(/^Fix the login now, Ada, May 4/);
  // Several have it: the sentence is of the one at work, and the others are named too.
  const people = [
    { type: "agent" as const, id: ADA_ID },
    { type: "person" as const, id: "u-joao" },
  ];
  const several = await open({ dueDate: null, blocked: null, assignees: people, ...work("waiting_input") });
  expect(several.name).toBe("Fix the login now, Ada and João, Ada is waiting for you");
});
