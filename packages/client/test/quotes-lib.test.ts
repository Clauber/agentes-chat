import { expect, test } from "bun:test";
import { parseMarkdown } from "@agenteschat/ui/markdown";
import {
  type DraftQuote,
  draftQuotes,
  forgetQuotes,
  insertQuote,
  joinDraftQuotes,
  MAX_QUOTES,
  messageSource,
  openDraftQuotes,
  passageOf,
  postedQuotes,
  QUOTE_CHARS,
  quotedDraft,
  quoteLines,
  quotePassage,
  quotesAlone,
  recallQuotes,
  rememberedQuotes,
  rememberQuote,
  removeDraftQuote,
  requoteDrafts,
  splitDraftQuotes,
  withField,
  writeInField,
} from "../src/lib/quotes";

const ID = "0193b6a4-7c1e-7d2a-9f3b-1a2b3c4d5e6f";

test("a quote goes in on lines of its own, the caret on the line under it", () => {
  expect(insertQuote("", 0, "  Rodar na sexta  ")).toEqual({ text: "> Rodar na sexta\n", caret: 17 });
  // After words: a blank line first, so they stay a paragraph of their own.
  const one = insertQuote("Na quinta.", 10, "e-mail no sábado");
  expect(one.text).toBe("Na quinta.\n\n> e-mail no sábado\n");
  expect(one.caret).toBe(one.text.length);
  // Above an earlier comment: the words after the caret start the line under it.
  const above = insertQuote("> a\nNa quinta.", 0, "b");
  expect(above.text).toBe("> b\n> a\nNa quinta.");
  expect(above.caret).toBe(4);
  // A passage of several paragraphs stays one quote.
  expect(insertQuote("", 0, "um\n\n\n\ndois").text).toBe("> um\n>\n> dois\n");
});

test("quotes and comments read as quotes and paragraphs once sent", () => {
  let draft = insertQuote("", 0, "sexta de manhã").text;
  draft += "Na quinta.";
  draft = insertQuote(draft, draft.length, "10h de sábado").text;
  draft += "Segunda, 9h.";
  expect(parseMarkdown(draft, { breaks: true }).map((b) => b.type)).toEqual([
    "quote",
    "paragraph",
    "quote",
    "paragraph",
  ]);
});

test("a long passage is cut; an empty one changes nothing", () => {
  const long = quotePassage("a".repeat(QUOTE_CHARS + 50));
  expect(long.length).toBe(QUOTE_CHARS);
  expect(long.endsWith("…")).toBe(true);
  expect(insertQuote("oi", 2, "   ")).toEqual({ text: "oi", caret: 2 });
});

test("only the quotes still in the draft go, in the order they appear, at most MAX_QUOTES", () => {
  const key = "thread:t1";
  rememberQuote(key, "primeiro", { kind: "message", messageId: ID });
  rememberQuote(key, "apagado", { kind: "message", messageId: ID });
  rememberQuote(key, "do documento", { kind: "file", artifactId: ID });
  const body = "> do documento\nsim\n\n> primeiro\nnão";
  expect(draftQuotes(key, body).map((q) => q.text)).toEqual(["do documento", "primeiro"]);
  for (let i = 0; i < MAX_QUOTES + 5; i++) rememberQuote(key, `trecho ${i}`, { kind: "message", messageId: ID });
  const many = Array.from({ length: MAX_QUOTES + 5 }, (_, i) => `> trecho ${i}\n`).join("\n");
  expect(draftQuotes(key, many)).toHaveLength(MAX_QUOTES);
  forgetQuotes(key);
  expect(draftQuotes(key, body)).toEqual([]);
});

test("a draft that leaves for a file keeps its quotes with a source, a card each, and nothing else", () => {
  const key = "thread:t1";
  const source = { kind: "message", messageId: ID } as const;
  rememberQuote(key, "one", source);
  rememberQuote(key, "two\nlines", source);
  rememberQuote(key, "nobody's", null);
  const kept = quotesAlone(key, "Before.\n\n> two\n> lines\nyes\n\n> one\n\n> nobody's\n\n> typed by hand");
  expect(kept).toBe("> two\n> lines\n\n> one");
  expect(draftQuotes(key, kept).map((q) => q.text)).toEqual(["two\nlines", "one"]);
  expect(quotesAlone(key, "words")).toBe("");
  forgetQuotes(key);
});

test("what the post carries: each passage with its source's id; a message still on its way is left out", () => {
  expect(
    postedQuotes({
      quotes: [
        { text: "a", source: { kind: "message", messageId: ID } },
        { text: "b", source: { kind: "file", artifactId: ID } },
        { text: "c", source: { kind: "message", messageId: "local-123" } },
      ],
    }),
  ).toEqual([
    { text: "a", messageId: ID },
    { text: "b", artifactId: ID },
  ]);
  expect(postedQuotes(undefined)).toEqual([]);
});

test("quote lines are another message's only while they say its passage", () => {
  const ada = { type: "agent", id: "a-1" };
  const from = { kind: "message", messageId: ID, threadId: "t-1", author: ada, authorName: "Ada" };
  const text = "- one\n\n  two";
  const meta = {
    quotes: [
      { text: "a file's words", source: { kind: "file", artifactId: ID, title: "Plan" } },
      // Not yet read by the server: no author.
      { text: "bare", source: { kind: "message", messageId: ID } },
      { text, source: from },
      { text: "gone", source: { ...from, deleted: true } },
      { text: "changed", source: { ...from, editedSince: true } },
    ],
  };
  const [block] = parseMarkdown(`${quoteLines(text)}\nAgreed.`, { breaks: true });
  const words = block?.type === "quote" ? block.lines.join("\n") : "";
  expect(passageOf(meta, words)).toEqual({
    text,
    messageId: ID,
    threadId: "t-1",
    author: ada,
    authorName: "Ada",
    edited: false,
    deleted: false,
  } as never);
  expect(passageOf(meta, "gone")).toMatchObject({ deleted: true });
  expect(passageOf(meta, "changed")).toMatchObject({ edited: true });
  for (const other of ["gone today", "a file's words", "bare", ""]) expect(passageOf(meta, other)).toBeNull();
  expect(passageOf(undefined, words)).toBeNull();
});

test("draft slices preserve every comment character and hand typed quote line", () => {
  const quote: DraftQuote = { text: "one\n\ntwo", source: { kind: "message", messageId: ID } };
  const body = "  Start  \n\n> hand typed\n> one\n>\n> two\nComment  \n\n";
  const slices = splitDraftQuotes(body, [quote]);
  expect(slices).toEqual([
    { kind: "comment", text: "  Start  \n\n> hand typed\n" },
    { kind: "quote", text: "> one\n>\n> two", quote },
    { kind: "comment", text: "\nComment  \n\n" },
  ]);
  expect(joinDraftQuotes(slices)).toBe(body);
  expect(splitDraftQuotes("", [quote])).toEqual([]);
  expect(joinDraftQuotes(splitDraftQuotes(body, []))).toBe(body);
});

test("draft slices match whole lines only, repeat occurrences and prefer longer passages", () => {
  const short: DraftQuote = { text: "one", source: { kind: "message", messageId: ID } };
  const long: DraftQuote = { text: "one\ntwo", source: { kind: "file", artifactId: ID } };
  const body = "prefix > one\n> one extra\n> one\n> two\n> one\n> one";
  const slices = splitDraftQuotes(body, [short, long]);
  expect(slices.filter((slice) => slice.kind === "quote").map((slice) => slice.quote)).toEqual([long, short, short]);
  expect(joinDraftQuotes(slices)).toBe(body);
  expect(splitDraftQuotes("> one extra", [short])).toEqual([{ kind: "comment", text: "> one extra" }]);
});

test("removing one duplicate quote preserves the other and all comments", () => {
  const quote: DraftQuote = { text: "one", source: { kind: "message", messageId: ID } };
  const body = "> one\nComment  \n\n> one\nEnd";
  const slices = splitDraftQuotes(body, [quote]);
  expect(joinDraftQuotes(removeDraftQuote(slices, 2))).toBe("> one\nComment  \n\n\nEnd");
  expect(joinDraftQuotes(removeDraftQuote(slices, -1))).toBe(body);
  expect(joinDraftQuotes(slices)).toBe(body);
});

test("draft slices keep CRLF line endings and normalize only remembered passages", () => {
  const quote: DraftQuote = { text: "  one\r\n\r\n\r\ntwo  ", source: { kind: "message", messageId: ID } };
  const body = "Before  \r\n> one\r\n>\r\n> two\r\nAfter  ";
  const slices = splitDraftQuotes(body, [quote, { ...quote, text: "  " }]);
  expect(slices).toEqual([
    { kind: "comment", text: "Before  \r\n" },
    { kind: "quote", text: "> one\r\n>\r\n> two", quote: { ...quote, text: "one\n\ntwo" } },
    { kind: "comment", text: "\r\nAfter  " },
  ]);
  expect(joinDraftQuotes(slices)).toBe(body);
});

const FROM = messageSource({ id: ID, threadId: null, author: { type: "agent", id: "ada" } }, "Ada");

test("a draft left from before opens with its quotes, from nobody known; lines typed by hand later stay words", () => {
  const key = "channel:left";
  const draft = "Intro\n\n> one\n>\n> two\nMine\n\n>not a quote of ours\n";
  openDraftQuotes(key, draft);
  expect(rememberedQuotes(key)).toEqual([{ text: "one\n\ntwo", source: null }]);
  expect(quotedDraft(draft, rememberedQuotes(key)).field).toBe("Mine\n\n>not a quote of ours\n");
  // Nothing says where it is from, so nothing is said of it.
  expect(draftQuotes(key, draft)).toEqual([]);
  openDraftQuotes(key, "> typed by hand");
  expect(rememberedQuotes(key)).toHaveLength(1);
  forgetQuotes(key);
});

test("an unsent quote follows its message: edited, deleted and brought back", () => {
  const key = "channel:follows";
  rememberQuote(key, "ten minutes apart", FROM);
  const source = () => rememberedQuotes(key)[0]?.source;
  const before = rememberedQuotes(key);
  requoteDrafts("another", null);
  expect(rememberedQuotes(key)).toBe(before);
  requoteDrafts(ID, { body: "Twenty minutes apart.", meta: {} });
  expect(source()).toEqual({ ...FROM, editedSince: true });
  requoteDrafts(ID, null);
  expect(source()).toEqual({ ...FROM, deleted: true });
  requoteDrafts(ID, { body: "In halves, **ten minutes** apart.", meta: {} });
  expect(source()).toEqual(FROM);
  forgetQuotes(key);
});

test("the words of a message that didn't go come back with what they quoted", () => {
  const key = "channel:back";
  const back = "> nobody's\n\n> one\nMine";
  recallQuotes(key, { body: back, meta: { quotes: [{ text: "one", source: FROM }] } });
  expect(quotedDraft(back, rememberedQuotes(key)).field).toBe("Mine");
  expect(draftQuotes(key, "> one\nMine")).toEqual([{ text: "one", source: FROM }]);
  recallQuotes(key, { body: "Mine", meta: {} });
  forgetQuotes(key);
  expect(rememberedQuotes(key)).toEqual([]);
});

test("words typed under a quote that ends the draft start a line of their own", () => {
  expect(withField("> one", "Mine")).toBe("> one\nMine");
  expect(withField("> one\n", "Mine")).toBe("> one\nMine");
  expect(withField("> one", "")).toBe("> one");
  expect(withField("", "Mine")).toBe("Mine");
});

const OTHER = "0193b6a4-7c1e-7d2a-9f3b-1a2b3c4d5e70";
const JOAO = messageSource({ id: OTHER, threadId: null, author: { type: "person", id: "joao" } }, "João");
const cardsOf = (key: string, draft: string) =>
  splitDraftQuotes(draft, rememberedQuotes(key)).flatMap((s) => (s.kind === "quote" ? [s.quote] : []));

test("the same words quoted from two messages are nobody's, in the box and as sent, until one is quoted alone", () => {
  const key = "channel:same-words";
  let draft = "";
  const quote = (text: string, source: DraftQuote["source"]) => {
    rememberQuote(key, text, source, draft);
    draft = insertQuote(draft, draft.length, text).text;
  };
  quote("Done", FROM);
  quote("Done", FROM);
  expect(cardsOf(key, draft).map((q) => q.source)).toEqual([FROM, FROM]);
  quote("Done", JOAO);
  expect(cardsOf(key, draft).map((q) => q.source)).toEqual([null, null, null]);
  expect(draftQuotes(key, draft)).toEqual([]);
  // One card out: the lines left don't say whose they are.
  expect(cardsOf(key, "> Done\n").map((q) => q.source)).toEqual([null]);
  // All out, and what was quoted before counts no more.
  draft = "";
  quote("Done", JOAO);
  expect(cardsOf(key, draft)).toEqual([{ text: "Done", source: JOAO }]);
  forgetQuotes(key);
});

test("a passage that starts another goes with its own source, as its card says", () => {
  const key = "channel:prefix";
  rememberQuote(key, "Yes, tomorrow", FROM);
  rememberQuote(key, "Yes", JOAO);
  const draft = "> Yes, tomorrow\nGood.\n\n> Yes\nThanks.";
  expect(draftQuotes(key, draft)).toEqual(cardsOf(key, draft));
  expect(draftQuotes(key, draft).map((q) => q.source)).toEqual([FROM, JOAO]);
  forgetQuotes(key);
});

test("the first quote taken out leaves its comment at the start of the draft", () => {
  const quotes = [{ text: "one", source: FROM }];
  for (const [draft, left] of [
    ["> one\nMine", "Mine"],
    ["> one\r\n\nMine", "\nMine"],
    ["> one\nMine\n\n> one\nLast", "Mine\n\n> one\nLast"],
    ["> one\n", ""],
  ] as const)
    expect(joinDraftQuotes(removeDraftQuote(splitDraftQuotes(draft, quotes), 0))).toBe(left);
});

test("words written in the field never land on a quote's line", () => {
  const quotes = [{ text: "one", source: FROM }];
  const mention = (words: string) => `${words}@ada `;
  expect(writeInField("> one", quotes, mention)).toBe("> one\n@ada ");
  expect(writeInField("> one\nMine ", quotes, mention)).toBe("> one\nMine @ada ");
  expect(writeInField("Mine ", quotes, mention)).toBe("Mine @ada ");
});

test("quote marks inside a code block of a draft left from before are code", () => {
  const key = "channel:code";
  const draft = "look:\n```\n> build\n> done\n```\n\n> one\nwhat is it?";
  openDraftQuotes(key, draft);
  expect(rememberedQuotes(key).map((q) => q.text)).toEqual(["one"]);
  forgetQuotes(key);
});
