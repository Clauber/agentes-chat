import { expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { ADA_ID, controls, phone, press, Stacked, show, swipeBack, type, words } from "../render";

const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");
const { IssueScreen } = await import("../../src/features/issues/IssueScreen");

test("a new task given to a person and an agent is the person's too, and the agent starts on it", async () => {
  const made: unknown[] = [];
  const started: unknown[] = [];
  await show(<NewIssueForm />, {
    server: (api) => {
      const { create, askAgent } = api.issues;
      api.issues.askAgent = async (...args) => {
        started.push(args.at(-1));
        return askAgent(...args);
      };
      api.issues.create = async (...args) => {
        made.push(args.at(-1));
        return create(...args);
      };
    },
  });
  await type("Title", "Ship it");
  await press("Nobody");
  await press("You");
  await press(/^Ada/);
  await press("Close");
  await press("Create");
  expect(made).toMatchObject([{ assignees: [{ type: "person", id: "u-walter" }] }]);
  expect(started).toEqual([ADA_ID]);
});

test("a task begun from an agent starts with it on the task, and leaves without a question while nothing is written", async () => {
  const started: unknown[] = [];
  const open = () =>
    show(<Stacked first={<NewIssueForm />} screens={{}} />, {
      params: { agent: ADA_ID },
      server: (api) => {
        const { askAgent } = api.issues;
        api.issues.askAgent = async (...args) => {
          started.push(args.at(-1));
          return askAgent(...args);
        };
      },
    });
  await open();
  await type("Title", "Ship it");
  await press("Create");
  expect(started).toEqual([ADA_ID]);
  await open();
  await swipeBack();
  expect(phone.back).toBe(1);
});

test("a new task can be a colleague's", async () => {
  const made: unknown[] = [];
  await show(<NewIssueForm />, {
    server: (api) => {
      const { create } = api.issues;
      api.issues.create = async (...args) => {
        made.push(args.at(-1));
        return create(...args);
      };
    },
  });
  await type("Title", "Ship it");
  await press("Nobody");
  expect(controls().filter((name) => /^(You|João)/.test(name))).toEqual(["You", "João, @joao"]);
  await press("João, @joao");
  await press("Close");
  await press("Create");
  expect(made).toMatchObject([{ assignees: [{ type: "person", id: "u-joao" }] }]);
});

test("a colleague who has the task is offered once, and one the server refuses is taken back with why", async () => {
  await show(<IssueScreen number={129} />, {
    server: (api) => {
      const { get } = api.issues;
      api.issues.get = async (...args) => ({ ...(await get(...args)), assignees: [{ type: "person", id: "u-joao" }] });
      api.issues.update = async () => {
        throw new ApiError(400, "issue.assignee_outside", "They can't see this task");
      };
    },
  });
  const picked = (name: string) => controls().filter((said) => said.startsWith(name)).length;
  await press(/^Assignee: /);
  expect(picked("João")).toBe(1);
  await press("You");
  expect(words()).toContain("This person can't see this task.");
});
