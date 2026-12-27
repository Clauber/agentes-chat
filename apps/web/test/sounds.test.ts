import { beforeAll, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();
// The window is shared by every test file in the run: the browser's case, unless a test says it is the desktop app.
beforeAll(() => {
  delete (window as { __agentesDesktop?: unknown }).__agentesDesktop;
});

/** Web Audio as far as the app's sounds use it: counts what starts, resumes and suspends. */
class FakeAudio {
  static made: FakeAudio[] = [];
  /** How a new context starts: suspended in a browser before a click, running where audio may start by itself. */
  static initial: "suspended" | "running" = "suspended";
  state: "suspended" | "running" = FakeAudio.initial;
  currentTime = 0;
  destination = {};
  started = 0;
  /** When each sound was scheduled to start, on the context's clock. */
  startedAt: number[] = [];
  resumes = 0;
  suspends = 0;
  constructor() {
    FakeAudio.made.push(this);
  }
  createGain() {
    return { gain: { value: 1 }, connect() {} };
  }
  createBuffer(_channels: number, length: number, rate: number) {
    return { duration: length / rate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const audio = this;
    return {
      buffer: null,
      connect() {},
      start(when = 0) {
        audio.started++;
        audio.startedAt.push(when);
      },
    };
  }
  resume() {
    this.resumes++;
    this.state = "running";
    return Promise.resolve();
  }
  suspend() {
    this.suspends++;
    this.state = "suspended";
    return Promise.resolve();
  }
}
(globalThis as { AudioContext?: unknown }).AudioContext = FakeAudio;

const { installSounds } = await import("../src/lib/sounds");
const { playSound } = await import("@agenteschat/client/lib/sounds");

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("audio is on only to play, and a sound after it comes back on starts once the device is awake", async () => {
  installSounds();
  // Before the person's first click or key nothing plays.
  playSound("mention");
  const audio = FakeAudio.made[0];
  expect(audio?.started).toBe(0);
  window.dispatchEvent(new Event("pointerdown"));
  await wait(0);
  expect(audio?.state).toBe("running");
  // Nothing to play yet: the device is let go.
  await wait(3100);
  expect(audio?.state).toBe("suspended");
  expect(audio?.suspends).toBe(1);
  // A sound turns it on again and plays, its start past the device's wake, then it goes off once the sound is over.
  playSound("reply");
  await wait(0);
  expect(audio?.state).toBe("running");
  expect(audio?.started).toBe(1);
  expect(audio?.startedAt[0]).toBeGreaterThan(0.1);
  // A sound lasts under 1.6 s (sfx.test.ts), then 3 s more.
  await wait(4800);
  expect(audio?.state).toBe("suspended");
  expect(audio?.suspends).toBe(2);
  // A click wakes it ahead of the sound it brings: that sound, once the device is up, starts at once.
  window.dispatchEvent(new Event("pointerdown"));
  await wait(0);
  expect(audio?.state).toBe("running");
  expect(audio?.resumes).toBe(3);
  await wait(150);
  playSound("approved");
  expect(audio?.startedAt[1]).toBe(0);
  // Typing wakes it too, so the send on Enter that follows plays at once.
  await wait(4800);
  expect(audio?.state).toBe("suspended");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
  await wait(0);
  expect(audio?.state).toBe("running");
  await wait(150);
  playSound("send");
  expect(audio?.startedAt[2]).toBe(0);
  expect(FakeAudio.made).toHaveLength(1);
}, 20_000);

test("a ring plays before any click or key: a tab reloaded in the background still rings", async () => {
  FakeAudio.made = [];
  // A second copy of the module, before any click (the first test's click switched the first copy's audio on).
  const again = "../src/lib/sounds.ts?ring";
  const fresh: typeof import("../src/lib/sounds") = await import(again);
  fresh.installSounds();
  playSound("mention");
  const audio = FakeAudio.made[0];
  await wait(0);
  expect(audio?.started).toBe(0);
  playSound("ring");
  await wait(0);
  expect(audio?.started).toBe(1);
});

test("in the desktop app any sound plays before a click or key: a page it reloaded by itself (an update) isn't silent", async () => {
  FakeAudio.made = [];
  const app = window as { __agentesDesktop?: unknown };
  app.__agentesDesktop = { platform: "windows" };
  try {
    // A third copy of the module, as the desktop app's page starts it: nothing clicked yet.
    const again = "../src/lib/sounds.ts?desktop";
    const fresh: typeof import("../src/lib/sounds") = await import(again);
    fresh.installSounds();
    playSound("mention");
    await wait(0);
    expect(FakeAudio.made[0]?.started).toBe(1);
  } finally {
    delete app.__agentesDesktop;
  }
});

test("a context that starts running still lets the device wake before the first sound", async () => {
  FakeAudio.made = [];
  FakeAudio.initial = "running";
  const app = window as { __agentesDesktop?: unknown };
  app.__agentesDesktop = { platform: "windows" };
  // The clock stands still: the first play also synthesizes its sound, which counts toward the device's wake and on a
  // busy machine takes long enough to move the start under the bound below.
  const clock = spyOn(performance, "now").mockReturnValue(1000);
  try {
    // A fourth copy of the module, as the desktop app's page starts it: its web view makes the context running.
    const again = "../src/lib/sounds.ts?running";
    const fresh: typeof import("../src/lib/sounds") = await import(again);
    fresh.installSounds();
    playSound("mention");
    const audio = FakeAudio.made[0];
    expect(audio?.resumes).toBe(0);
    expect(audio?.started).toBe(1);
    expect(audio?.startedAt[0]).toBeGreaterThan(0.1);
  } finally {
    clock.mockRestore();
    FakeAudio.initial = "suspended";
    delete app.__agentesDesktop;
  }
});
