import { afterEach, expect, test } from "bun:test";
import { forgetQuotes, messageSource, quotedDraft, quoteLines, rememberQuote } from "@agenteschat/client/lib/quotes";
import { live, message, openChat } from "../chat";
import { ADA_ID, ENG_ID, field, press, pressable, seedState, show, type, words } from "../render";

const { ComposerQuotes } = await import("../../src/features/chat/ComposerQuotes");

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
