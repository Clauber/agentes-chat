import { afterEach, expect, test } from "bun:test";
import { ApiError, type ReplyRef } from "@agenteschat/client";
import { MAX_MESSAGE_LENGTH } from "@agenteschat/client/lib/message-length";
import { forgetQuotes, messageSource, quotedDraft, quoteLines, rememberQuote } from "@agenteschat/client/lib/quotes";
import { live, message, openChat, pass } from "../chat";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  field,
  phone,
  press,
  pressable,
  seedState,
  show,
  type,
  words,
} from "../render";

const { ComposerQuotes } = await import("../../src/features/chat/ComposerQuotes");
const { ReplyCard } = await import("../../src/features/chat/OriginalCard");
const { ReplyQuote } = await import("../../src/features/chat/QuoteLine");

const SAID = "019a0000-0000-7000-8000-000000000001";
const PASSAGE = "Two halves, ten minutes apart.";
const ada = messageSource({ id: SAID, threadId: null, author: { type: "agent", id: ADA_ID } }, "Ada");

afterEach(() => forgetQuotes(`channel:${ENG_ID}`));

const inTheBox = (source: Parameters<typeof quotedDraft>[1][number]["source"], left = seedState()) =>
  show(
    <ComposerQuotes
      slices={quotedDraft(`${quoteLines(PASSAGE)}\nMine`, [{ text: PASSAGE, source }]).slices}
      onChange={() => {}}
      onSource={() => {}}
    />,
    { state: left },
  );

test("a quote in the field says who wrote it and when, as it will once sent", async () => {
  await inTheBox(ada);
  expect(words()).toContain("Ada");
  expect(words()).toMatch(/\d{1,2}:\d{2}/);
  expect(words()).toContain(PASSAGE);
});

test("an author who left has their initials for a face", async () => {
  await inTheBox({ ...ada, author: { type: "person", id: null }, authorName: "Zoe Prado" });
  expect(words()).toMatch(/^ZZoe Prado/);
});

test("a quote nothing is known of shows its words alone", async () => {
  await inTheBox(null);
  expect(words()).toBe(PASSAGE);
  await press(/^Quote 1/);
  expect(pressable("Go to source message")).toBeNull();
});

test("a deleted message's words are not in the field either, nor is the way to it", async () => {
  await inTheBox({ ...ada, deleted: true });
  expect(words()).toBe("Original message deleted");
  await press(/^Quote 1/);
  expect(words()).not.toContain(PASSAGE);
  expect(pressable("Go to source message")).toBeNull();
  expect(pressable("Remove quote")).not.toBeNull();
});

test("a passage of a message is its card where it was sent and where it is being written, until it is deleted", async () => {
  const state = seedState();
  const body = `First this.\n\n${PASSAGE}`;
  state.messages = [
    message({ id: SAID, body, author: { type: "agent", id: ADA_ID } }),
    message({ body: `${quoteLines(PASSAGE)}\nTwenty.`, meta: { quotes: [{ text: PASSAGE, source: ada }] } }),
    message({ body: "> Words of my own\nSaid." }),
  ];
  await openChat({ state });
  rememberQuote(`channel:${ENG_ID}`, PASSAGE, ada);
  const box = /^Message/;
  await type(box, `${quoteLines(PASSAGE)}\nIs that enough?`);
  expect(field(box).value).toBe("Is that enough?");
  const card = new RegExp(`^Ada, .*\\d:\\d{2}.*, ${PASSAGE}`);
  expect(pressable(card)).not.toBeNull();
  expect(pressable(new RegExp(`^Quote 1, Ada, .*${PASSAGE}`))).not.toBeNull();
  expect(words()).toContain("Words of my own");
  await live(ENG_ID, { type: "message.deleted", channelId: ENG_ID, threadId: null, messageId: SAID });
  expect(words()).not.toContain(PASSAGE);
  expect(words().split("Original message deleted")).toHaveLength(3);
  expect(words()).toContain("Twenty.");
  expect(field(box).value).toBe("Is that enough?");
});

const REPLY: ReplyRef = {
  messageId: SAID,
  threadId: null,
  author: { type: "agent", id: ADA_ID },
  authorName: "Ada",
  excerpt: PASSAGE,
};

test("what a reply answers says who wrote it, when and what, and goes to it", async () => {
  const went: unknown[] = [];
  const draw = (over: Partial<ReplyRef>) =>
    show(<ReplyCard reply={{ ...REPLY, ...over }} onJump={(to) => went.push(to.messageId)} />);
  await draw({});
  expect(words()).toMatch(new RegExp(`^Ada.*\\d:\\d{2}.*${PASSAGE}$`));
  await press(/^Reply to Ada: Two halves/);
  expect(went).toEqual([SAID]);
  await draw({ excerpt: "", media: "voice" });
  expect(words()).toMatch(/Voice message$/);
  await draw({ excerpt: "floor-plan.png" });
  expect(words()).toMatch(/floor-plan\.png$/);
  await draw({ author: { type: "person", id: null }, authorName: "Zoe Prado" });
  expect(words()).toMatch(/^ZZoe Prado/);
  // Deleted: none of its words, and nowhere to go.
  await draw({ deleted: true });
  expect(words()).toBe("Original message deleted");
  expect(controls()).toEqual([]);
  // By the arrow its answer came with, not a conversation's bubble.
  expect(document.querySelector("[data-picture*='sf:']")?.getAttribute("data-picture")).toContain(
    '"sf:arrowshape.turn.up.left"',
  );
});

test("someone else's post opens where it is and its author's name their profile; words of our own only say themselves", async () => {
  const url = "https://social.example.com/someone_else/status/900";
  const authorUrl = "https://social.example.com/someone_else";
  const post = { ...REPLY, messageId: "", author: { type: "app" as const, id: null }, authorName: "someone_else" };
  await show(<ReplyCard reply={{ ...post, url, authorUrl }} />);
  expect(words()).toBe(`S@someone_else${PASSAGE}`);
  phone.links = [];
  await press(/^Reply to @someone_else: Two halves/);
  await press("@someone_else");
  expect(phone.links).toEqual([url, authorUrl]);
  await show(<ReplyCard reply="You asked: call me" />);
  expect(words()).toBe("You asked: call me");
  expect(controls()).toEqual([]);
});

test("the message being answered is its card in the field, and × lets it go", async () => {
  let left = 0;
  const went: unknown[] = [];
  await show(<ReplyQuote reply={REPLY} onJump={(to) => went.push(to.messageId)} onCancel={() => left++} />);
  expect(words()).toMatch(new RegExp(`^Ada.*\\d:\\d{2}.*${PASSAGE}$`));
  await press(`Replying to Ada. ${PASSAGE}`);
  await press("Cancel reply");
  expect([went, left]).toEqual([[SAID], 1]);
});

const post = (state: ReturnType<typeof seedState>) => asked(state, "chat.post").at(-1)?.[2];

test("a draft past the limit goes as a file, and what it quotes stays a card and goes with it", async () => {
  const state = seedState();
  state.messages = [message({ id: SAID, body: PASSAGE, author: { type: "agent", id: ADA_ID } })];
  await openChat({ state });
  rememberQuote(`channel:${ENG_ID}`, PASSAGE, ada);
  const box = /^Message/;
  await type(box, `${quoteLines(PASSAGE)}\n${"a".repeat(MAX_MESSAGE_LENGTH)}`);
  await press("Send as a file");
  await pass();
  expect(field(box).value).toBe("");
  expect(pressable(/^Quote 1, Ada, /)).not.toBeNull();
  await press("Send");
  await pass(200);
  expect(post(state)).toMatchObject({
    body: quoteLines(PASSAGE),
    quotes: [{ text: PASSAGE, messageId: SAID }],
    attachments: [expect.any(String)],
  });
});

test("words that go again, when no agent can answer the message itself, go with what they answer and quote", async () => {
  const state = seedState();
  state.messages = [
    message({ id: SAID, body: PASSAGE, author: { type: "agent", id: ADA_ID } }),
    message({
      author: { type: "person", id: "u-walter" },
      body: `${quoteLines(PASSAGE)}\n@ada is that enough?`,
      mentionedAgentIds: [ADA_ID],
      meta: { replyTo: REPLY, quotes: [{ text: PASSAGE, source: ada }] },
      receipts: {
        seenBy: [ADA_ID],
        pickedBy: [ADA_ID],
        handled: [{ agentId: ADA_ID, runId: "r-failed", status: "failed" }],
        blocked: [],
      },
    }),
  ];
  state.answerNowError = new ApiError(409, "run.not_restartable", "already started");
  await openChat({ state });
  await press("Try again");
  await pass();
  expect(post(state)).toMatchObject({ replyTo: SAID, quotes: [{ text: PASSAGE, messageId: SAID }] });
});
