import type { Message, ReplyRef } from "../api/types";
import { forwardedOf } from "./forward";
import { plainLine } from "./markdown";
import { listedText } from "./voice";

/**
 * "Citar": a passage selected in a message or a document goes into the draft as Markdown quote lines at the caret,
 * with the caret on the line under it for the comment, and several accumulate in one draft. Where each passage came
 * from waits beside the draft (`rememberQuote`, per draft key, while the app runs) and goes with the message as
 * `meta.quotes` while its lines are still in the words (`draftQuotes`), so the agent reads each with its source. The
 * message box shows each as the card it is once sent (`quotedDraft`), never its "> " lines.
 */

/** `m` as the source of a passage quoted from it, as the server will write it: its card is whole from the start. */
export const messageSource = (
  m: Pick<Message, "id" | "threadId" | "author">,
  authorName: string,
): Extract<QuoteSource, { kind: "message" }> => ({
  kind: "message",
  messageId: m.id,
  threadId: m.threadId,
  author: m.author,
  authorName,
});

/** The most quotes one message carries (the server's limit too). */
export const MAX_QUOTES = 20;
/** The most characters of one quoted passage (the server's limit too). */
export const QUOTE_CHARS = 1000;

export type QuoteSource =
  | ({ kind: "message"; messageId: string } & Partial<Omit<QuotedPassage, "text" | "messageId" | "edited">> & {
        editedSince?: boolean;
      })
  | { kind: "file"; artifactId: string };

export interface DraftQuote {
  text: string;
  /** Null for the lines a draft was found with (`openDraftQuotes`): nothing says where they came from. */
  source: QuoteSource | null;
}

/** The passage as quoted: trimmed, one blank line at most between its lines, cut at `QUOTE_CHARS`. */
export function quotePassage(raw: string): string {
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > QUOTE_CHARS ? `${text.slice(0, QUOTE_CHARS - 1).trimEnd()}…` : text;
}

/** Markdown quote lines: each line after "> ", a blank one as ">". */
export const quoteLines = (passage: string) =>
  passage
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");

/**
 * The draft with the passage quoted at `caret`, on lines of its own (a blank line before it after other words), and
 * the caret at the start of the line under it.
 */
export function insertQuote(draft: string, caret: number, raw: string): { text: string; caret: number } {
  const passage = quotePassage(raw);
  if (!passage) return { text: draft, caret };
  const at = Math.max(0, Math.min(caret, draft.length));
  const before = draft.slice(0, at);
  const after = draft.slice(at);
  const lead = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const head = `${before}${lead}${quoteLines(passage)}\n`;
  // Words right after the caret start the line under the quote; a line break there would leave an empty one.
  return { text: `${head}${after.startsWith("\n") && after.length > 1 ? after.slice(1) : after}`, caret: head.length };
}

export type DraftQuoteSlice = { kind: "comment"; text: string } | { kind: "quote"; text: string; quote: DraftQuote };

const sourceId = ({ source }: Pick<DraftQuote, "source">) =>
  source && (source.kind === "message" ? source.messageId : source.artifactId);

/**
 * Only remembered passages on whole lines become cards; all other Markdown stays verbatim. Lines don't say which of two
 * messages with the same words they quote: such a passage has no source.
 */
export function splitDraftQuotes(body: string, quotes: readonly DraftQuote[]): DraftQuoteSlice[] {
  const passages = new Map<string, DraftQuote>();
  for (const quote of quotes) {
    const text = quotePassage(quote.text);
    const known = passages.get(text);
    const source = known && sourceId(known) !== sourceId(quote) ? null : quote.source;
    if (text) passages.set(text, { text, source });
  }
  const candidates = [...passages.values()]
    .flatMap((quote) => {
      const text = quoteLines(quote.text);
      return [
        { text, quote },
        { text: text.replace(/\n/g, "\r\n"), quote },
      ];
    })
    .sort((a, b) => b.text.length - a.text.length);
  const slices: DraftQuoteSlice[] = [];
  let comment = 0;
  let at = 0;
  while (at < body.length) {
    const match = candidates.find(({ text }) => {
      if (!body.startsWith(text, at)) return false;
      const end = at + text.length;
      return end === body.length || body[end] === "\n" || body.startsWith("\r\n", end);
    });
    if (match) {
      if (comment < at) slices.push({ kind: "comment", text: body.slice(comment, at) });
      slices.push({ kind: "quote", text: match.text, quote: match.quote });
      at += match.text.length;
      comment = at;
    }
    const next = body.indexOf("\n", at);
    if (next < 0) break;
    at = next + 1;
  }
  if (comment < body.length) slices.push({ kind: "comment", text: body.slice(comment) });
  return slices;
}

export function joinDraftQuotes(slices: readonly DraftQuoteSlice[]): string {
  return slices.map((slice) => slice.text).join("");
}

const START_BREAK = /^\r?\n/;

/** A draft as its box shows it: what is over the field, a card each (`slices`), and the words typed after the last quote. */
export interface QuotedDraft {
  slices: readonly DraftQuoteSlice[];
  /** The draft up to `field`: `prefix + field` is the whole of it. */
  prefix: string;
  field: string;
}

export function quotedDraft(draft: string, quotes: readonly DraftQuote[]): QuotedDraft {
  const slices = splitDraftQuotes(draft, quotes);
  if (!slices.some((slice) => slice.kind === "quote")) return { slices, prefix: "", field: draft };
  const last = slices.at(-1);
  const field = last?.kind === "comment" ? last.text.replace(START_BREAK, "") : "";
  return { slices, prefix: draft.slice(0, draft.length - field.length), field };
}

/** The draft with `words` in its field: they start a line of their own under a quote that ends the draft. */
export const withField = (prefix: string, words: string) =>
  prefix && words && !prefix.endsWith("\n") ? `${prefix}\n${words}` : prefix + words;

/** `draft` with `write`'s words in its field, its quotes as they are. */
export function writeInField(draft: string, quotes: readonly DraftQuote[], write: (field: string) => string) {
  const { prefix, field } = quotedDraft(draft, quotes);
  return withField(prefix, write(field));
}

/** The draft's slices without the quote at `index`, nor the line breaks `insertQuote` put around it. */
export function removeDraftQuote(slices: readonly DraftQuoteSlice[], index: number): DraftQuoteSlice[] {
  const next = slices.filter((slice, at) => at !== index || slice.kind !== "quote");
  const after = slices[index + 1];
  // Its comment starts the draft now.
  if (index === 0 && after?.kind === "comment" && next[0] === after)
    next[0] = { ...after, text: after.text.replace(START_BREAK, "") };
  if (after) {
    const followed = slices[index + 2]?.kind === "quote";
    const separator = followed ? /^(?:\r?\n){2}$/ : /^\r?\n$/;
    if (after.kind !== "comment" || !separator.test(after.text)) return next;
    next.splice(index, 1);
    if (followed) return next;
  }

  const before = slices[index - 1];
  if (before?.kind === "comment") {
    const text = before.text.replace(/(^|[^\r\n])(\r?\n)\r?\n$/, (_, preceding: string, firstBreak: string) =>
      preceding === "" && slices[index - 2]?.kind === "quote" ? firstBreak : preceding,
    );
    next[index - 1] = { kind: "comment", text };
  }
  return next;
}

function commentAt(slices: readonly DraftQuoteSlice[], selected: number) {
  const leading = slices[selected]?.kind === "comment";
  const index = leading ? selected : selected + 1;
  const slice = slices[index];
  const exists = slice?.kind === "comment";
  const raw = exists ? slice.text : "";
  const start = leading ? "" : (raw.match(START_BREAK)?.[0] ?? "");
  const tail = raw.slice(start.length);
  const followed = slices[index + (exists ? 1 : 0)]?.kind === "quote";
  // The line break that ends it and the empty line `insertQuote` puts before the next quote.
  const end = followed ? (tail.match(/(?:\r?\n){1,2}$/)?.[0] ?? "") : "";
  return {
    index,
    exists,
    text: tail.slice(0, tail.length - end.length),
    before: leading ? "" : start || "\n",
    after: followed ? end || start || "\n" : "",
  };
}

/** What the draft says under the quote at `index`, or, for its opening words (a comment slice), those words. */
export const draftComment = (slices: readonly DraftQuoteSlice[], index: number) => commentAt(slices, index).text;

export function withDraftComment(slices: readonly DraftQuoteSlice[], index: number, text: string): DraftQuoteSlice[] {
  const at = commentAt(slices, index);
  const next = [...slices];
  next.splice(at.index, at.exists ? 1 : 0, { kind: "comment", text: at.before + text + at.after });
  return next;
}

const remembered = new Map<string, readonly DraftQuote[]>();
const NONE: readonly DraftQuote[] = [];
const listeners = new Set<() => void>();

function keep(key: string, list: readonly DraftQuote[]) {
  if (list.length > 0) remembered.set(key, list);
  else remembered.delete(key);
  for (const listener of listeners) listener();
}

/** The passages kept for the draft `key`, the same array until they change (`onDraftQuotes`). */
export const rememberedQuotes = (key: string): readonly DraftQuote[] => remembered.get(key) ?? NONE;

/** Where the passages kept for the drafts `keys` came from, messages only; another object once what it says changes. */
export const quotedSources = (keys: readonly string[]) =>
  keys.flatMap((key) => rememberedQuotes(key).flatMap(({ source }) => (source?.kind === "message" ? [source] : [])));

/** Hears every change of `rememberedQuotes`; answers how to stop. */
export function onDraftQuotes(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The passages `body` still quotes, in the order they appear, one of each. */
function passagesIn(body: string, quotes: readonly DraftQuote[]) {
  const slices = splitDraftQuotes(body, quotes).flatMap((slice) => (slice.kind === "quote" ? [slice.quote] : []));
  return [...new Map(slices.map((quote) => [quote.text, quote])).values()];
}

/**
 * Keeps where a passage quoted into the draft `key` came from. `draft`: the words it goes into, when at hand; what they
 * no longer quote is forgotten.
 */
export function rememberQuote(key: string, text: string, source: DraftQuote["source"], draft?: string) {
  const passage = quotePassage(text);
  if (!passage) return;
  const list = rememberedQuotes(key);
  const held = draft === undefined ? null : new Set(passagesIn(draft, list).map((q) => q.text));
  keep(key, [
    ...list.filter((q) => (!held || held.has(q.text)) && (q.text !== passage || sourceId(q) !== sourceId({ source }))),
    { text: passage, source },
  ]);
}

/** The quotes the draft `key`'s words still hold, with their sources, at most `MAX_QUOTES`: its cards, as they are sent. */
export const draftQuotes = (key: string, body: string) =>
  passagesIn(body, rememberedQuotes(key))
    .filter((q) => q.source)
    .slice(0, MAX_QUOTES);

/** What the draft `key` quotes, without the rest of its words: they left it for a file. */
export const quotesAlone = (key: string, body: string) =>
  draftQuotes(key, body)
    .map((q) => quoteLines(q.text))
    .join("\n\n");

/** The draft was sent or dropped. */
export const forgetQuotes = (key: string) => keep(key, NONE);

/** The quote blocks of `body` written as `insertQuote` writes them, and not yet known to the draft `key`, become its quotes. */
function findQuotes(key: string, body: string) {
  for (const { 0: found, index } of body.matchAll(/^>.*(?:\r?\n>.*)*/gm)) {
    // Inside a code block they are code.
    if ((body.slice(0, index).match(/^ {0,3}(?:```|~~~)/gm)?.length ?? 0) % 2) continue;
    const block = found.replace(/\r/g, "");
    const words = block.replace(/^> ?/gm, "");
    const known = rememberedQuotes(key).some((q) => q.text === words);
    if (!known && quoteLines(quotePassage(words)) === block) rememberQuote(key, words, null);
  }
}

/** A message's words go back to the draft `key` to be changed: what it quoted is quoted there again. */
export function recallQuotes(key: string, { body, meta }: Pick<Message, "body" | "meta">) {
  if (Array.isArray(meta?.quotes)) for (const q of meta.quotes) rememberQuote(key, q.text, q.source ?? null);
  findQuotes(key, body);
}

const opened = new Set<string>();

/**
 * The draft `key` as it opens for the first time since the app started: its quote blocks are its quotes, whose sources
 * went with the app. Lines typed by hand from then on stay words.
 */
export function openDraftQuotes(key: string, body: string) {
  if (opened.has(key)) return;
  opened.add(key);
  findQuotes(key, body);
}

/** What unsent quotes of the message `sourceId` say of it, now `source` (null: deleted), as the lists do (`withQuotesOf`). */
export function requoteDrafts(sourceId: string, source: Pick<Message, "body" | "meta"> | null) {
  for (const [key, list] of remembered) {
    const now = quotesNow(list, sourceId, source);
    if (now !== list) keep(key, now as DraftQuote[]);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A quoted passage as the server takes it: its words and its source's id. */
export interface PostedQuote {
  text: string;
  messageId?: string;
  artifactId?: string;
}

/** `meta.quotes` of a message or a recording being sent, as `chat.post` and `voice.send` take it. */
export function postedQuotes(meta: Record<string, unknown> | undefined): PostedQuote[] {
  const list = meta?.quotes;
  if (!Array.isArray(list)) return [];
  return list.flatMap((q: Partial<DraftQuote>) => {
    if (!q || typeof q.text !== "string" || !q.source) return [];
    const id = q.source.kind === "message" ? q.source.messageId : q.source.artifactId;
    // A message still on its way has no id the server knows.
    if (typeof id !== "string" || !UUID.test(id)) return [];
    return [q.source.kind === "message" ? { text: q.text, messageId: id } : { text: q.text, artifactId: id }];
  });
}

/** A passage of `meta.quotes`, as the server wrote it, and the message it is from. */
export interface QuotedPassage {
  text: string;
  messageId: string;
  threadId: string | null;
  author: ReplyRef["author"];
  authorName: string;
  /** Its writer changed it since, and it no longer says the passage (ADR 0336). */
  edited: boolean;
  deleted: boolean;
}

/**
 * The passage these quote lines of a message are (`words`, without their "> "), when it came from another message.
 * Null for lines the person typed or changed, and for a file's words.
 */
export function passageOf(meta: Record<string, unknown> | undefined, words: string): QuotedPassage | null {
  const list = Array.isArray(meta?.quotes) ? meta.quotes : [];
  if (list.length === 0) return null;
  const passage = quotePassage(words);
  for (const q of list) {
    const from = q?.source;
    if (typeof q?.text !== "string" || from?.kind !== "message" || !from.author) continue;
    if (typeof from.messageId !== "string" || quotePassage(q.text) !== passage) continue;
    return {
      text: passage,
      messageId: from.messageId,
      threadId: typeof from.threadId === "string" ? from.threadId : null,
      author: from.author,
      authorName: typeof from.authorName === "string" ? from.authorName : "",
      edited: from.editedSince === true,
      deleted: from.deleted === true,
    };
  }
  return null;
}

/** Words alone: their marks, spaces and case don't count, as for the server (`holdsPassage` in the engine's messages.ts). */
const bareWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** `quotes` with what they say of the message `sourceId`, now `source` (null: deleted); the same array when none is from it. */
function quotesNow(
  quotes: readonly { text?: unknown; source?: unknown }[],
  sourceId: string,
  source: Pick<Message, "body" | "meta"> | null,
) {
  const of = (q: { source?: unknown }) => (q?.source as { messageId?: unknown } | null | undefined)?.messageId;
  if (!quotes.some((q) => of(q) === sourceId)) return quotes;
  const words = source ? [listedText(source.body, source.meta), forwardedOf(source.meta)?.body ?? ""].join("\n") : "";
  const said = [plainLine(words), words].map(bareWords);
  return quotes.map((q) => {
    if (of(q) !== sourceId) return q;
    const { editedSince: _, deleted: __, ...from } = q.source as Record<string, unknown>;
    const holds = said.some((w) => w.includes(bareWords(String(q.text))));
    return { ...q, source: { ...from, ...(!source ? { deleted: true } : holds ? {} : { editedSince: true }) } };
  });
}

/**
 * `m` with what its quotes say of the message `sourceId`, now `source` (null: deleted), as the server writes it in the
 * row (`copiesOf`): no event brings a message that only quotes a changed one. The same message when it quotes none of it.
 */
export function withQuotesOf(m: Message, sourceId: string, source: Pick<Message, "body" | "meta"> | null): Message {
  const quotes = m.meta?.quotes;
  if (!Array.isArray(quotes)) return m;
  const now = quotesNow(quotes, sourceId, source);
  return now === quotes ? m : { ...m, meta: { ...m.meta, quotes: now } };
}
