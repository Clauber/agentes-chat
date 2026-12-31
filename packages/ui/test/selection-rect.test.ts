import { afterEach, expect, spyOn, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { selectionRect } from "../src/selection-rect";

const undo: (() => void)[] = [];
afterEach(() => {
  for (const back of undo.splice(0)) back();
  document.body.replaceChildren();
});

test("the words are found on their own line where the browser gives no `font` shorthand", () => {
  // WebKit reads the shorthand as "" while the text has a font-size-adjust, as the apps' body does.
  const computed = globalThis.getComputedStyle;
  const style = spyOn(globalThis, "getComputedStyle").mockImplementation(
    (el) =>
      new Proxy(computed(el), {
        get: (cs, p) => (p === "font" ? "" : Reflect.get(cs, p, cs)),
      }),
  );
  // The test DOM lays nothing out: a line is as tall as the copy's own line height, or the page's when it has none.
  const rects = spyOn(HTMLSpanElement.prototype, "getClientRects").mockImplementation(function (this: HTMLSpanElement) {
    const copy = this.parentElement as HTMLElement;
    const height = Number.parseFloat(copy.style.lineHeight) || 24;
    const before = copy.textContent?.slice(0, copy.textContent.indexOf(this.textContent ?? "")) ?? "";
    const top = Number.parseFloat(copy.style.top) + (before.split("\n").length - 1) * height;
    return [new DOMRect(0, top, 10, height)] as unknown as DOMRectList;
  });
  undo.push(
    () => style.mockRestore(),
    () => rects.mockRestore(),
  );
  const el = document.createElement("textarea");
  el.style.lineHeight = "20px";
  el.value = "one\ntwo\nthree\nfour";
  el.getBoundingClientRect = () => new DOMRect(0, 100, 300, 200);
  document.body.append(el);
  const at = el.value.indexOf("four");
  expect(selectionRect(el, at, at + 4)).toMatchObject({ top: 160, bottom: 180 });
});
