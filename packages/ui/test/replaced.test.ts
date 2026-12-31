import { expect, test } from "bun:test";
import { replacedCallout, replacedIn, replacedOf } from "../src/replaced";

const whole = {
  part: "",
  target: "Minutes of December 12",
  title: "Minutes of December 12",
  on: "2026-12-28",
  confirmedBy: "Ana Lima",
};

test("what is written is what is read back, for a page, a part and a page known by another title", () => {
  for (const note of [
    whole,
    { ...whole, part: "Delivery time" },
    { ...whole, target: "minutes-2", title: "Minutes" },
    { ...whole, on: null, confirmedBy: null },
  ]) {
    const [read] = replacedIn(`Intro\n\n${replacedCallout(note)}\n\nRest`);
    expect(read).toEqual({ ...note, lines: [2, 4] });
  }
});

test("any other quote, a callout with no page and code are only text", () => {
  expect(replacedOf(["[!note] Delivery time", "[[Minutes]]"])).toBeNull();
  expect(replacedOf(["[!replaced]", "by the new one"])).toBeNull();
  expect(replacedIn(`\`\`\`\n${replacedCallout(whole)}\n\`\`\``)).toEqual([]);
});
