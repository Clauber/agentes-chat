import { expect, test } from "bun:test";
import { ADA_ID, phone, press, Stacked, show, swipeBack, type } from "../render";

const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");
const { TaskPickScreen } = await import("../../src/features/issues/TaskPickScreen");

test("a new task given to a person and an agent is the person's too, and the agent starts on it", async () => {
  const made: unknown[] = [];
  const started: unknown[] = [];
  await show(<Stacked first={<NewIssueForm />} screens={{ "/issues/pick": TaskPickScreen }} />, {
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
  await swipeBack();
  await press("Create");
  expect(made).toMatchObject([{ assignees: [{ type: "person", id: "u-walter" }] }]);
  expect(started).toEqual([ADA_ID]);
});

test("a task begun from an agent starts with it on the task, and leaves without a question while nothing is written", async () => {
  const started: unknown[] = [];
  const open = () =>
    show(<Stacked first={<NewIssueForm />} screens={{ "/issues/pick": TaskPickScreen }} />, {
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
