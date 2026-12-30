import type { CallTranscriptItem } from "../calls/types";
import { toCsv } from "./artifacts";
import { taskClock } from "./task-manager";
import { slugify } from "./text";

/** A raised hand going up or down: a row of its own, never run into the words around it. */
export const isHandMark = (item: Pick<CallTranscriptItem, "mark">) => item.mark === "hand" || item.mark === "hand_down";

/**
 * The transcript's rows as both apps show them: a hand in the reader's words, and a line someone talked over ending
 * in a dash where it was cut.
 */
export function transcriptShown<T extends Pick<CallTranscriptItem, "text" | "mark">>(
  items: readonly T[],
  words: { handUp: string; handDown: string },
): T[] {
  return items.map((item) => {
    if (item.mark === "hand") return { ...item, text: words.handUp };
    if (item.mark === "hand_down") return { ...item, text: words.handDown };
    return item.mark === "cut" ? { ...item, text: `${item.text}—` } : item;
  });
}

/** Two lines of one speaker: an outside meeting is one speaker for all its people, told apart by the name it showed. */
export const sameSpeaker = (a: Pick<CallTranscriptItem, "speaker" | "name">, b: typeof a) =>
  a.speaker === b.speaker && a.name === b.name;

/** The transcript's lines with one speaker's turns run together, in time order. */
export function transcriptTurns(items: readonly CallTranscriptItem[]): CallTranscriptItem[] {
  const out: CallTranscriptItem[] = [];
  for (const item of [...items].sort((a, b) => a.startMs - b.startMs)) {
    const last = out[out.length - 1];
    if (last && !isHandMark(last) && !isHandMark(item) && sameSpeaker(last, item) && item.startMs - last.endMs < 2000) {
      out[out.length - 1] = { ...last, endMs: item.endMs, text: `${last.text} ${item.text}` };
    } else out.push({ ...item });
  }
  return out;
}

/** A cell a spreadsheet would run as a formula (=, +, -, @) reads as the words it is. */
const plainCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** A transcript's turn as both apps hold it. */
type Turn = Pick<CallTranscriptItem, "speaker" | "startMs" | "text" | "name">;

/**
 * A call's transcript to keep (the recap's Transcript tab, "Download text"): its title, then one line a turn,
 * "[1:05] Ada: words". `nameOf`: who said a line.
 */
export function transcriptText(title: string, turns: readonly Turn[], nameOf: (turn: Turn) => string) {
  const lines = turns.map((t) => `[${taskClock(t.startMs)}] ${nameOf(t) || "?"}: ${t.text}`);
  return [title, "", ...lines, ""].join("\n");
}

/** The same as a CSV: time, speaker and words, a header row in the reader's words first. */
export function transcriptCsv(
  header: [time: string, speaker: string, words: string],
  turns: readonly Turn[],
  nameOf: (turn: Turn) => string,
) {
  return toCsv(
    header,
    turns.map((t) => [taskClock(t.startMs), plainCell(nameOf(t)), plainCell(t.text)]),
  );
}

/** A file name for a call's transcript: its title made safe, and the day it started ("standup-2026-12-15.csv"). */
export function transcriptFileName(title: string, startedAt: string, ext: "txt" | "csv") {
  const base = slugify(title).slice(0, 48) || "call";
  return `${base}-${startedAt.slice(0, 10)}.${ext}`;
}
