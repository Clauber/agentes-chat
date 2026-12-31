import { describe, expect, test } from "bun:test";
import { STRINGS, type Strings } from "@agenteschat/i18n";
import type { RowAction } from "../src/features/channel-sectors/menus";
import { ROW_KEYS, type RowKey, rowKeys } from "../src/features/chats/row-keys";
import { featureKeysEn } from "../src/features/i18n/keys.en";
import { featureKeysPtBR } from "../src/features/i18n/keys.pt-BR";
import { FEATURES } from "../src/features/i18n/locales";
import {
  ACT_AT,
  fullSwipe,
  heldAt,
  holdFrom,
  KEY_W,
  keyMiddle,
  keyShown,
  keySpan,
  keysWidth,
  staysOpen,
  swipeActs,
  swipeArmed,
  swipeOffsets,
  swipeSlop,
  WORD_MAX,
} from "../src/ui/swipe";
import { closeWaitingRows, noteWaitingRow } from "../src/ui/swipe-open";

// A row of an iPhone 402 points wide, on its three keys.
const ROW = 402;
const OPEN = keysWidth(3);

/** The line of a full swipe as a finger crosses it: what is felt, going one way and the other. */
const felt = (path: readonly number[], crosses: (at: number, was: boolean) => boolean) => {
  let armed = false;
  const ticks: number[] = [];
  for (const at of path) {
    const now = crosses(at, armed);
    if (now !== armed) ticks.push(now ? at : -at);
    armed = now;
  }
  return ticks;
};

describe("where a row's swipe starts", () => {
  test("a clear move to the side, past what a scroll that drifts makes; Android asks for a little more", () => {
    expect(swipeOffsets(false, true, true, false)).toEqual([-12, 12]);
    expect(swipeOffsets(true, true, true, false)).toEqual([-16, 16]);
  });

  test("a pull toward a side with nothing on it is the screen's, however fast it goes", () => {
    const [toLeft, toRight] = swipeOffsets(false, false, true, false);
    expect(toLeft).toBe(-12);
    expect(toRight).toBeGreaterThan(4096);
    const [left, right] = swipeOffsets(true, true, false, false);
    expect(left).toBeLessThan(-4096);
    expect(right).toBe(16);
  });

  test("waiting open, a row takes the drag back over its keys before the screen's own pull does", () => {
    expect(swipeOffsets(false, false, true, true)).toEqual([-9, 9]);
    expect(swipeSlop(false, true)).toBeLessThan(swipeSlop(false, false));
  });

  test("nothing jumps as a drag starts, and one whose first event comes late is under the finger at once", () => {
    // Just past the slop: the row starts from where it is.
    expect(holdFrom(0, -12, -12, 12) - 12).toBe(0);
    // Caught on its way back at 90, it goes on from there.
    expect(holdFrom(-90, 12, 12, 12) + 12).toBe(-90);
    // The first event 100 further: those 100 are followed, not swallowed.
    expect(holdFrom(0, -112, -112, 12) - 112).toBe(-100);
  });

  test("a gesture that counts from zero once taken, as the iPhone's does, leaves nothing the finger had gone behind", () => {
    // Taken at 40 of a quick swipe, its own count at 0: the row is 28 along at once, and with the finger from there.
    expect(holdFrom(0, -40, 0, 12)).toBe(-28);
    expect(holdFrom(0, -40, 0, 12) - 100).toBe(-128);
    // As far as on a system that counts from where the finger came down.
    expect(holdFrom(0, -40, 0, 12) - 100).toBe(holdFrom(0, -40, -40, 12) - 140);
  });
});

describe("the iPhone's keys under a row", () => {
  const strip = (moved: number, count: number, taken = 0) =>
    Array.from({ length: count }, (_, place) => keySpan(moved, count, place, taken));

  test("color fills what the row uncovers, wherever the finger is, with no gap and nothing under the row", () => {
    for (const count of [1, 2, 3])
      for (const moved of [0, 7, 40, KEY_W, 180, ROW]) {
        const keys = strip(moved, count);
        expect(keys[0]?.end).toBe(0);
        for (const [place, key] of keys.entries())
          expect(key.end + key.width).toBeCloseTo(keys[place + 1]?.end ?? moved, 6);
      }
    // A row passing its own place on the way back uncovers nothing.
    expect(strip(-3, 2)).toEqual([
      { end: 0, width: 0 },
      { end: 0, width: 0 },
    ]);
  });

  test("open, each key has its whole width, its icon and word in its middle", () => {
    expect(OPEN).toBe(3 * KEY_W);
    expect(keysWidth(0)).toBe(0);
    for (const key of strip(OPEN, 3)) {
      expect(key.width).toBe(KEY_W);
      expect(keyShown(key.width)).toBe(1);
      expect(keyMiddle(key.width, 0)).toBe(KEY_W / 2);
    }
    expect(keyShown(12)).toBe(0);
  });

  test("the outermost takes the whole strip once letting go does it, its icon beside the row", () => {
    const [lead, other] = strip(300, 3, 1);
    expect(lead).toEqual({ end: 0, width: 300 });
    expect(other?.width).toBe(100);
    expect(keyMiddle(300, 1)).toBe(300 - KEY_W / 2);
    // On its way there and back it never leaves the strip.
    for (const taken of [0, 0.3, 0.7, 1]) {
      const { width } = keySpan(300, 3, 0, taken);
      expect(width).toBeLessThanOrEqual(300);
      expect(keyMiddle(width, taken) + KEY_W / 2).toBeLessThanOrEqual(width);
    }
  });

  test("a full swipe is felt as the finger crosses its line and as it goes back, never twice for a shaky hand", () => {
    const crosses = (at: number, was: boolean) => fullSwipe(at, OPEN, ROW, was);
    const line = OPEN + 24;
    expect(felt([60, OPEN, line - 1, line, line - 4, line + 3, line - 25, 180, line + 8], crosses)).toEqual([
      line,
      -(line - 25),
      line + 8,
    ]);
    // Its keys always show first: on a narrow row, or on one with a single key, the line still stands past them.
    expect(fullSwipe(OPEN + 10, OPEN, 280, false)).toBe(false);
    expect(fullSwipe(keysWidth(1) + 10, keysWidth(1), ROW, false)).toBe(false);
    expect(fullSwipe(keysWidth(1) + 140, keysWidth(1), 900, false)).toBe(true);
  });

  test("let go short of it with a whole key in view, the row waits open; as much of the way back closes it", () => {
    expect(staysOpen(KEY_W + 1, 0, OPEN, false)).toBe(true);
    expect(staysOpen(KEY_W - 1, 0, OPEN, false)).toBe(false);
    expect(staysOpen(OPEN - KEY_W + 1, 0, OPEN, true)).toBe(true);
    expect(staysOpen(OPEN - KEY_W - 1, 0, OPEN, true)).toBe(false);
    // One key alone: half the way, either way.
    for (const was of [false, true]) expect(staysOpen(keysWidth(1) / 2 + 1, 0, keysWidth(1), was)).toBe(true);
    for (const was of [false, true]) expect(staysOpen(keysWidth(1) / 2 - 1, 0, keysWidth(1), was)).toBe(false);
  });

  test("a flick decides by itself, wherever the row is", () => {
    for (const was of [false, true]) {
      expect(staysOpen(40, 900, OPEN, was)).toBe(true);
      expect(staysOpen(OPEN, -900, OPEN, was)).toBe(false);
    }
  });

  test("a row whose keys all have to be pressed gives a little past them", () => {
    expect(heldAt(80, keysWidth(2))).toBe(80);
    expect(heldAt(keysWidth(2) + 90, keysWidth(2))).toBe(keysWidth(2) + 30);
  });
});

describe("Android's swipe to act (Material 3's SwipeToDismissBox)", () => {
  test("it acts past 56, or on a fling that would cross it, and ticks once as the finger does", () => {
    expect(ACT_AT).toBe(56);
    const crosses = (at: number, was: boolean) => swipeArmed(at, ACT_AT, was);
    expect(felt([30, 55, 56, 54, 60, 48, 56, 40, 58, 0], crosses)).toEqual([56, -40, 58, -0]);
    expect(swipeActs(56, 0, false)).toBe(true);
    expect(swipeActs(50, 0, false)).toBe(false);
    expect(swipeActs(30, 800, false)).toBe(true);
    // Flung back home from past the line: nothing is done.
    expect(swipeActs(60, -800, true)).toBe(false);
  });
});

describe("the rows waiting open", () => {
  test("the next touch closes every one, or all but the row it is on, and says whether there was any", () => {
    const closed: string[] = [];
    const row = (name: string) => {
      const close = () => {
        closed.push(name);
        noteWaitingRow(close, false);
      };
      return close;
    };
    const [a, b] = [row("a"), row("b")];
    expect(closeWaitingRows()).toBe(false);
    noteWaitingRow(a, true);
    expect(closeWaitingRows(a)).toBe(false);
    noteWaitingRow(b, true);
    expect(closeWaitingRows(b)).toBe(true);
    expect(closed).toEqual(["a"]);
    expect(closeWaitingRows()).toBe(true);
    expect(closed).toEqual(["a", "b"]);
    expect(closeWaitingRows()).toBe(false);
  });
});

describe("what a conversation's swipe offers", () => {
  const channel = { kind: "channel" as const, muted: false };
  const dm = { kind: "dm" as const };

  test("on the iPhone a channel's silence, the favorite, and at the edge what a full swipe does: read or unread", () => {
    expect(rowKeys(channel, false, "read", false)).toEqual(["mute", "favorite", "read"]);
    expect(rowKeys({ ...channel, muted: true }, true, "read", false)).toEqual(["unmute", "unfavorite", "read"]);
    expect(rowKeys(dm, false, "unread", false)).toEqual(["favorite", "unread"]);
  });

  test("a row with nothing to mark keeps its other keys, and one that can't be a favorite has none", () => {
    expect(rowKeys(channel, false, null, false)).toEqual(["mute", "favorite"]);
    expect(rowKeys(dm, null, "read", false)).toEqual([]);
    expect(rowKeys(dm, null, "read", true)).toEqual([]);
  });

  test("on Android the one action is the same on every row: the favorite", () => {
    expect(rowKeys(channel, false, "read", true)).toEqual(["favorite"]);
    expect(rowKeys(dm, true, null, true)).toEqual(["unfavorite"]);
  });

  test("every key's word stands in it whole, at its one size, in every language", () => {
    const long: string[] = [];
    for (const [code, words] of Object.entries({ ...FEATURES, en: featureKeysEn, "pt-BR": featureKeysPtBR })) {
      const said = words as typeof featureKeysEn;
      const { forget, ruleRemove } = said.intentAgents.knows;
      const spam = (STRINGS[code as keyof typeof STRINGS] as Strings).agentEmail.folder.spam;
      for (const word of [...Object.values(said.chats.swipe), said.activity.done, forget, ruleRemove, spam])
        if ([...word].length > WORD_MAX) long.push(`${code}: ${word}`);
    }
    expect(long).toEqual([]);
  });

  test("each key does an action of the long press's menu", () => {
    const does = Object.fromEntries(Object.entries(ROW_KEYS).map(([key, k]) => [key, k.does]));
    expect(does).toEqual({
      mute: "mute",
      unmute: "mute",
      favorite: "pin",
      unfavorite: "pin",
      read: "read",
      unread: "read",
    } satisfies Record<RowKey, RowAction["key"]>);
  });
});
