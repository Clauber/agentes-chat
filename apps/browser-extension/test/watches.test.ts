import { expect, test } from "bun:test";
import { looked, newWatch, told } from "../src/watches";

const HOUR = 3_600_000;
const asked = {
  agentId: "bia",
  url: "https://shop.example.com/p/9",
  title: "Kraft box",
  label: "",
  locator: { tries: ["#price"] },
  was: "R$ 3,10",
  when: { kind: "below" as const, value: 2.9 },
  every: 60,
};

test("a threshold is news once, and a change goes on from the new value", () => {
  const watch = looked(newWatch(asked, 0), "R$ 2,95", HOUR);
  expect(watch).toMatchObject({ next: 2 * HOUR, last: { at: HOUR, value: "R$ 2,95" } });
  expect(watch.news).toBeUndefined();
  const fell = looked(watch, "R$ 2,85", 2 * HOUR);
  expect(fell.news?.now).toBe("R$ 2,85");
  expect(told(fell)).toBeNull();
  const any = looked(newWatch({ ...asked, when: { kind: "change" } }, 0), "R$ 3,20", HOUR);
  const on = told(any);
  expect(on).toMatchObject({ was: "R$ 3,20" });
  expect(on && looked(on, "R$ 3,20", 2 * HOUR).news).toBeUndefined();
});

test("a value out of sight is looked for sooner, forgiven once seen, and given up on the third time", () => {
  let watch = looked(newWatch(asked, 0), null, HOUR);
  expect(watch.next - HOUR).toBeLessThan(HOUR / 2);
  expect(looked(watch, "R$ 3,10", HOUR).misses).toBe(0);
  watch = looked(watch, null, HOUR);
  expect(watch.news).toBeUndefined();
  watch = looked(watch, null, HOUR);
  expect(watch.news?.now).toBeNull();
  expect(told(watch)).toBeNull();
});
