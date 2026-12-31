import assert from "node:assert/strict";
import { resolve } from "node:path";
import { crewOn, show } from "./crew";

/**
 * Five agents write a song on a grid that the page draws on a canvas, where no cell is an element: they work by column
 * and row, all at once and while it plays.
 */
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response(Bun.file(resolve(import.meta.dir, "roll.html"))),
});
const url = `http://localhost:${site.port}/banda`;
const { page, ask, close } = await crewOn(url, ["Mel", "Nina", "Otto", "Rui"]);
const crew = [0, 1, 2, 3, 4];
type Song = { notes: string[]; drums: string[] };
const song = async () => {
  const { notes, drums } = await page.evaluate<Song>("window.song()");
  return { notes: notes.sort(), drums: drums.sort() };
};
const row = (at: number, ...columns: number[]) => columns.map((column) => `${column},${at}`);
try {
  const empty = await ask(0, "read");
  show("empty", empty);
  assert(empty.content.includes('"notes canvas": 24 columns and 12 rows. Nothing filled'), empty.content);
  assert(empty.content.includes('"drums canvas": 24 columns and 2 rows. Nothing filled'), empty.content);

  const first = await ask(0, "click {1-3,5-7},4 @ notes canvas\nclick {1,9,17},2 @ drums canvas");
  show("a row", first);
  assert(!first.isError, first.content);
  assert.deepEqual(await song(), {
    notes: row(4, 1, 2, 3, 5, 6, 7),
    drums: row(2, 1, 17, 9),
  });
  assert(first.content.includes("Clicked “{1-3,5-7},4” in notes canvas."), first.content);
  assert(first.content.includes('"notes canvas": 24 columns and 12 rows. Filled: row 4: 1-3,5-7'), first.content);

  // A click on what somebody else put there would take it away: it is there, which is what the click was for.
  await ask(1, "read");
  await ask(0, "click 10,1 @ notes canvas");
  const [there, off] = [
    await ask(1, "click {10,11},1 @ notes canvas\nset 1,4 @ notes canvas = on\nread"),
    await ask(1, "set 11,1 @ notes canvas = off\nset 12,1 @ notes canvas = off"),
  ];
  show("filled already", there);
  assert(there.content.includes("“10,1” in notes canvas is filled already: Dev filled it."), there.content);
  assert(there.content.includes("“1,4” in notes canvas is filled already."), there.content);
  assert(!off.isError, off.content);
  assert.deepEqual((await song()).notes, [...row(1, 10), ...row(4, 1, 2, 3, 5, 6, 7)].sort());
  // Its own it can take away again. One that somebody at work beside it wants too is kept from it once.
  const kept = await ask(0, "click 10,1 @ notes canvas\nset {1,2},4 @ notes canvas = off\nread");
  show("wanted by the other since", kept);
  const wanted = "in notes canvas stays: Mel wants it filled";
  assert(kept.content.includes(`“10,1”, “1,4” ${wanted} since you looked.`), kept.content);
  assert.deepEqual((await song()).notes, [...row(1, 10), ...row(4, 1, 3, 5, 6, 7)].sort());
  const own = await ask(0, "click 10,1 @ notes canvas\nset 1,4 @ notes canvas = off\nclick 2,4 @ notes canvas");
  assert(!own.isError, own.content);
  assert.deepEqual((await song()).notes, row(4, 2, 3, 5, 6, 7));
  await ask(1, "set {3,5},4 @ notes canvas = on");
  await ask(0, "read");
  const seen = await ask(0, "set {3,5,6},4 @ notes canvas = off\nread");
  show("wanted by the other, and seen", seen);
  assert(seen.content.includes(`“{3,5},4” ${wanted}. Once more in another call clears it.`), seen.content);
  assert.deepEqual((await song()).notes, row(4, 2, 3, 5, 7));
  await ask(0, "set 3-5,4 @ notes canvas = off\nread");
  assert.deepEqual((await song()).notes, row(4, 2, 7));
  await ask(0, "set {3,5,6},4 @ notes canvas = on\nread");

  // One takes back what the other has just come to want, whichever of them is first.
  await Promise.all([ask(0, "read"), ask(1, "read")]);
  const swapped = await Promise.all([
    ask(0, "set {2,3,5-7},4 @ notes canvas = off\nset {2,3,5-7},7 @ notes canvas = on\nread"),
    ask(1, "set {7,6,5,3,2},4 @ notes canvas = on\nset {8-12},4 @ notes canvas = on\nread"),
  ]);
  for (const one of swapped) {
    show("wanted by the other", one);
    assert(!one.isError, one.content);
  }
  assert.deepEqual((await song()).notes, [...row(4, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12), ...row(7, 2, 3, 5, 6, 7)].sort());
  await ask(1, "set {5-12},4 @ notes canvas = off\nset {2,3},4 @ notes canvas = off\nread");
  await ask(0, "set {2-7},7 @ notes canvas = off\nset {2,3,5-7},4 @ notes canvas = on\nread");

  // Drawn with one stroke, from a cell to another.
  const stroke = await ask(2, "drag 1,12 @ notes canvas to 6,12");
  show("a stroke", stroke);
  assert(!stroke.isError, stroke.content);
  assert.deepEqual((await song()).notes, [...row(4, 2, 3, 5, 6, 7), ...row(12, 1, 2, 3, 4, 5, 6)].sort());

  // What isn't there is said, with what is.
  const beyond = await ask(3, "click {23-26},8 @ notes canvas");
  show("beyond the last column", beyond);
  assert(beyond.content.includes("“{25,26},8”"), beyond.content);
  assert.deepEqual((await song()).notes.filter((cell) => cell.endsWith(",8")).length, 2);
  const nowhere = await ask(3, "click 5,3 @ melody canvas");
  show("no such drawing", nowhere);
  assert(nowhere.isError && nowhere.content.includes("“notes canvas”, “drums canvas”"), nowhere.content);

  // All at once, each its own rows, a line at a time, on a page they have never clicked, while it plays.
  await page.reload();
  await page.click("#play");
  await Promise.all(crew.map((i) => ask(i, "read")));
  const works = [
    "click {1-3,5-7,9,13},6 @ notes canvas\nclick {10,18,19},4 @ notes canvas\nclick {11,21},8 @ notes canvas",
    "click {1-3,5-7,9,13},8 @ notes canvas\nclick {10,18,19},6 @ notes canvas\nclick {12,20},1 @ notes canvas",
    "click {2-24/2},9 @ notes canvas\nclick {2-24/2},10 @ notes canvas\nclick {2-24/2},11 @ notes canvas",
    "click {1-24/4},12 @ notes canvas\nclick {3-24/4},11 @ notes canvas",
    "click {1-24/2},2 @ drums canvas\nclick {2-24/2},1 @ drums canvas",
  ];
  const from = performance.now();
  const said = await Promise.all(works.map((script, i) => ask(i, script, 60)));
  console.log(`a band of five: ${Math.round(performance.now() - from)} ms`);
  for (const [i, one] of said.entries()) {
    show(`agent ${i}`, one);
    assert(!one.isError, one.content);
  }
  const every = (at: number, step: number, start: number) =>
    row(at, ...Array.from({ length: 24 }, (_, i) => i + 1).filter((n) => n >= start && (n - start) % step === 0));
  const tune = [1, 2, 3, 5, 6, 7, 9, 13];
  const whole = {
    notes: [
      ...[...row(6, ...tune, 10, 18, 19), ...row(4, 10, 18, 19), ...row(8, 11, 21, ...tune), ...row(1, 12, 20)],
      ...[...every(9, 2, 2), ...every(10, 2, 2), ...every(11, 2, 2), ...every(12, 4, 1), ...every(11, 4, 3)],
    ].sort(),
    drums: [...every(2, 2, 1), ...every(1, 2, 2)].sort(),
  };
  assert.deepEqual(await song(), whole);
  // What sounds looks empty for a moment, and is told all the same.
  for (let i = 0; i < 20; i++) {
    const heard = await ask(0, "read notes canvas");
    assert(!heard.isError && heard.content.includes("row 6: 1-3,5-7,9,10,13,18,19;"), heard.content);
  }
} finally {
  await close();
  await site.stop(true);
}
process.exit(0);
