import { expect, test } from "bun:test";
import { draftKeyOf } from "@agenteschat/client/lib/composer-drafts";
import { type DraftQuote, draftQuotes, forgetQuotes, insertQuote, rememberQuote } from "@agenteschat/client/lib/quotes";
import { useState } from "react";
import type { ComposerProps } from "../../src/ui/Composer";
import { field, press, show, type } from "../render";

const { Pressable } = await import("react-native");
const { Composer } = await import("../../src/ui/Composer");
const { drafts } = await import("../../src/lib/drafts");

test("typing after a restored quote keeps the passage on its own line", async () => {
  const key = draftKeyOf("restored");
  rememberQuote(key, "Quartz", { kind: "message", messageId: "first" });
  drafts.set(key, "> Quartz");
  try {
    await show(<Composer draftKey={key} placeholder="Message" onSend={() => {}} />);
    expect(field("Message").value).toBe("");
    await type("Message", "My note");
    expect(drafts.get(key)).toBe("> Quartz\nMy note");
  } finally {
    drafts.set(key, "");
    forgetQuotes(key);
  }
});

test.each([
  ["a note", "\n", "First note"],
  ["CRLF", "\r\n", "First note"],
  ["an intentional blank line", "\n", "\nFirst note"],
  ["spaces and trailing paragraphs", "\n", "  First note  \n\nNext paragraph  \n"],
  ["a whitespace-only note", "\n", "  \n"],
  ["no note", "\n", ""],
])("removing the sole quote preserves %s without its separator", async (_label, separator, note) => {
  const key = draftKeyOf("remove-sole-quote");
  rememberQuote(key, "Quartz", { kind: "message", messageId: "source" });
  drafts.set(key, `> Quartz${separator}${note}`);
  try {
    await show(<Composer draftKey={key} placeholder="Message" onSend={() => {}} />);
    expect(field("Message").value).toBe(note);
    await press("Quote 1, Quartz");
    await press("Remove quote");
    expect(field("Message").value).toBe(note);
  } finally {
    drafts.set(key, "");
    forgetQuotes(key);
  }
});

test("selected quotes leave only the latest comment in the field and go out as Markdown", async () => {
  const draftKey = draftKeyOf("quote-test");
  const quotes = [
    { text: "**First** excerpt\nSecond line", source: { kind: "message", messageId: "first" } },
    { text: "Another `excerpt`", source: { kind: "message", messageId: "second" } },
  ] satisfies DraftQuote[];
  const sent: { text: string; quotes: DraftQuote[] }[] = [];

  function Draft() {
    const [insert, setInsert] = useState<ComposerProps["insert"]>(null);
    return (
      <>
        {quotes.map(({ source, text }, i) => (
          <Pressable
            key={source.messageId}
            accessibilityRole="button"
            accessibilityLabel={`Quote ${i + 1}`}
            onPress={() =>
              setInsert({
                at: i + 1,
                apply: (draft) => {
                  rememberQuote(draftKey, text, source);
                  return insertQuote(draft, draft.length, text);
                },
              })
            }
          />
        ))}
        <Composer
          draftKey={draftKey}
          insert={insert}
          placeholder="Message"
          onSend={(text) => {
            sent.push({ text, quotes: draftQuotes(draftKey, text) });
            forgetQuotes(draftKey);
          }}
        />
      </>
    );
  }

  await show(<Draft />);
  await press("Quote 1");
  await type("Message", `${field("Message").value}First comment`);
  await press("Quote 2");
  await type("Message", `${field("Message").value}Last comment`);
  const visible = field("Message").value;
  await press("Send");
  await new Promise((resolve) => requestAnimationFrame(resolve));

  expect(sent).toEqual([
    {
      text: "> **First** excerpt\n> Second line\nFirst comment\n\n> Another `excerpt`\nLast comment",
      quotes,
    },
  ]);
  expect(visible).toBe("Last comment");
});
