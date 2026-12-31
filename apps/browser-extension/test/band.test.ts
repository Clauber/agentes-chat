import { expect, test } from "bun:test";
import { noteName, readBars } from "@agenteschat/adapters/browser-music";
import { Band } from "../src/band";

/** A band on a clock that only passes when it is told to, with what it played: when, who and which keys. */
function room() {
  let now = 0;
  let due: { time: number; then: () => void }[] = [];
  const played: { at: number; who: string; keys: string }[] = [];
  const keys: string[] = [];
  const said: string[] = [];
  const band = new Band<string>(
    {
      reach: (who, to, ms) => said.push(`${who} goes to ${to.map(noteName).join("+")} in ${Math.round(ms)} at ${now}`),
      strike: (who, on) => played.push({ at: now, who, keys: on.map(noteName).join("+") }),
      key: (key, down) => keys.push(`${noteName(key)} ${down ? "down" : "up"} ${Math.round(now)}`),
      // It has the keys from C2 to B6.
      near: (key) => [0, 12, -12].map((by) => key + by).find((there) => there >= 36 && there < 96),
      beat: (who) => said.push(`${who} counts at ${now}`),
      rest: (who) => said.push(`${who} rests at ${now}`),
    },
    {
      now: () => now,
      at: (time, then) => {
        const one = { time: Math.max(time, now), then };
        due.push(one);
        return () => {
          due = due.filter((other) => other !== one);
        };
      },
    },
  );
  const pass = (ms: number) => {
    const end = now + ms;
    while (true) {
      const next = due.filter(({ time }) => time <= end).sort((a, b) => a.time - b.time)[0];
      if (!next) break;
      due = due.filter((one) => one !== next);
      now = Math.max(now, next.time);
      next.then();
    }
    now = end;
  };
  const write = (
    who: string,
    text: string,
    more: { tempo?: number; beats?: number; piece?: string; band?: string[] } = {},
  ) => {
    const line = readBars(text, more.beats);
    if (typeof line === "string") throw new Error(line);
    return band.write(who, { piece: "one", band: [who], tempo: 120, ...more, ...line });
  };
  /** What somebody played, each with how long after the first of all. */
  const by = (who: string, from = played[0]?.at ?? 0) =>
    played.filter((one) => one.who === who).map(({ at, keys }) => `${keys} ${Math.round(at - from)}`);
  return { band, write, pass, played, by, keys, said, now: () => now };
}
const both = ["Bia", "Theo"];
/** At tempo 120, which those of these tests have when they say none, two beats are counted. */
const COUNT = 1_000;

test("those of one request begin together, however far apart they wrote", () => {
  const { write, pass, by, played, said } = room();
  write("Bia", "1: E5 E5 E5:2 | G5", { band: both });
  pass(2_000);
  expect(played).toEqual([]);
  // It waits with its hand on its first key.
  expect(said).toEqual(["Bia goes to E5 in 320 at 0"]);
  write("Theo", "1: C2:2 G2:2 | C2:4", { band: both });
  pass(10_000);
  expect(by("Bia")).toEqual(["E5 0", "E5 500", "E5 1000", "G5 2000"]);
  expect(by("Theo")).toEqual(["C2 0", "G2 1000", "C2 2000"]);
  // It is counted first, by both.
  expect(played[0]?.at).toBe(2_000 + COUNT);
  for (const who of both)
    expect(said.filter((line) => line.startsWith(`${who} counts`))).toEqual(
      [2_000, 2_500].map((at) => `${who} counts at ${at}`),
    );
  // A whole bar of it, where that is no longer.
  const lively = room();
  lively.write("Bia", "1: E5", { tempo: 200 });
  lively.pass(10_000);
  expect(lively.said.filter((line) => line.includes("counts")).length).toBe(4);
  expect(lively.played[0]?.at).toBe(1_200);
});

test("one that doesn't come is waited for a few seconds, and comes in later at the bar that is being played", () => {
  const { write, pass, by, played } = room();
  write("Bia", "1: C5 D5 E5 F5 | C5 D5 E5 F5 | C5:4", { band: both });
  pass(4_000);
  expect(played[0]?.at).toBe(3_000 + COUNT);
  // In the middle of the first bar.
  pass(1_250);
  write("Theo", "1: C2 C2 C2 C2 | G2:4 | C2:4", { band: both });
  pass(10_000);
  expect(by("Theo")).toEqual(["C2 1500", "G2 2000", "C2 4000"]);
  expect(by("Bia").length).toBe(9);
});

test("a hand goes to each note in the time there is, and is on it as it sounds", () => {
  const { write, pass, said, keys } = room();
  write("Bia", "1: C4 E4:.5 G4:2.5 | C4", { tempo: 60 });
  pass(20_000);
  expect(said.filter((line) => line.includes("goes"))).toEqual([
    "Bia goes to C4 in 320 at 0",
    "Bia goes to C4 in 320 at 0",
    "Bia goes to C4 in 320 at 1680",
    "Bia goes to E4 in 320 at 2680",
    "Bia goes to G4 in 320 at 3180",
    "Bia goes to C4 in 320 at 5680",
  ]);
  expect(keys.slice(0, 6)).toEqual([
    "C4 down 2000",
    "C4 up 2880",
    "E4 down 3000",
    "E4 up 3440",
    "G4 down 3500",
    "G4 up 5880",
  ]);
  expect(said.at(-1)).toBe("Bia rests at 10000");
});

test("what a later request brings begins as the last bar before it ends, with no count", () => {
  const { write, pass, by, said } = room();
  for (const who of both) write(who, "1: C4 | D4", { band: both });
  pass(4_000);
  write("Bia", "1: E4 | F4", { piece: "two", band: both, tempo: 240 });
  pass(20_000);
  expect(by("Bia")).toEqual(["C4 0", "D4 2000", "E4 4000", "F4 5000"]);
  expect(by("Theo")).toEqual(["C4 0", "D4 2000"]);
  expect(said.filter((line) => line.includes("rests"))).toEqual(["Theo rests at 5000", "Bia rests at 7000"]);
});

test("more of a piece that ran out of bars is counted in again, where it goes on", () => {
  const { write, pass, played } = room();
  write("Bia", "1: C4 | D4", { band: both });
  pass(20_000);
  write("Bia", "3: E4 | F4", { band: both });
  pass(20_000);
  expect(played.map(({ at, keys }) => `${keys} ${at}`)).toEqual(["C4 4000", "D4 6000", "E4 21700", "F4 23700"]);
});

test("a new tempo holds for everybody from the next bar on, and a request sets it once", () => {
  const { band, write, pass, by } = room();
  for (const who of both) write(who, "1: C4 D4 | C4 D4 | C4 D4 | C4", { band: both });
  pass(COUNT + 500);
  expect(band.pace("faster", 240)).toBe(240);
  expect(band.pace("faster", 60)).toBe(240);
  pass(10_000);
  for (const who of both)
    expect(by(who)).toEqual(["C4 0", "D4 500", "C4 2000", "D4 2250", "C4 3000", "D4 3250", "C4 4000"]);
  expect(band.pace("again", 90)).toBeUndefined();
});

test("whoever wrote a tempo first sets it for the band", () => {
  const { write, pass, by } = room();
  write("Bia", "1: C4 | D4 | E4", { band: both, tempo: 240 });
  write("Theo", "1: C2 | D2 | E2", { band: both, tempo: 60 });
  pass(10_000);
  expect(by("Bia")).toEqual(["C4 0", "D4 1000", "E4 2000"]);
  expect(by("Theo")).toEqual(["C2 0", "D2 1000", "E2 2000"]);
});

test("one that stops lets go of its keys, and the others play on", () => {
  const { band, write, pass, by, keys, said } = room();
  write("Bia", "1: C5:4 | D5", { band: both });
  write("Theo", "1: C2 C2 C2 C2 | D2", { band: both });
  pass(COUNT + 700);
  expect(band.leaves("Bia")).toBe(true);
  expect(band.leaves("Bia")).toBe(false);
  expect(keys).toContain("C5 up 1700");
  expect(said).toContain("Bia rests at 1700");
  pass(10_000);
  expect(by("Bia")).toEqual(["C5 0"]);
  expect(by("Theo")).toEqual(["C2 0", "C2 500", "C2 1000", "C2 1500", "D2 2000"]);
  expect(band.playing()).toBeUndefined();
});

test("all of it stops at once, with no key left down", () => {
  const { band, write, pass, keys, played } = room();
  for (const who of both) write(who, "1: C4+E4:4 | D4", { band: both });
  pass(COUNT + 100);
  band.stop();
  const [count, down] = [played.length, keys.filter((key) => key.includes("down")).length];
  expect(keys.filter((key) => key.includes("up")).length).toBe(down);
  pass(10_000);
  expect(played.length).toBe(count);
});

test("two on one key sound once together, and a key that is held is struck again", () => {
  const { write, pass, keys } = room();
  write("Bia", "1: C4:4", { band: both });
  write("Theo", "1: C4 - C4 -", { band: both });
  pass(10_000);
  expect(keys).toEqual(["C4 down 1000", "C4 up 2000", "C4 down 2015", "C4 up 2940"]);
});

test("two lines of one agent for the same bars sound together, as two hands, also when the second comes late", () => {
  const { write, pass, by, keys } = room();
  write("Bia", "1: E5 E5 E5:2 | C5:4");
  write("Bia", "1: C4:4 | C4 C5");
  // The first bar is being played.
  pass(COUNT + 700);
  write("Bia", "1: G3 G3 G3 G3");
  pass(10_000);
  expect(by("Bia")).toEqual(["C4+E5 0", "E5 500", "E5 1000", "G3 1000", "G3 1500", "C4+C5 2000", "C5 2500"]);
  // Each hand lets go in its own time, and one key that both want is struck again.
  expect(keys.filter((key) => key.startsWith("C"))).toEqual([
    ...["C4 down 1000", "C4 up 2940", "C4 down 3000", "C5 down 3000", "C4 up 3440"],
    ...["C5 up 3500", "C5 down 3515", "C5 up 3940"],
  ]);
});

test("bars that come after they were to be played are told by the one that is", () => {
  const { write, pass, by } = room();
  write("Bia", "1: C5 | C5 | C5 | C5");
  pass(COUNT + 2_500);
  expect(write("Theo", "1: C2 | C2 | C2")).toEqual({ from: 1, to: 3, next: 2 });
  expect(write("Theo", "1: C3")).toMatchObject({ from: 1, to: 1, next: 2 });
  pass(10_000);
  expect(by("Theo")).toEqual(["C2 4000"]);
});

test("what is being played is told by its bar", () => {
  const { band, write, pass } = room();
  expect(band.playing()).toBeUndefined();
  for (const who of both) write(who, "9: C4 | D4 | E4", { band: both });
  pass(COUNT + 2_100);
  expect(band.playing()).toEqual({ bar: 10, last: 11, tempo: 120, players: both });
});

const JINGLE = "1: E5 E5 E5:2 | E5 E5 E5:2 | F5 F5 F5:1.5 F5:.5 | G5 G5 F5 D5 | C5:4";

test("who goes along with a tune plays by its chords, from its first bar to its last, and at its tempo", () => {
  const { write, pass, by } = room();
  // Written first, and with a tempo of its own.
  write("Theo", "all: R2:2 V2 X4", { band: both, tempo: 60 });
  pass(1_000);
  write("Bia", JINGLE, { band: both, tempo: 240 });
  pass(20_000);
  expect(by("Bia").slice(0, 4)).toEqual(["E5 0", "E5 250", "E5 500", "E5 1000"]);
  expect(by("Theo")).toEqual([
    ...["C2 0", "G2 500", "C4+E4+G4 750"],
    ...["C2 1000", "G2 1500", "C4+E4+G4 1750"],
    ...["F2 2000", "C2 2500", "C4+F4+A4 2750"],
    ...["G2 3000", "D2 3500", "D4+F4+G4+B4 3750"],
    ...["C2 4000", "G2 4500", "C4+E4+G4 4750"],
  ]);
});

test("a tune that takes long to come is waited for by those who go along with it, and played with none if it never does", () => {
  const late = room();
  late.write("Theo", "all: R2:4", { band: both });
  late.pass(8_000);
  expect(late.played).toEqual([]);
  late.write("Bia", JINGLE, { band: both });
  late.pass(20_000);
  expect(late.by("Theo")).toEqual(["C2 0", "C2 2000", "F2 4000", "G2 6000", "C2 8000"]);

  const never = room();
  never.write("Theo", "all: R2:4", { band: both });
  never.pass(60_000);
  expect(never.by("Theo").slice(0, 5)).toEqual(["C2 0", "A2 2000", "F2 4000", "G2 6000", "C2 8000"]);
  expect(never.played.length).toBe(16);
});

test("a chord written before a bar's notes is the one they all go by there, and a tune goes on where its last line ended", () => {
  const { write, pass, by } = room();
  write("Theo", "all: R2:4", { band: both });
  write("Bia", ": [Am] C5:4 | [Dm] D5:4", { band: both });
  write("Bia", ": [G7] D5:2 [C] E5:2", { band: both });
  write("Nina", "all: -:2 T4:2", { band: both });
  pass(20_000);
  expect(by("Bia")).toEqual(["C5 0", "D5 2000", "D5 4000", "E5 5000"]);
  expect(by("Theo")).toEqual(["A2 0", "D2 2000", "G2 4000"]);
  expect(by("Nina")).toEqual(["C4 1000", "F4 3000", "E4 5000"]);
});

test("one that comes late goes along from the bar being played, and four beats under a tune in three end with its bar", () => {
  const { write, pass, by } = room();
  write("Bia", "1: G5:2 E5 | G5:2 E5 | B5:3 | C5:3", { band: both, tempo: 120, beats: 3 });
  pass(3_000 + 1_500 + 1_600);
  write("Theo", "all: R2 X4 X4 X4", { band: both });
  pass(20_000);
  expect(by("Theo")).toEqual([
    ...["C4+E4+G4 2000", "C4+E4+G4 2500"],
    ...["G2 3000", "D4+F4+G4+B4 3500", "D4+F4+G4+B4 4000"],
    ...["C2 4500", "C4+E4+G4 5000", "C4+E4+G4 5500"],
  ]);
});

test("a tune that comes while the others can't wait any longer begins at the next bar, whole, with them under it", () => {
  const { write, pass, by, played } = room();
  write("Theo", "all: R2:4 | V2:4", { band: both });
  // They wait for ten seconds, and it comes in the middle of their second bar.
  pass(10_000 + COUNT + 3_000);
  expect(by("Theo")).toEqual(["C2 0", "E2 2000"]);
  write("Bia", JINGLE, { band: both, tempo: 240 });
  pass(20_000);
  const from = played.find(({ who }) => who === "Bia")?.at ?? 0;
  expect(from).toBe(10_000 + COUNT + 4_000);
  expect(by("Bia", from).slice(0, 4)).toEqual(["E5 0", "E5 250", "E5 500", "E5 1000"]);
  expect(by("Theo", from).slice(2)).toEqual(["C2 0", "G2 1000", "F2 2000", "D2 3000", "C2 4000"]);
});

test("more of a tune that ran out of bars has the others under it again", () => {
  const { write, pass, by } = room();
  write("Theo", "all: R2:4", { band: both });
  write("Bia", ": E5:4 | F5:4", { band: both });
  pass(20_000);
  // The last two of its bars were played already.
  expect(write("Bia", "1: E5 | F5", { band: both })).toMatchObject({ next: 3, over: true });
  pass(20_000);
  expect(by("Bia").length).toBe(2);
  write("Bia", ": [G7] G5:4 | C5:4", { band: both });
  pass(20_000);
  expect(by("Bia")).toEqual(["E5 0", "F5 2000", "G5 40000", "C5 42000"]);
  expect(by("Theo")).toEqual(["C2 0", "F2 2000", "G2 40000", "C2 42000"]);
});

test("one that comes once the piece is over doesn't play all by itself after the others", () => {
  const { write, pass, played } = room();
  write("Bia", JINGLE, { band: both });
  pass(20_000);
  const count = played.length;
  expect(write("Theo", "all: R2:4", { band: both }).over).toBe(true);
  expect(write("Nina", "1: C3 | C3", { band: both }).over).toBe(true);
  pass(20_000);
  expect(played.length).toBe(count);
});

test("those who go along play before a tune that begins later, as fast as it goes, and in a bar it leaves out", () => {
  const { write, pass, by } = room();
  const waltz = { band: both, tempo: 60, beats: 3 };
  write("Theo", "all: R2:3", { band: both });
  write("Bia", "3: E5:3", waltz);
  write("Bia", "5: E5:3", waltz);
  pass(30_000);
  expect(by("Bia")).toEqual(["E5 6000", "E5 12000"]);
  expect(by("Theo").map((note) => note.split(" ")[1])).toEqual(["0", "3000", "6000", "9000", "12000"]);
});
