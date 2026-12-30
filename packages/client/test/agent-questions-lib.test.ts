import { expect, test } from "bun:test";
import { questionEmailOf } from "../src/lib/agent-questions";

const emailLine = '"Rui Prado <rui@example.net>": "Shipping"';
const parts = { emailLine, emailFrom: "Rui Prado <rui@example.net>", emailSubject: "Shipping" };

test("a question asked for an email: who wrote, the subject, and the reason without the server's line", () => {
  const said = { from: parts.emailFrom, subject: "Shipping" };
  expect(questionEmailOf({ ...parts, why: `${emailLine}\n\nHe pays first.` })).toEqual({
    ...said,
    why: "He pays first.",
  });
  expect(questionEmailOf({ ...parts, why: emailLine })).toEqual({ ...said, why: "" });
  // Its notification's, which says nothing twice.
  expect(questionEmailOf({ ...parts, emailLine: undefined, why: "He pays first." })).toEqual({
    ...said,
    why: "He pays first.",
  });
});

test("a card from before the parts says its line whole, once", () => {
  expect(questionEmailOf({ emailLine, why: `${emailLine}\n\nHe pays first.` })).toEqual({
    from: emailLine,
    subject: "",
    why: "He pays first.",
  });
});

test("any other question is asked for no email", () => {
  expect(questionEmailOf({ why: "Good morning, team! The review is at three." })).toBeNull();
  expect(questionEmailOf(undefined)).toBeNull();
});
