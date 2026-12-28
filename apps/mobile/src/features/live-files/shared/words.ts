/**
 * Plain words written by more than one person at once (ADR 0196), the pure part: what changed from one text to the
 * next, where a place of the one is in the other, and where what someone typed goes in words others changed meanwhile.
 * A field of the phone holds the words as one text, whatever the file keeps them in (a document's block, a slide's box).
 */

/** What is chosen in a field's words, by letters: a caret when both are the same. */
export interface Caret {
  start: number;
  end: number;
}

/** One change of a field's text: `remove` characters at `at`, then `insert` there. */
export interface TextDiff {
  at: number;
  remove: number;
  insert: string;
}

/** Whether a place is inside a letter written as two (an emoji), which are only ever one: Yjs loses both when parted. */
const parts = (text: string, at: number) => /^[\ud800-\udbff][\udc00-\udfff]$/.test(text.slice(at - 1, at + 1));

/** The smallest change from one text to the next (what they share at both ends stays); null when they are equal. */
export function textDiff(before: string, after: string): TextDiff | null {
  if (before === after) return null;
  let prefix = 0;
  const shortest = Math.min(before.length, after.length);
  while (prefix < shortest && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  if (parts(before, prefix) || parts(after, prefix)) prefix--;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  )
    suffix++;
  if (parts(before, before.length - suffix) || parts(after, after.length - suffix)) suffix--;
  return { at: prefix, remove: before.length - prefix - suffix, insert: after.slice(prefix, after.length - suffix) };
}

/** A text's words and what parts them. Where nothing does (Chinese, Japanese), each letter is one. */
const wordsIn = (text: string) => text.match(/[^\s\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]+|[\s\S]/g) ?? [];

/** Up to so many words of the one by words of the other are compared: more reads as one change. */
const COMPARED = 250_000;

/**
 * Every change from one text to the next, each where it is in `before`: the words between two of them are the same.
 * More than one person may have written in it since, or an agent that wrote all of it over.
 */
export function textDiffs(before: string, after: string): TextDiff[] {
  const all = textDiff(before, after);
  if (!all?.remove || !all.insert) return all ? [all] : [];
  const was = wordsIn(before.slice(all.at, all.at + all.remove));
  const is = wordsIn(all.insert);
  const across = is.length + 1;
  if (was.length * is.length > COMPARED) return [all];
  // How many words both have from here on, in the same order.
  const shared = new Uint16Array((was.length + 1) * across);
  const both = (a: number, b: number) => shared[a * across + b] as number;
  for (let a = was.length - 1; a >= 0; a--)
    for (let b = is.length - 1; b >= 0; b--)
      shared[a * across + b] = was[a] === is[b] ? both(a + 1, b + 1) + 1 : Math.max(both(a + 1, b), both(a, b + 1));
  const changes: TextDiff[] = [];
  let { at } = all;
  for (let a = 0, b = 0; a < was.length || b < is.length; ) {
    let [out, into] = ["", ""];
    while ((a < was.length || b < is.length) && was[a] !== is[b])
      if (b === is.length || (a < was.length && both(a + 1, b) >= both(a, b + 1))) out += was[a++];
      else into += is[b++];
    const change = textDiff(out, into);
    if (change) changes.push({ ...change, at: at + change.at });
    at += out.length + (was[a++]?.length ?? 0);
    b++;
  }
  return changes;
}

/** The change from `before` to `after` as something typed there, or null: it wasn't. */
function typedAt(before: string, after: string, { start, end }: Caret): TextDiff | null {
  const grew = after.length - before.length;
  // Delete takes the letters before the caret.
  const from = Math.max(0, start === end ? start + Math.min(0, grew) : start);
  const insert = after.slice(from, end + grew);
  if (before === after || before.slice(0, from) + insert + before.slice(end) !== after) return null;
  return { at: from, remove: end - from, insert };
}

/** What the person typed: what their field held before it (`was`) and after it (`next`). */
export interface Typed {
  was: string;
  next: string;
  /** Where the field's caret was, for a system that moves it by itself: what is typed there is for where it belongs. */
  at?: Caret | undefined;
}

/**
 * What was typed, as a change of the words the document has by now (`is`), which the field may not show yet. It goes at
 * the person's caret or over what they chose there (`here`) whenever it was typed at the field's: words typed before
 * others that begin like them read the same a few letters on, among letters with marks of their own.
 */
export function typedIn(is: string, here: Caret | null, { was, next, at: there }: Typed): TextDiff | null {
  const others = textDiffs(was, is);
  if (here) {
    const caret = through(here, textDiffs(is, was));
    const own = typedAt(was, next, caret);
    // The letters taken out are those very ones: someone else's may have come in right before them.
    const from = own && own.at < caret.start ? Math.min(here.end, mapCaret(own.at, others, true)) : here.start;
    if (own) return { at: from, remove: here.end - from, insert: own.insert };
    const astray = there && typedAt(was, next, there);
    if (astray) {
      const at = here.start < here.end ? here.start : Math.max(0, here.start - astray.remove);
      return { at, remove: here.end - at, insert: astray.insert };
    }
  }
  const change = textDiff(was, next);
  if (!change) return null;
  const at = mapCaret(change.at, others, change.remove > 0);
  return { ...change, at, remove: Math.max(0, mapCaret(change.at + change.remove, others) - at) };
}

/** The words there are by now with that typed in them, and where the caret is behind it. */
export function typedInto(is: string, here: Caret | null, typed: Typed): { words: string; at: number } {
  const change = typedIn(is, here, typed);
  if (!change) return { words: is, at: here?.end ?? is.length };
  const { at, remove, insert } = change;
  return { words: is.slice(0, at) + insert + is.slice(at + remove), at: at + insert.length };
}

/**
 * Where a place of the text is after changes made elsewhere (the person's caret under someone else's typing): behind
 * the letter before it, or, when it is said to go `ahead`, before the one after it.
 */
export function mapCaret(pos: number, changes: readonly TextDiff[], ahead = false): number {
  let by = 0;
  for (const { at, remove, insert } of changes) {
    if (pos < at || (pos === at && !ahead)) break;
    if (pos < at + remove) return at + by + insert.length;
    by += insert.length - remove;
  }
  return pos + by;
}

/** What is chosen, once the words it is in changed like this. */
export const through = ({ start, end }: Caret, changes: readonly TextDiff[]): Caret => ({
  start: mapCaret(start, changes),
  end: mapCaret(end, changes),
});
