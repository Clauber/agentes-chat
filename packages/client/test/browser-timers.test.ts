import { afterEach, beforeEach, expect, test } from "bun:test";
import { BUTTON, PointerLine } from "../src/lib/screen-input";
import { HOLD_MS, Trackpad } from "../src/lib/trackpad";

/** A browser's timers refuse to be called as another object's own; Bun's take anything. */
const real = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
const asBrowser = (timer: (...args: never[]) => unknown) =>
  function (this: unknown, ...args: never[]) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    return timer(...args);
  };
beforeEach(() => {
  Object.assign(globalThis, { setTimeout: asBrowser(real.set as never), clearTimeout: asBrowser(real.clear as never) });
});
afterEach(() => {
  Object.assign(globalThis, { setTimeout: real.set, clearTimeout: real.clear });
});

const after = (ms: number) => new Promise((done) => real.set(done, ms));

test("the pointer's own timers run in a browser: the newest move goes at the next tick", async () => {
  const sent: number[][] = [];
  const line = new PointerLine((x, y, buttons) => sent.push([x, y, buttons]));
  line.move(1, 1);
  line.move(2, 2);
  line.move(3, 3);
  await after(40);
  line.stop();
  expect(sent).toEqual([
    [1, 1, BUTTON.none],
    [3, 3, BUTTON.none],
  ]);
});

test("the trackpad's own timers run in a browser: a finger held still presses, and one that goes away doesn't", async () => {
  const acts: string[] = [];
  const pad = new Trackpad({ move: () => {}, act: (act) => acts.push(act), wheel: () => {} });
  pad.down(1, 50, 50, 0);
  pad.up(1, 10);
  expect(acts).toEqual(["click"]);
  await after(HOLD_MS + 60);
  expect(acts).toEqual(["click"]);
  pad.down(1, 50, 50, 5000);
  await after(HOLD_MS + 60);
  expect(acts).toEqual(["click", "press"]);
});
