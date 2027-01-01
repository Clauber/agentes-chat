import { expect, test } from "bun:test";
import { useState } from "react";
import { act } from "../../../packages/ui/node_modules/@testing-library/react";
import { show } from "./render";

const { useCoverScroll } = await import("../src/ui/cover");

test("a page whose bar is measured late is at rest under it, not pulled, whether its list says that it moved or not", async () => {
  let page = { down: () => 0, scroll: (_offset: number) => {}, measure: (_bar: number) => {} };
  function Page() {
    const [bar, measure] = useState(64);
    const { y, onScroll } = useCoverScroll(bar);
    const scroll = (offset: number) => onScroll({ nativeEvent: { contentOffset: { x: 0, y: offset } } } as never);
    page = { down: () => y.get(), scroll, measure };
    return null;
  }
  await show(<Page />);
  // An iPhone rests a list at minus the height of the bar over it.
  page.scroll(-64);
  expect(page.down()).toBe(0);
  page.scroll(-100);
  await act(async () => page.measure(100));
  expect(page.down()).toBe(0);
  await act(async () => page.measure(80));
  expect(page.down()).toBe(0);
  // Read further down, it stays where it is read.
  page.scroll(-50);
  await act(async () => page.measure(100));
  expect(page.down()).toBe(50);
});
