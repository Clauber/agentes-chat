import { beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * What an Android phone decides about each push of a call, in the app's own native code (`RingBook`), compiled and run
 * here: CI's machines have a JDK. Without one there is nothing to run it with.
 */
const javac = Bun.which("javac");
const java = Bun.which("java");
const rings = test.skipIf(!process.env.CI && !(javac && java));

const MODULE = join(import.meta.dir, "../modules/push-faces/android/src");
const PACKAGE = "java/chat/agentes/pushfaces";
let out = "";
beforeAll(() => {
  if (!javac) return;
  out = mkdtempSync(join(tmpdir(), "ring-book-"));
  const files = [`main/${PACKAGE}/RingBook.java`, `test/${PACKAGE}/RingBookCheck.java`];
  const made = Bun.spawnSync([javac, "-d", out, ...files.map((f) => join(MODULE, f))]);
  if (!made.success) throw new Error(made.stderr.toString());
});
const story = (...steps: string[]) => {
  const ran = Bun.spawnSync([java ?? "java", "-cp", out, "chat.agentes.pushfaces.RingBookCheck", ...steps]);
  if (!ran.success) throw new Error(ran.stderr.toString());
  return ran.stdout.toString().trimEnd().split("\n");
};

const NOW = Date.UTC(2030, 0, 1, 12);
const at = (ms: number) => NOW + ms;
const iso = (ms: number) => new Date(at(ms)).toISOString();
const ring = (id: string, where: "front" | "back", ms = 0, endsAt = iso(45_000)) =>
  `push call_incoming ${id} ${endsAt} - - ${where} ${at(ms)}`;
const up = (ms: number) => `goesUp r1 ${at(ms)}`;
const over = (id: string, ms: number) => `push call_ring_over - - - ${id} back ${at(ms)}`;
const missed = (line: string, ms: number) => `push call_missed m1 - ${line} - back ${at(ms)}`;

rings("a ring's push rings once; the same one again adds nothing, and the open app hears it itself", () => {
  expect(story(ring("r1", "back"), ring("r1", "back", 5000), ring("r2", "front"), ring("r2", "back", 100))).toEqual([
    "RING",
    "NOTHING",
    "APP",
    "NOTHING",
  ]);
});

rings("any other push is shown as today", () => {
  expect(story(`push dm n1 - - - back ${at(0)}`)).toEqual(["AS_TODAY"]);
});

rings(
  "pushed again and again with no end, it rings once, goes on from push to push, and stops 12 s after the last",
  () => {
    const again = (ms: number, where: "front" | "back" = "back", id = "r1") => ring(id, where, ms, "-");
    const twice = [again(0), up(0), again(5000), "restart", again(10_000), `left r1 ${at(12_000)}`];
    expect(story(...twice, `left r1 ${at(22_000)}`)).toEqual(["RING", "true", "NOTHING", "NOTHING", "10000", "0"]);
    // One that comes after all rings anew.
    expect(story(again(0), up(0), "gone r1", again(13_000), up(13_000))).toEqual(["RING", "true", "RING", "true"]);
    // Never past the 45 s a server rings.
    const long = [0, 10_000, 20_000, 30_000, 40_000].map((ms) => again(ms));
    expect(story(...long, `left r1 ${at(40_000)}`, again(46_000), `left r1 ${at(46_000)}`).slice(5)).toEqual([
      "5000",
      "RING",
      "0",
    ]);
    // Declined or answered here, or over: never again.
    expect(story(again(0), up(0), `end r1 ${at(1000)}`, again(5000), "restart", again(45_000))).toEqual([
      "RING",
      "true",
      "true",
      "NOTHING",
      "NOTHING",
    ]);
    // The open app hears each, and the notification takes over as it leaves.
    expect(story(again(0, "front"), again(5000, "front"), `goOn ${at(6000)}`, up(6000), again(10_000))).toEqual([
      "APP",
      "APP",
      "[r1]",
      "true",
      "NOTHING",
    ]);
  },
);

rings("of several pushes that come together one posts it, also with the app leaving the screen as they come", () => {
  const push = (ms: number, where: "front" | "back" = "back") => ring("r1", where, ms, "-");
  // Each is told to ring before the first one has.
  expect(story(push(0), push(10), push(20), up(30), up(40), up(50), push(5000))).toEqual([
    ...["RING", "RING", "RING"],
    ...["true", "false", "false"],
    "NOTHING",
  ]);
  expect(story(push(0, "front"), `goOn ${at(1000)}`, push(1010), up(1020), up(1030))).toEqual([
    ...["APP", "[r1]", "RING"],
    ...["true", "false"],
  ]);
  expect(story(ring("r1", "back"), `end r1 ${at(10)}`, up(20))).toEqual(["RING", "true", "false"]);
});

rings("one past its time is named once, to be taken down, also by a process that never posted it", () => {
  const push = (ms: number) => ring("r1", "back", ms, "-");
  const steps = [push(0), up(0), "restart", push(5000), `lapsed ${at(16_999)}`, `lapsed ${at(17_000)}`];
  expect(story(...steps, `lapsed ${at(17_001)}`)).toEqual(["RING", "true", "NOTHING", "[]", "[r1]", "[]"]);
  // Nor one that was ended, or that the open app's own screen rings for.
  expect(story(push(0), up(0), `end r1 ${at(1)}`, `lapsed ${at(20_000)}`)).toEqual(["RING", "true", "true", "[]"]);
  expect(story(push(0), up(0), "gone r1", `lapsed ${at(20_000)}`)).toEqual(["RING", "true", "[]"]);
});

rings("it stops at its end by this phone's clock, kept within one ring's length when the clock is off", () => {
  expect(story(ring("r1", "back", 30_000), `left r1 ${at(30_000)}`, `left r1 ${at(45_000)}`)).toEqual([
    "RING",
    "15000",
    "0",
  ]);
  for (const wrong of [iso(-600_000), iso(600_000), "soon"])
    expect(story(ring("r1", "back", 0, wrong), `left r1 ${at(0)}`)).toEqual(["RING", "45000"]);
});

rings("Android itself ends it only after the app would have, also one that goes on by its pushes", () => {
  expect(story(ring("r1", "back", 30_000), `lasts r1 ${at(30_000)}`, `lasts r1 ${at(45_000)}`)).toEqual([
    "RING",
    "17000",
    "2000",
  ]);
  expect(story(ring("r1", "back", 0, "-"), `left r1 ${at(0)}`, `lasts r1 ${at(0)}`)).toEqual([
    "RING",
    "12000",
    "47000",
  ]);
});

rings("its end takes down that ring alone, may come twice, and before the ring keeps it from starting", () => {
  expect(
    story(
      ring("r1", "back"),
      ring("r2", "back"),
      over("r1", 1000),
      over("r1", 1100),
      `left r1 ${at(1200)}`,
      `left r2 ${at(1200)}`,
      over("r3", 1300),
      ring("r3", "back", 1400),
    ),
  ).toEqual(["RING", "RING", "NOTHING", "NOTHING", "0", "43800", "NOTHING", "NOTHING"]);
});

rings("a missed call ends the ring whose place it takes, and is shown as any notification", () => {
  expect(story(ring("r1", "back"), missed("r1", 45_000), `left r1 ${at(44_000)}`, missed("r2", 0))).toEqual([
    "RING",
    "AS_TODAY",
    "0",
    "AS_TODAY",
  ]);
  expect(story(missed("r1", 0), ring("r1", "back", 500))).toEqual(["AS_TODAY", "NOTHING"]);
});

rings("ended here, only the first press counts, also after the app's process went away", () => {
  expect(story(ring("r1", "back"), "restart", `end r1 ${at(1000)}`, `end r1 ${at(1001)}`, "restart")).toEqual([
    "RING",
    "true",
    "false",
  ]);
  expect(story(ring("r1", "back"), `end r1 ${at(1)}`, "restart", ring("r1", "back", 2))).toEqual([
    "RING",
    "true",
    "NOTHING",
  ]);
});

rings("one silenced here stays silenced for as long as it rings, however its notification goes up again", () => {
  const again = (ms: number) => ring("r1", "back", ms, "-");
  const steps = [
    again(0),
    up(0),
    "isSilenced r1",
    "silenced r1",
    // Swiped away: the next push finds no notification of it and rings it anew.
    "gone r1",
    again(5000),
    "isSilenced r1",
    // Also after the app's process went away, and after the pushes stopped for a while.
    "restart",
    again(30_000),
    "isSilenced r1",
    // Another call's ring is a ring of its own.
    ring("r2", "back", 30_000),
    "isSilenced r2",
  ];
  expect(story(...steps)).toEqual(["RING", "true", "false", "RING", "true", "RING", "true", "RING", "false"]);
});

rings("between the app and the system a ring goes on in one place, and in none once it is over", () => {
  const steps = [
    ring("r1", "front"),
    // The app leaves the screen: the notification takes over, once.
    `goOn ${at(1000)}`,
    up(1000),
    `goOn ${at(2000)}`,
    `showing ${at(2000)}`,
    // Back in the app, whose ring screen sounds, and away again.
    "gone r1",
    `showing ${at(3000)}`,
    `goOn ${at(4000)}`,
    `end r1 ${at(5000)}`,
    `goOn ${at(6000)}`,
    // Posted a moment too late.
    up(6000),
    `showing ${at(6000)}`,
  ];
  expect(story(...steps)).toEqual(["APP", "[r1]", "true", "[]", "[r1]", "[]", "[r1]", "true", "[]", "false", "[]"]);
  expect(story(ring("r1", "front"), `goOn ${at(45_000)}`)).toEqual(["APP", "[]"]);
});

rings("Android's call style only where it doesn't throw", () => {
  expect(story("callStyle 36 asked", "callStyle 31 asked", "callStyle 36 not", "callStyle 30 asked")).toEqual([
    "true",
    "true",
    "false",
    "false",
  ]);
});

rings("a ring with no full screen is a service's own where Android wants it, or where only the app can end it", () => {
  expect(story("byService 37 not once", "byService 34 not once", "byService 33 not once")).toEqual([
    "true",
    "true",
    "false",
  ]);
  expect(story("byService 31 not pushes", "byService 30 not pushes", "byService 36 asked pushes")).toEqual([
    "true",
    "false",
    "false",
  ]);
});

rings("it is an alarm where Android lowers what follows other notifications, but in Do Not Disturb a call", () => {
  expect(story("asAlarm 35 not", "asAlarm 37 not", "asAlarm 36 hushed", "asAlarm 34 not")).toEqual([
    "true",
    "true",
    "false",
    "false",
  ]);
});

rings("nothing playing, a ring that had time to sound was silenced by the person", () => {
  expect(story("silencedByHand sound silent 5000 1500", "silencedByHand sound silent 40000 90000")).toEqual([
    "true",
    "true",
  ]);
  // It plays, it was posted just now, the phone makes no sound anyway, or the app has just taken down the one before it.
  const not = [
    "silencedByHand sound plays 9000 90000",
    "silencedByHand sound silent 4999 90000",
    "silencedByHand mute silent 9000 90000",
    "silencedByHand sound silent 9000 1499",
  ];
  expect(story(...not)).toEqual(["false", "false", "false", "false"]);
});

rings("one that went up a moment ago counts as sounding, unless it is known to be quiet", () => {
  expect(story("mayPlay 0 not not", "mayPlay 4999 not not", "mayPlay 5000 not not")).toEqual(["true", "true", "false"]);
  expect(story("mayPlay 0 silenced not", "mayPlay 0 not behind")).toEqual(["false", "false"]);
});

rings("it waits out the second in which Android mutes what follows the app's last notification", () => {
  expect(story("waits 0", "waits 400", "waits 1500", "waits 90000")).toEqual(["1500", "1100", "0", "0"]);
});

rings("a phone unlocked posts again only a ring whose sound that leaves as it is", () => {
  const steps = ["33 ITS 1 5000", "37 ITS 1 1500", "36 ITS 1 1400", "36 UNSURE 1 5000", "36 ITS 2 5000"];
  const old = ["32 ITS 1 5000", "36 AWAITED 1 5000"];
  expect(story(...[...steps, ...old].map((s) => `comesUpAgain ${s}`))).toEqual([
    ...["true", "true", "false", "false", "false"],
    ...["false", "false"],
  ]);
});

rings("what is heard is a ring's own only while it plays alone, without a break, from just after it went up", () => {
  const hears = (...steps: string[]) => story(...steps.map((s) => `heard ${s}`));
  expect(hears("AWAITED 0 900", "AWAITED 1 900", "ITS 1 30000")).toEqual(["AWAITED", "ITS", "ITS"]);
  // A volume key, and then the phone's own call: never its own again. Nor with another beside it, or one that began late.
  expect(hears("ITS 0 9000", "UNSURE 1 12000")).toEqual(["UNSURE", "UNSURE"]);
  expect(hears("ITS 2 9000", "AWAITED 2 900", "AWAITED 1 5000")).toEqual(["UNSURE", "UNSURE", "UNSURE"]);
});

rings("with no call style a ring is a conversation's message, which Android 15 doesn't hush", () => {
  expect(story("asConversation 36", "asConversation 35", "asConversation 34")).toEqual(["true", "true", "false"]);
});

rings("a call goes over the lock screen only where the app may ring there", () => {
  expect(story("overLock 36 asked", "overLock 36 not", "overLock 29 not", "overLock 28 not")).toEqual([
    "true",
    "false",
    "false",
    "true",
  ]);
});

rings("Answer opens the app on a phone seen unlocked for a second, and stops looking at one that stays locked", () => {
  expect(story("look locked 0", "look 0 200", "look 900 4900", "look 1000 1200", "look 0 5200")).toEqual([
    "AGAIN",
    "AGAIN",
    "AGAIN",
    "OPEN",
    "AGAIN",
  ]);
  expect(story("look locked 4900", "look locked 5000")).toEqual(["AGAIN", "LEAVE"]);
});
