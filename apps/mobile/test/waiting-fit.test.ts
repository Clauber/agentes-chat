import { expect, test } from "bun:test";
import { fitsStrip, linesOf } from "../src/features/shared/waiting-fit";

const WIDTH = 330;
const short = {
  title: "Update the description of PR #128",
  words: [
    "acme/shop",
    "The checks passed, the reviewer said yes, and the text still speaks of the product's old name.",
  ],
};

test("a strip decides in place what it shows whole, and sends the rest to be read", () => {
  expect(fitsStrip(short, WIDTH, 1, "ios")).toBe(true);
  expect(fitsStrip(short, WIDTH, 1, "android")).toBe(true);
  // As long as an agent may write it (1000 characters).
  const long = "The supplier asked for the new address before Friday. ".repeat(18);
  expect(fitsStrip({ ...short, words: [null, long, undefined] }, WIDTH, 1, "ios")).toBe(false);
  expect(fitsStrip({ ...short, title: long }, WIDTH, 1, "ios")).toBe(false);
});

test("at a larger text, or on a narrower card, less of it fits", () => {
  expect(fitsStrip(short, WIDTH, 2, "ios")).toBe(false);
  expect(fitsStrip(short, 180, 1, "ios")).toBe(false);
});

test("a paragraph starts on a line of its own, and Chinese takes twice the room of its letters", () => {
  expect(linesOf("One.\n\nTwo.\nThree.", 300, 16)).toBe(3);
  expect(linesOf("供应商要求在周五之前提供新地址，否则订单将被取消。", 200, 16)).toBeGreaterThan(
    linesOf("The supplier wants the", 200, 16),
  );
});
