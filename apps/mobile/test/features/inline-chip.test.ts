import { describe, expect, test } from "bun:test";
import { CHAT_TEXT } from "../../src/features/chat/logic";
import { CAPS_MIDDLE, INLINE_MARK, inlineChipBox, inlineDrop } from "../../src/ui/type-scale";

describe("a message's link in a message's words, on the phone", () => {
  test("its plate is the line's height, centred on the capitals' middle, in room no taller than the letters", () => {
    for (const text of Object.values(CHAT_TEXT)) {
      for (const k of [1, 1.3, 2]) {
        const drawn = { fontSize: text.fontSize * k, lineHeight: text.lineHeight * k };
        const box = inlineChipBox(drawn, 390);
        expect(box.height).toBe(drawn.lineHeight);
        // A line of any message holds it whole.
        expect(box.maxWidth).toBe(195);
        // A view in a line stands on the baseline: its middle is the capitals' when it is their height.
        expect(box.room / 2).toBeCloseTo(CAPS_MIDDLE * drawn.fontSize, 6);
        // Taller than the font's ascent, Android would push the line's baseline down under it.
        expect(box.room).toBeLessThan(drawn.fontSize);
      }
    }
  });
});

test("a mark in a line of words has its middle on the capitals' middle at every text size, and fits under the ascent", () => {
  for (const { fontSize, lineHeight } of Object.values(CHAT_TEXT)) {
    for (const k of [1, 1.3, 2]) {
      const line = { fontSize: fontSize * k, lineHeight: lineHeight * k };
      const size = Math.round(line.fontSize * INLINE_MARK);
      // Android: on the baseline, its middle is half its size up, and it goes down by the drop.
      expect(size / 2 - inlineDrop("android", size, line)).toBeCloseTo(CAPS_MIDDLE * line.fontSize, 6);
      // iOS: over the line's bottom, whose middle is the capitals'. Two sizes in one line share it.
      expect(inlineDrop("ios", size, line) - inlineDrop("ios", 0, line)).toBeCloseTo(size / 2, 6);
      // Roboto's ascent, the lower of the two platforms' fonts.
      expect(size).toBeLessThan(0.927 * line.fontSize);
    }
  }
  // As measured on a phone, in 17 on 26.
  expect(inlineDrop("ios", 14, { fontSize: 17, lineHeight: 26 })).toBeCloseTo(-2.85, 2);
  expect(Math.round(CHAT_TEXT.md.fontSize * INLINE_MARK)).toBe(14);
});
