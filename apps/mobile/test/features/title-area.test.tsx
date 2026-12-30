import { expect, test } from "bun:test";
import { controls, field, press, show, type, words } from "../render";

const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");

test("a name pasted over several lines is one line of words, and one too long says so and makes nothing", async () => {
  const made: unknown[] = [];
  await show(<NewIssueForm />, {
    server: (api) => {
      const { create } = api.issues;
      api.issues.create = async (...sent) => {
        made.push(sent.at(-1));
        return create(...sent);
      };
    },
  });
  await type("Title", "x".repeat(301));
  expect(field("Title").value).toHaveLength(301);
  expect(words()).toContain("301");
  expect(controls()).toContain("Create (off)");

  await type("Title", "Order the shelves\r\nfor the\n\nnew store");
  await press("Create");
  expect(made).toMatchObject([{ title: "Order the shelves for the new store" }]);
});
