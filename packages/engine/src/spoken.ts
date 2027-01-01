import { serverText } from "@agenteschat/i18n";
import type { AppLocale } from "@agenteschat/i18n/locale";
import { type MdBlock, parseMarkdown, plainInline } from "@agenteschat/ui/markdown";
import { cutText } from "./format";

/**
 * A message as a voice reads it to someone who can't look at a screen (ADR 0354): its words, without the marks, the
 * addresses and the emoji a synthesizer would spell out, each line ending where a breath goes. What has no sound (a
 * table, code, a chart, what is past the length) isn't read: it is told in one sentence at the end, in the person's
 * language, so they know to look for it later.
 */

/** What a message holds that isn't read aloud. */
export type Unsaid = "table" | "code" | "chart" | "more";

export interface Spoken {
  text: string;
  unsaid: Unsaid[];
}

/** About 45 seconds of speech: enough for an answer, never a report read whole to somebody driving. */
export const SPOKEN_MAX = 600;

/** The most that is read of a message to find those words: what a voice says never costs the time of a long text. */
const SOURCE_MAX = 5000;
/** Where a word may end: a space, or a letter of a script written without them. */
const WORD_EDGE = /[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/** Emoji and what joins or tints them: read by their names ("party popper"). */
const PICTOGRAPHS = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]|\u{fe0f}|\u{200d}|\u{20e3}/gu;
/** An address in the words: only the site's name is said. */
const ADDRESS = /\bhttps?:\/\/(?:www\.)?([^\s/?#:]+)[^\s]*/gi;
/** Marks between words that are no word: a pause. */
const PAUSES = /\s+[|·•–—→⇒➜]\s+|\s*(?:->|=>)\s*/g;
/** A line that ends a thought by itself. */
const ENDS = /[.!?…:;,。！？：；、]["'”’»)\]]*$/u;
const SENTENCE_END = /[.!?…]+["'”’»)\]]*(?=\s|$)|[。！？]["'”’»)\]」』]*/gu;

/** One line of a message as it is said; "" when it holds no word. */
function line(text: string, nameOf: (handle: string) => string | null | undefined): string {
  const words = plainInline(text)
    .replace(/\*\*|~~|`/g, "")
    .replace(ADDRESS, "$1")
    .replace(/(^|[^\w@.])@([a-zA-Z0-9][a-zA-Z0-9_-]{1,31})/g, (_, before: string, handle: string) => {
      return `${before}${nameOf(handle) ?? handle}`;
    })
    .replace(PICTOGRAPHS, " ")
    .replace(/\s+/g, " ")
    .replace(PAUSES, ", ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(words)) return "";
  return ENDS.test(words) ? words : `${words}.`;
}

/** A block's lines as they are said, and what of it isn't. */
function said(b: MdBlock, nameOf: Parameters<typeof line>[1]): { lines: string[]; unsaid?: Unsaid } {
  switch (b.type) {
    case "heading":
    case "paragraph":
      return { lines: b.text.split("\n").map((l) => line(l, nameOf)) };
    case "list":
      return {
        lines: b.items.map((item, i) => {
          const words = line(item.replace(/^\[[ xX]\]\s+/, ""), nameOf);
          return words && b.ordered && !b.nest ? `${(b.start ?? 1) + i}. ${words}` : words;
        }),
      };
    case "quote":
      return { lines: b.lines.map((l) => line(l, nameOf)) };
    case "table":
      return { lines: [], unsaid: "table" };
    case "code":
      return { lines: [], unsaid: /^(?:chart|mermaid)$/i.test(b.lang) ? "chart" : "code" };
    case "details":
      return { lines: [], unsaid: "more" };
    default:
      return { lines: [] };
  }
}

/**
 * What is read of a message: at most `SOURCE_MAX` of it, ending where a word does, since half a word, or an address cut
 * in its site's name, would be said as another.
 */
function sourceOf(markdown: string): string {
  const head = cutText(markdown, SOURCE_MAX);
  const next = markdown.codePointAt(head.length);
  if (next === undefined) return head;
  let end = head.length;
  if (!WORD_EDGE.test(String.fromCodePoint(next))) while (end > 0 && !WORD_EDGE.test(head.charAt(end - 1))) end--;
  const words = head.slice(0, end || head.length);
  // A link cut in its words or its address: its words are said without the bracket that opens it.
  const open = words.lastIndexOf("[");
  return open > Math.max(words.lastIndexOf("]"), words.lastIndexOf("\n"))
    ? words.slice(0, open) + words.slice(open + 1)
    : words;
}

/** The first of `text` within `max`: whole sentences where one ends past a third of it, else whole words. */
function cutAtSentence(text: string, max: number): string {
  let end = 0;
  // One more than fits, for what follows a sentence that ends right there.
  for (const m of text.slice(0, max + 1).matchAll(SENTENCE_END)) {
    const at = m.index + m[0].length;
    if (at > max) break;
    // A list's number ("2. Deploy") ends no sentence.
    if (!/(?:^|\n)\d+\.$/.test(text.slice(0, at))) end = at;
  }
  if (end > max / 3) return text.slice(0, end).trim();
  const head = cutText(text, max);
  const space = head.lastIndexOf(" ");
  return `${head.slice(0, space > max / 3 ? space : head.length).trim()}…`;
}

/** What a voice reads of a Markdown text, at most `max` characters of it. `nameOf`: whose `@handle` it is. */
export function spoken(
  markdown: string,
  options: { max?: number; nameOf?: (handle: string) => string | null | undefined } = {},
): Spoken {
  const max = options.max ?? SPOKEN_MAX;
  const nameOf = options.nameOf ?? (() => null);
  const source = sourceOf(markdown);
  const unsaid = new Set<Unsaid>(source.length < markdown.length ? ["more"] : []);
  const lines: string[] = [];
  for (const block of parseMarkdown(source, { breaks: true })) {
    const part = said(block, nameOf);
    lines.push(...part.lines.filter(Boolean));
    if (part.unsaid) unsaid.add(part.unsaid);
  }
  let text = lines.join("\n");
  if (text.length > max) {
    text = cutAtSentence(text, max);
    unsaid.add("more");
  }
  return { text, unsaid: [...unsaid] };
}

/** The sentence that tells what wasn't read: only the first thing, since "it's in the chat" covers the rest. */
export function unsaidIn(locale: AppLocale, unsaid: readonly Unsaid[], files = 0): string {
  const first = (["more", "table", "chart", "code"] as const).find((u) => unsaid.includes(u));
  if (first) return serverText(locale, `car.unsaid.${first}`);
  return files > 0 ? serverText(locale, "car.unsaid.files", { count: String(files) }) : "";
}
