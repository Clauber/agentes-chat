import { afterAll, beforeAll, expect, test } from "bun:test";
import { pageCursor } from "../src/cursor";

/** As much of a page as a cursor needs: things to draw with, which draw nothing. */
class Drawn {
  style: Record<string, string> = {};
  classList = { add() {}, remove() {}, toggle() {} };
  className = "";
  isConnected = true;
  width = 0;
  height = 0;
  constructor(private box = { left: 0, top: 0, width: 0, height: 0 }) {}
  append() {}
  replaceChildren() {}
  setAttribute() {}
  remove() {}
  getContext() {}
  animate() {
    return { cancel() {} };
  }
  getBoundingClientRect() {
    return this.box;
  }
}
const world = globalThis as Record<string, unknown>;
const page = {
  window: globalThis,
  innerWidth: 1_000,
  innerHeight: 800,
  matchMedia: () => ({ matches: false }),
  CSSStyleSheet: class {
    replaceSync() {}
  },
  document: { hidden: false, createElement: () => new Drawn(), createElementNS: () => new Drawn() },
};
const before = Object.keys(page).map((key) => [key, world[key]] as const);
beforeAll(() => void Object.assign(world, page));
afterAll(() => {
  for (const [key, was] of before)
    if (was === undefined) delete world[key];
    else world[key] = was;
});

test("an agent whose cursor is called elsewhere on its way still gets there", async () => {
  const cursor = pageCursor(new Drawn() as never, "Dev", new Drawn() as never, "#336699");
  const at = (left: number) => new Drawn({ left, top: 90, width: 80, height: 30 }) as never;
  void cursor.hold(at(40), "click");
  const arrived = cursor.travel(at(700), "click").then(() => "there");
  expect(await Promise.race([arrived, Bun.sleep(1_000).then(() => "on its way for good")])).toBe("there");
  cursor.remove();
});
