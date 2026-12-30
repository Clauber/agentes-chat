import { expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { useScrollSides } from "../src";

/** A row whose last group opens: the row and its first child keep their size. */
function Row({ open, late }: { open: boolean; late: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} data-testid="row" data-more={useScrollSides(ref)}>
      <div>first</div>
      <div data-testid="last">{open && "rows"}</div>
      {late && <div data-testid="late">late</div>}
    </div>
  );
}

test("the end fades once a later child grows, and once a child comes in or goes", async () => {
  const was = globalThis.ResizeObserver;
  const watched = new Set<Element>();
  let pending: Element[] = [];
  let report = (_: Element[]) => {};
  globalThis.ResizeObserver = class {
    constructor(callback: (entries: { target: Element }[]) => void) {
      report = (nodes) => callback(nodes.map((target) => ({ target })));
    }
    observe(node: Element) {
      watched.add(node);
      pending.push(node);
    }
    unobserve(node: Element) {
      watched.delete(node);
    }
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  /** As the browser: what is newly watched is reported, and what is watched when its size changes. */
  const frame = (...resized: Element[]) =>
    act(async () => {
      await Promise.resolve();
      const nodes = [...pending, ...resized].filter((node) => watched.has(node));
      pending = [];
      if (nodes.length) report(nodes);
    });
  try {
    const { getByTestId, rerender, unmount } = render(<Row open={false} late={false} />);
    const row = getByTestId("row");
    const holds = (scrollWidth: number) =>
      Object.defineProperties(row, {
        clientWidth: { configurable: true, value: 390 },
        scrollWidth: { configurable: true, value: scrollWidth },
      });
    holds(390);
    await frame();
    expect(row.dataset.more).toBeUndefined();
    rerender(<Row open late={false} />);
    holds(700);
    await frame(getByTestId("last"));
    expect(row.dataset.more).toBe("end");
    rerender(<Row open={false} late={false} />);
    holds(390);
    await frame(getByTestId("last"));
    expect(row.dataset.more).toBeUndefined();
    rerender(<Row open={false} late />);
    holds(500);
    await frame();
    expect(row.dataset.more).toBe("end");
    rerender(<Row open={false} late={false} />);
    holds(390);
    await frame();
    expect(row.dataset.more).toBeUndefined();
    unmount();
    expect(watched.size).toBe(0);
  } finally {
    globalThis.ResizeObserver = was;
  }
});
