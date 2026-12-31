import { HANDLE_END } from "@agenteschat/tokens/handle-end";
import type { Message } from "../api/types";
import { INLINE, type MdRangedBlock, parseMarkdown, plainInline, plainLines } from "./markdown";

/**
 * A long message from one agent to another in a conversation, or the report of work another agent handed it (ADR 0034):
 * the apps show how it starts and "Ver mais", which opens the whole message in place. Other messages to people stay
 * whole, and so does everything inside a thread view.
 */

/** About how many characters fit on one line of a message: the web's column and the phone's. */
export const TALK_LINE_CHARS = { web: 96, phone: 40 } as const;

/** Below this many lines (as drawn) a message stays whole. */
const FOLD_MIN_LINES = 12;
/** What the fold hides must be worth a click. */
const FOLD_MIN_MORE = 4;
/** A first paragraph longer than this is cut at a word, with "…". */
const LEAD_MAX_CHARS = 360;
/** One with fewer lines than this goes on into what follows it. */
const LEAD_LINES = 3;
/** What the apps read as one inside a line: marked words, code, an address, a link (a picture's "!" with it). */
const TOKENS = new RegExp(`(?:!(?=\\[))?(?:${INLINE.source})`, "g");
/** What a cut leaves at its end that says nothing before "…". */
const CUT_END = /(?<![\s,;:])[\s,;:]+$/;

const OPENING_MENTION = new RegExp(`^\\s*@([a-zA-Z0-9][a-zA-Z0-9_-]{1,31})${HANDLE_END}`);

/**
 * An agent's message to another agent: it answers another agent's message (`meta.toAgent`, set by the server on
 * every message of a run that agent's message started; `meta.joined` before it), it reports the work that agent handed
 * it (`meta.handedReport`), or it opens by mentioning another agent ("@Iris, …"). `agentOf` reads a handle as an
 * agent's id.
 */
export function talksToAgent(
  m: Pick<Message, "author" | "body" | "meta">,
  agentOf: (handle: string) => string | undefined,
): boolean {
  if (m.author.type !== "agent") return false;
  const self = m.author.id;
  const to = m.meta?.toAgent;
  if (typeof to === "string" && to !== self) return true;
  if (m.meta?.joined === true || m.meta?.handedReport !== undefined) return true;
  const handle = m.body.match(OPENING_MENTION)?.[1];
  const id = handle ? agentOf(handle.toLowerCase()) : undefined;
  return Boolean(id && id !== self);
}

export interface TalkFold {
  /** How it starts (`leadOf`), as Markdown (its mentions and marks kept); plain text when no paragraph opens it. */
  lead: string;
  /** About how many more lines the whole message has. */
  more: number;
}

/** About how many lines `text` takes at `perLine` characters a line, a link counting as its words. */
const linesOf = (text: string, perLine: number) =>
  text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(plainInline(line).trim().length / perLine)), 0);

/** Cut at the last word that fits in `max` characters as read, with "…". */
function cut(text: string, max: number): string {
  const { kept, whole } = startOf(text, max, false);
  return whole ? text : `${kept.replace(CUT_END, "")}…`;
}

type Start = { kept: string; whole: boolean };

/** What of `text` fits in `room` characters as read, and whether it is all of it. `read`: words stand before it. */
function startOf(text: string, room: number, read: boolean): Start {
  let kept = "";
  let at = 0;
  let left = room;
  for (const token of [...text.matchAll(TOKENS), null]) {
    const words = text.slice(at, token?.index);
    const taken = plainInline(words).length;
    if (taken > left) return { kept: kept + wordsIn(words, left, Boolean(kept)), whole: false };
    kept += words;
    left -= taken;
    if (!token) break;
    at = token.index + token[0].length;
    const size = plainInline(token[0]).length;
    if (size > left) {
      const start = startOfToken(token, left, read || /\p{L}/u.test(kept));
      return { kept: kept + start.kept, whole: start.whole && !text.slice(at).trim() };
    }
    kept += token[0];
    left -= size;
  }
  return { kept, whole: true };
}

/**
 * A token, by `INLINE`'s groups: marked words are cut and their mark closed. Code, a link or an address goes whole, or
 * not at all after other words.
 */
function startOfToken([all, , bold, italic, , , , struck]: RegExpExecArray, room: number, read: boolean): Start {
  const mark = bold || struck ? 2 : italic ? 1 : 0;
  if (!mark) return read ? { kept: "", whole: false } : { kept: all, whole: true };
  const { kept, whole } = startOf(all.slice(mark, -mark), room, read);
  if (whole) return { kept: all, whole };
  const words = kept.replace(CUT_END, "");
  return { kept: words && all.slice(0, mark) + words + all.slice(-mark), whole };
}

/** Whole words, but for a long one with nothing before it (`after`) and for a language that writes no spaces. */
function wordsIn(text: string, room: number, after: boolean): string {
  const head = Array.from(text).slice(0, room).join("");
  const space = head.lastIndexOf(" ");
  return space > room * 0.6 || (after && space >= 0) ? head.slice(0, space) : head;
}

/**
 * How a message starts, as written: its first paragraph, and what follows a short one, prose or a list, up to about
 * `LEAD_LINES` lines. "11 of the 12 went out." alone would hide the one that didn't. A heading over them all is left
 * out, and one line that only opens what the fold hides ("What is left:") stays with it, unless nothing else would show.
 * A message that opens with anything else (code, a table): its first line of prose, plain.
 */
function leadOf(blocks: MdRangedBlock[], source: string, perLine: number): string {
  const written = source.split(/\r\n?|\n/);
  let lead = "";
  let opening = "";
  let left = LEAD_LINES;
  for (const block of blocks.slice(blocks.findIndex((b) => b.type !== "heading"))) {
    if (block.type !== "paragraph" && block.type !== "list") break;
    if (block.type === "paragraph" && !lead && !opening) {
      lead = cut(block.text.trim(), LEAD_MAX_CHARS);
      left -= linesOf(lead, perLine);
      continue;
    }
    let joint = lead || opening ? "\n\n" : "";
    for (const line of written.slice(...block.range).filter((l) => l.trim())) {
      if (left < 1) return lead || opening;
      const size = linesOf(line, perLine);
      opening += joint + cut(line, left * perLine);
      left -= size;
      joint = "\n";
      if (size === 1 && /:[*_]*\s*$/.test(line)) continue;
      lead += opening;
      opening = "";
    }
  }
  return lead || opening || cut(plainLines(source)[0] ?? "", LEAD_MAX_CHARS);
}

/**
 * A long text folded to how it starts, or null when it is short enough to read whole. `perLine` is how many characters
 * a line holds where it is drawn (`TALK_LINE_CHARS`): the same message folds sooner on a phone.
 */
export function foldTalk(source: string, perLine: number): TalkFold | null {
  const blocks = parseMarkdown(source, { breaks: true, ranges: true });
  const sizes = blocks.map((b) => {
    switch (b.type) {
      case "paragraph":
      case "heading":
        return linesOf(b.text, perLine);
      case "quote":
        return linesOf(b.lines.join("\n"), perLine);
      case "list":
        return b.items.reduce((n, item) => n + linesOf(item, perLine - 2), 0);
      case "code":
        return b.text.split("\n").length + 1;
      case "table":
        return b.rows.length + 2;
      case "embed":
        return 8;
      default:
        return 1;
    }
  });
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total < FOLD_MIN_LINES) return null;
  const lead = leadOf(blocks, source, perLine);
  if (!lead) return null;
  const more = total - linesOf(lead.replace(/\n{2,}/g, "\n"), perLine);
  return more < FOLD_MIN_MORE ? null : { lead, more };
}
