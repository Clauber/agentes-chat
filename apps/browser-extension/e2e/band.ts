import assert from "node:assert/strict";
import { resolve } from "node:path";
import { noteOf } from "@agenteschat/adapters/browser-music";
import { crewOn, show } from "./crew";

/**
 * Five agents play a piano that the page draws. Each writes its bars when it has them, and the page plays them all in
 * time: they begin together, and what they are asked next comes in as the last bar ends. With one that has the tune,
 * the others play by its chords.
 */
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response(Bun.file(resolve(import.meta.dir, "band.html"))),
});
const url = `http://localhost:${site.port}/`;
const { page, tell, agentIds, ask, again, close } = await crewOn(url, ["Mel", "Nina", "Otto", "Rui"]);
type Heard = [at: number, note: number, held: number][];
const heard = async () => (await page.evaluate<Heard>("window.heard()")).sort((a, b) => a[0] - b[0]);
/** What sounds after the first `from` notes, once none began for longer than any of them lasts here. */
const listen = async (from = 0) => {
  let all = await heard();
  for (let last = -1; all.length <= from || all.length !== last; all = await heard()) {
    last = all.length;
    await Bun.sleep(2_500);
  }
  return all.slice(from);
};
/** A beat at the tempo they are played at here, and how far from its own time a note may sound. */
const [BEAT, OFF] = [200, 70];
/** `C4 0, E4 1.5`: which keys sound, each at which beat. */
function sounds(all: Heard, wanted: string, from = all[0]?.[0] ?? 0) {
  const notes = wanted.split(", ").map((one) => {
    const [name = "", beat] = one.split(" ");
    return { name, note: noteOf(name), at: from + Number(beat) * BEAT };
  });
  const left = [...all];
  for (const { name, note, at } of notes) {
    const i = left.findIndex(([time, key]) => key === note && Math.abs(time - at) < OFF);
    const near = left.filter(([, key]) => key === note).map(([time]) => Math.round(time - from));
    assert(i >= 0, `${name} at ${Math.round(at - from)} ms. It sounded at ${near.join(", ") || "no time"}`);
    left.splice(i, 1);
  }
  assert.deepEqual(left, [], "more than what was written");
}
try {
  const seen = await ask(0, "read");
  show("piano", seen);
  assert(seen.content.includes("Instrument: a keyboard of 36 keys, C3 to B5."), seen.content);
  assert(seen.content.includes('button "Gravar"') && !seen.content.includes('"D4"'), seen.content);

  // Each its own part, a line at a time, whoever comes first waiting for the others.
  const parts = [
    "# Melody\ntempo 300\nplay 1: E5 E5 E5:2 | E5 E5 E5:2\nplay 3: E5 G5 C5:1.5 D5:.5 | E5:4\nwait team",
    "# Bass\ntempo 300\nplay 1: C3:2 G3:2 | C3:2 G3:2\nplay 3: C3:2 G3:2 | C3:4",
    "# Chords\ntempo 300\nplay 1: - C4+E4 - C4+E4 | - C4+E4 - C4+E4\nplay 3: - C4+E4 - C4+E4 | C4+E4:4",
    "# Line\ntempo 300\nplay 1: A3:4 | A3:4 | A3:4 | B3:4",
    "# Bells\ntempo 300\nplay 4: B5 B5 F#5:2",
  ];
  const begun = await Promise.all(
    parts.map(async (script, i) => {
      await Bun.sleep(150 * i);
      return ask(i, script, 60);
    }),
  );
  for (const [i, one] of begun.entries()) {
    show(`agent ${i}`, one);
    assert(!one.isError && one.content.includes("play by themselves, in time with the others"), one.content);
    // Nobody stands there until the others are done, whatever it wrote last.
    assert(one.ms < 3_000, `answered after ${one.ms} ms`);
  }
  const meanwhile = await ask(3, "read");
  show("while they play", meanwhile);
  assert(/Being played now: bar \d of 4 at tempo 300, by /.test(meanwhile.content), meanwhile.content);

  // The next request comes while they play. It has another tempo, and goes on where the first one ends.
  await again();
  const [next, other, beyond] = await Promise.all([
    ask(0, "tempo 150\nplay 1: G5 G5 | C5:4"),
    ask(1, "play 1: D3:4 | F3:4"),
    ask(4, "play 1: C7 F5"),
  ]);
  show("the next piece", next);
  assert(!next.isError && !other.isError, next.content);
  show("off the keyboard", beyond);
  assert(!beyond.isError && beyond.content.includes("The keyboard has no C7: left out."), beyond.content);
  const all = await listen();
  const first = [
    "E5 0, E5 1, E5 2, E5 4, E5 5, E5 6, E5 8, G5 9, C5 10, D5 11.5, E5 12",
    "C3 0, G3 2, C3 4, G3 6, C3 8, G3 10, C3 12",
    "C4 1, E4 1, C4 3, E4 3, C4 5, E4 5, C4 7, E4 7, C4 9, E4 9, C4 11, E4 11, C4 12, E4 12",
    "A3 0, A3 4, A3 8, B3 12",
    "B5 12, B5 13, F#5 14",
  ];
  const second = "G5 16, G5 18, C5 24, D3 16, F3 24, F5 18";
  sounds(all, [...first, second].join(", "));
  // A key is let go before it is struck again, and never left down.
  const [long = 0, short = 0] = [noteOf("A3"), noteOf("E4")].map((note) => all.find(([, key]) => key === note)?.[2]);
  assert(long > 3 * BEAT && long < 4 * BEAT && short > 0 && short < BEAT, `held ${long} and ${short} ms`);
  assert(
    all.every(([, , held]) => held > 0),
    "a key was left down",
  );

  // Two go along with a tune that comes after theirs, by the chords the page hears in it.
  await again();
  const [bass, rhythm, tune] = await Promise.all([
    ask(0, "# Bass\nplay all: R2:2 V2:2\nwait team"),
    ask(1, "# Rhythm\nplay all: - X4 - X4\nwait team"),
    Bun.sleep(900).then(() => ask(2, "# Tune\ntempo 300 4/4\nplay: E5 E5 E5:2 | F5 F5 F5:2\nplay: G5 F5 D5 B4 | C5:4")),
  ]);
  show("who goes along", rhythm);
  assert(![bass, rhythm, tune].some(({ isError }) => isError), `${bass.content}\n${rhythm.content}\n${tune.content}`);
  const together = await listen(all.length);
  const under = [
    "C3 0, G3 2, C4 1, E4 1, G4 1, C4 3, E4 3, G4 3",
    "F3 4, C3 6, C4 5, F4 5, A4 5, C4 7, F4 7, A4 7",
    "G3 8, D3 10, D4 9, F4 9, G4 9, B4 9, D4 11, F4 11, G4 11",
    "C3 12, G3 14, C4 13, E4 13, G4 13, C4 15, E4 15, G4 15",
  ];
  const over = "E5 0, E5 1, E5 2, F5 4, F5 5, F5 6, G5 8, F5 9, D5 10, B4 11, C5 12";
  sounds(together, [over, ...under].join(", "));

  // One ends its part, another is stopped by the person, and a third goes on alone.
  await again();
  const from = all.length + together.length;
  const three = await Promise.all(
    [0, 1, 2].map((i) => ask(i, `tempo 300\nplay 1: ${["E5", "C3", "C4"][i]}${" | C5".repeat(9)}`)),
  );
  assert(!three.some(({ isError }) => isError), three[0]?.content);
  while ((await heard()).length < from + 3) await Bun.sleep(20);
  const quiet = await ask(0, "stop playing");
  assert(!quiet.isError && quiet.content.includes("You stopped playing."), quiet.content);
  await tell({ type: "quiet", agentId: agentIds[1] });
  assert((await ask(1, "stop playing")).content.includes("nothing left to play"));
  const rest = await listen(from);
  assert.equal(rest.at(-1)?.[1], noteOf("C5"));
  assert(rest.length < 20 && rest.length >= 12, `${rest.length} notes`);

  // Its keys are controls as any other, and what isn't music is told.
  const pressed = await ask(3, "click D4");
  assert(!pressed.isError && (await heard()).at(-1)?.[1] === noteOf("D4"), pressed.content);
  const wrong = await ask(3, "play 1: C4 H4");
  assert(wrong.isError && wrong.content.includes("“H4” isn't a note"), wrong.content);

  // Keys that only answer a click sound as they are pressed too, and not as they are let go.
  await page.goto(`${url}clique`);
  await ask(0, "read");
  const slow = await ask(0, "tempo 300\nplay 1: C4:3 D4 | E4:4\nplay 3: F4");
  show("a page nobody clicked on", slow);
  // It has no sound before its person does: one of those that play there hears it, once.
  assert(!slow.isError && slow.content.split("ask for one click").length === 2, slow.content);
  sounds(await listen(), "C4 0, D4 3, E4 4, F4 8");

  await page.evaluate("document.querySelector('#keys').remove()");
  const none = await ask(0, "play 1: C4");
  show("no keyboard", none);
  assert(none.isError && none.content.includes("There is no keyboard on this page"), none.content);
} finally {
  await close();
  await site.stop(true);
}
process.exit(0);
