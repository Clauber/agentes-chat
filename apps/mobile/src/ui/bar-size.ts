import { barSide, PAGE_X } from "./page";
import type { OS } from "./type-scale";

/** The navigation bar in numbers: pure, so what stands in it, under it, and the tests share them. */

/**
 * Material 3's small app bar: 64 tall; its icon buttons, 48 wide side by side (`button`: the finger's target `IconButton`
 * lays them out in there, `TOUCH_OF.android`, kept as a number so this module stays pure, and a test holds the two
 * together), 4 from the bar's edges (`edge`), and 4 of room around its title (`titleGap`).
 */
export const MATERIAL_BAR = { height: 64, edge: 4, titleGap: 4, button: 48 } as const;
/** The iPhone's, under the status bar: a conversation's 44-point pill with 4 points over and under it. */
const IOS_BAR = 52;

/**
 * An iPhone Duo's (iOS 27, ADR 0212), the same however it is held: from the window's top, where it starts, where the line
 * of its buttons and its title does, and where it ends. The top inset doesn't say it: closed or on its side there is
 * none, the clock being at the window's side, and upright the clock is on the bar's own line, which the inset takes.
 */
export const DUO_BAR = { top: 24, line: 26, end: 82 } as const;

/** Where the bar ends on `os` under a top inset this tall, for what stands over the whole app, with no stack to ask. */
export function barEnd(os: OS, inset: number): number {
  if (os === "android") return inset + MATERIAL_BAR.height;
  return inset === 0 || inset >= DUO_BAR.end ? DUO_BAR.end : inset + IOS_BAR;
}

/**
 * Whether the system keeps the clock at a side of the window, over the page's own ground (an iPhone Duo closed or on its
 * side): what is drawn at the window's top is not what the clock is read on.
 */
export const clockAtSide = (os: OS, { top, left, right }: { top: number; left: number; right: number }): boolean =>
  os === "ios" && top === 0 && left + right > 0;

/** What the clock and the battery take of the end of the bar's own line on an iPhone Duo held upright, under that inset. */
export const clockOnBar = (os: OS, inset: number): number => (os === "ios" && inset >= DUO_BAR.end ? 128 : 0);

/** What a bar keeps before the clock on its own line. */
const BY_CLOCK = 16;
/** What the buttons of an iPad's window take at the start of its bar. */
const WINDOW_BUTTONS = 68;
/**
 * What the system keeps on each side of a bar that wide before what stands in it, past the window's insets and the clock
 * on its line (`clockOnBar`): `barSide`, but before that clock, and nothing more by the side of an iPhone Duo that has
 * the clock and the bar's own buttons (`right`, the window's inset there). `buttons`: an iPad's window has its own at the
 * bar's start.
 */
export function barSides(
  os: OS,
  {
    width,
    right,
    clock,
    pad,
    buttons,
  }: { width: number; right: number; clock: number; pad: boolean; buttons: boolean },
): { start: number; end: number } {
  "worklet";
  const side = barSide(os, width, pad);
  return {
    start: buttons ? side + WINDOW_BUTTONS : side,
    end: clock > 0 ? BY_CLOCK : os === "ios" && right > 0 ? 0 : side,
  };
}

/** From here on a bar is a wide window's whole: an iPhone Duo open upright is 669, a list's column never more than 470. */
const WIDE = 600;
/** And from here on the window is wide enough for its list to need a whole one's air beside a page too (a Duo's side: 951). */
const WIDER = 700;
/**
 * The air between the box of what starts a bar that wide and that of what ends it. With too little of it an iPhone puts
 * both away in a "…" of its own, which opens nothing, and keeps them there however much room comes back. Read off the
 * Simulator: up to a column's width 10 points are too few and 18 enough, on an open Duo's whole window 18 too few and 28
 * enough. `most`: as wide as that bar gets. A list that had the whole window narrows with its bar drawn: upright 18 are
 * still enough beside the page, on its side too few.
 */
export const barAir = (os: OS, width: number, most = width): number =>
  os === "android" ? 4 : width < WIDE && most < WIDER ? 18 : 28;

/** Your photo at the end of a place's bar on an iPhone, and a finger's room around it. */
export const BAR_PHOTO = 36;
const PHOTO_ROOM = 44;
/** That room by what the bar keeps past it: the photo ends over the end of what the list holds. */
export function photoRoom(kept: number): { width: number; paddingEnd: number } {
  "worklet";
  const paddingEnd = PAGE_X - kept;
  return { width: Math.max(PHOTO_ROOM, BAR_PHOTO + paddingEnd), paddingEnd };
}

/** Where the camera, the clock and the battery end down the side of a closed iPhone Duo, a little air under them. */
const DUO_CLOCK = 156;
/** How far under its top a sheet begins to hold something: `SHEET_TOP`, a number so this module stays pure. */
const SHEET_ROOM = 24;

/** Whether a sheet whose top stands there holds something as high as a clock at the window's side, its × first. */
export const besideClock = (top: number): boolean => top + SHEET_ROOM < DUO_CLOCK;

/** What the stack takes an iPhone's bar for under the top inset, and on a screen wider than it is tall. */
const TAKEN_FOR = 54;
const TAKEN_FOR_WIDE = 32;
/** And an iPad's. */
const TAKEN_FOR_PAD = 50;

/** Whether the stack only takes the system's bar to end there, under a top inset this tall, and hasn't been told. */
export const barGuessed = (said: number, inset: number, pad: boolean): boolean =>
  pad ? said === inset + TAKEN_FOR_PAD : said === inset + TAKEN_FOR || said === inset + TAKEN_FOR_WIDE;

/** The widest iPhone that doesn't fold. A Duo is 466 across closed, and 669 open. */
const WIDEST = 440;

/**
 * Where an iPhone's bar ends, by what the stack says (`said`, 0 with no bar) under a top inset this tall, in a window
 * whose shorter side is `side`. Until the system has told it, the stack goes by a guess, right on every iPhone but a
 * Duo, where each page was laid out by it and then moved. There the bar is known: with something of the system's in it
 * (`titled`) it ends where it always does, and with nothing, closed or on its side, the system says it ends where it
 * starts. An iPhone lying down has no top inset either.
 */
export function iphoneBar(said: number, inset: number, titled: boolean, side: number): number {
  if (!said) return 0;
  // As a Duo turns or folds, a page may still be told the other way's guess, the upright one's among them.
  const guess = barGuessed(said, inset, false) || said === DUO_BAR.end + TAKEN_FOR;
  if (inset >= DUO_BAR.end) return guess ? DUO_BAR.end : Math.max(said, DUO_BAR.end);
  if (inset > 0 || side <= WIDEST || !guess) return said;
  return titled ? DUO_BAR.end : DUO_BAR.top;
}

/** With no status bar over it, iOS 26 puts its own bar this much under the page's top. */
export const BAR_LOWERED = 10;
/**
 * The same under a bar of the app's, which has the status bar's room. As a page slides in over one with no bar, the system
 * has its own at the very top (54 tall, a Duo's 58), and puts it in its place once the page is in.
 */
export const barUnder = (said: number): number =>
  said === TAKEN_FOR || said === DUO_BAR.end - DUO_BAR.top ? said + BAR_LOWERED : said;
