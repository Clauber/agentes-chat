import { expect, test } from "bun:test";
import { join } from "node:path";
import { ACT_LINE, LONE_LINE } from "../src/ui/ActLine";

// The engine that lays out React Native, from the server's copy of it.
const yoga = import(Bun.resolveSync("yoga-layout", join(import.meta.dir, "../../../packages/engine")));

const LINE = { width: 300, gap: 16, text: 20 };
const ACTION = { width: 100, height: 32 };
/** The ⓘ after the words (`InfoHint`): its glyph and the gap before it. */
const MARK = { size: 18, gap: 6 };

/**
 * Where words `long` on one line end up beside an action, on a line of 300; `marked`: with an ⓘ after them; `lone`:
 * the action is a card's one main button (`LONE_LINE`).
 */
async function lineOf(long: number, { marked = false, lone = false } = {}) {
  const TEXT = (lone ? LONE_LINE : ACT_LINE).text;
  const { default: Yoga, FlexDirection, Gutter, MeasureMode, Wrap } = await yoga;
  const line = Yoga.Node.create();
  line.setWidth(LINE.width);
  line.setFlexDirection(FlexDirection.Row);
  line.setFlexWrap(Wrap.Wrap);
  line.setGap(Gutter.Column, LINE.gap);
  const text = Yoga.Node.create();
  text.setMeasureFunc((room: number, mode: number) => {
    const width = mode === MeasureMode.Undefined ? long : Math.min(long, room);
    return { width, height: Math.ceil(long / width) * LINE.text };
  });
  const words = marked ? Yoga.Node.create() : text;
  words.setFlexGrow(TEXT.flexGrow);
  words.setFlexShrink(TEXT.flexShrink);
  words.setMinWidth(TEXT.minWidth);
  words.setMaxWidth(TEXT.maxWidth);
  const mark = Yoga.Node.create();
  if (marked) {
    const row = Yoga.Node.create();
    row.setFlexDirection(FlexDirection.Row);
    row.setGap(Gutter.Column, MARK.gap);
    text.setFlexShrink(1);
    text.setMinWidth(0);
    mark.setWidth(MARK.size);
    mark.setHeight(MARK.size);
    row.insertChild(text, 0);
    row.insertChild(mark, 1);
    words.insertChild(row, 0);
  }
  const action = Yoga.Node.create();
  if (lone) {
    action.setMeasureFunc((room: number, mode: number) => ({
      width: mode === MeasureMode.Exactly ? room : ACTION.width,
      height: ACTION.height,
    }));
    action.setFlexGrow(LONE_LINE.action.flexGrow);
    action.setFlexShrink(LONE_LINE.action.flexShrink);
    action.setMaxWidth(LONE_LINE.action.maxWidth);
  } else {
    action.setWidth(ACTION.width);
    action.setHeight(ACTION.height);
  }
  line.insertChild(words, 0);
  line.insertChild(action, 1);
  line.calculateLayout(undefined, undefined);
  const at = { words: words.getComputedLayout(), mark: mark.getComputedLayout(), action: action.getComputedLayout() };
  line.freeRecursive();
  return at;
}

test("words and their action share a line only while the words fit on one there, else the action goes under them", async () => {
  // They fit beside it: one line, and the room left is the words'.
  const short = await lineOf(184);
  expect(short.words).toMatchObject({ left: 0, top: 0, width: 184 });
  expect(short.action).toMatchObject({ left: 200, top: 0 });
  // One more and they don't: the words take the whole line, never a squeezed column, and the action goes under them.
  const longer = await lineOf(185);
  expect(longer.words).toMatchObject({ top: 0, width: LINE.width, height: LINE.text });
  expect(longer.action).toMatchObject({ left: 0, top: LINE.text });
  // Words of several lines wrap at the line's own width.
  const long = await lineOf(850);
  expect(long.words).toMatchObject({ top: 0, width: LINE.width, height: 3 * LINE.text });
  expect(long.action).toMatchObject({ left: 0, top: 3 * LINE.text });
});

test("an ⓘ after the words stays on the line, whatever they take", async () => {
  // It counts as the words' own width: 160 and the ⓘ's 24 fit beside the action, one more and it goes under them.
  expect((await lineOf(160, { marked: true })).action).toMatchObject({ left: 200, top: 0 });
  expect((await lineOf(161, { marked: true })).action).toMatchObject({ left: 0, top: LINE.text });
  // Wrapped, the words leave the ⓘ its room: it ends where the line does, never past the screen's margin.
  const long = await lineOf(500, { marked: true });
  expect(long.words).toMatchObject({ left: 0, width: LINE.width });
  expect(long.mark.left + long.mark.width).toBe(LINE.width);
});

test("a card's one main button keeps to its label beside the words, and takes the whole line under them", async () => {
  const short = await lineOf(150, { lone: true });
  expect(short.words).toMatchObject({ left: 0, top: 0, width: 184 });
  expect(short.action).toMatchObject({ left: 200, top: 0, width: ACTION.width });
  const long = await lineOf(185, { lone: true });
  expect(long.words).toMatchObject({ top: 0, width: LINE.width });
  expect(long.action).toMatchObject({ left: 0, top: LINE.text, width: LINE.width });
});
