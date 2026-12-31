import { expect, test } from "bun:test";
import {
  type DraftQuote,
  draftQuotes,
  forgetQuotes,
  insertQuote,
  quotedDraft,
  rememberQuote,
} from "@agenteschat/client/lib/quotes";
import { useState } from "react";
import { flickDown } from "../chat";
import { field, press, pressable, show, type, words } from "../render";

const { ComposerQuotes } = await import("../../src/features/chat/ComposerQuotes");

const quote: DraftQuote = { text: "**An excerpt**\nIts second line", source: { kind: "message", messageId: "source" } };

test("projects the latest comment without changing any Markdown or counting its separator as field text", () => {
  const draft = "Intro\n\n> **An excerpt**\n> Its second line\r\n\r\nLast **comment**\n\n";
  const key = "quote-preview-projection";
  rememberQuote(key, quote.text, quote.source);
  try {
    const projection = quotedDraft(draft, draftQuotes(key, draft));
    expect(projection.prefix).toBe("Intro\n\n> **An excerpt**\n> Its second line\r\n");
    expect(projection.field).toBe("\r\nLast **comment**\n\n");
    expect(projection.prefix + projection.field).toBe(draft);
    expect(quotedDraft(draft, [])).toMatchObject({ prefix: "", field: draft });
    expect(quotedDraft("> **An excerpt**\n> Its second line", [quote])).toMatchObject({
      prefix: "> **An excerpt**\n> Its second line",
      field: "",
    });
    expect(quotedDraft("", [])).toEqual({ slices: [], prefix: "", field: "" });
  } finally {
    forgetQuotes(key);
  }
});

test("edits earlier comments and leading words, then removes only the selected duplicate", async () => {
  const source = "> **An excerpt**\n> Its second line";
  const initial = `A preface\n\n${source}\nFirst comment\n\nAnother paragraph\n\n${source}\nLast comment`;
  const changes: string[] = [];
  function Draft() {
    const [draft, setDraft] = useState(initial);
    return (
      <ComposerQuotes
        slices={quotedDraft(draft, [quote]).slices}
        onChange={(next) => {
          changes.push(next);
          setDraft(next);
        }}
      />
    );
  }

  await show(<Draft />);
  await press(/Draft text, A preface/);
  expect(field("Draft text").value).toBe("A preface");
  await type("Draft text", "Changed preface");
  await press("Save");

  await press(/Quote 1, \*\*An excerpt\*\*.*First comment/);
  expect(words()).toContain(quote.text.replaceAll("\n", " "));
  expect(field("Comment").value).toBe("First comment\n\nAnother paragraph");
  await type("Comment", "New first comment\n\nAnother paragraph");
  await press("Save");

  await press(/Quote 2, \*\*An excerpt\*\*/);
  expect(field("Comment").value).toBe("Last comment");
  expect(pressable("Go to source message")).toBeNull();
  await press("Remove quote");
  expect(changes).toEqual([
    initial.replace("A preface", "Changed preface"),
    `Changed preface\n\n${source}\nNew first comment\n\nAnother paragraph\n\n${source}\nLast comment`,
    `Changed preface\n\n${source}\nNew first comment\n\nAnother paragraph\n\n\nLast comment`,
  ]);
});

test.each([
  ["a preceding note", "First note", "", "> across\nFirst note", "First note"],
  [
    "earlier paragraphs and spaces",
    "First note  \n\nSecond paragraph  ",
    "",
    "> across\nFirst note  \n\nSecond paragraph  ",
    "First note  \n\nSecond paragraph  ",
  ],
  ["adjacent quotes", "", "", "> across\n", ""],
  ["extra breaks before the quote", "First note\n\n\n", "", "> across\nFirst note\n\n\n", "First note\n\n\n"],
  ["whitespace in the final note", "First note", "  \n", "> across\nFirst note\n\n\n  \n", "First note\n\n\n  \n"],
])("removes the last quote and preserves %s", async (_label, note, finalNote, expectedDraft, expectedField) => {
  const quotes = [
    { ...quote, text: "across" },
    { ...quote, text: "Quartz" },
  ];
  const first = insertQuote("", 0, "across").text + note;
  const initial = insertQuote(first, first.length, "Quartz").text + finalNote;
  const changes: string[] = [];

  await show(<ComposerQuotes slices={quotedDraft(initial, quotes).slices} onChange={(next) => changes.push(next)} />);
  await press("Quote 2, Quartz");
  await press("Remove quote");

  expect(changes).toEqual([expectedDraft]);
  expect(quotedDraft(changes[0] ?? "", quotes).field).toBe(expectedField);
});

test("removing an uncommented middle quote keeps the next quote separate without adding lines to the note", async () => {
  const quotes = ["across", "Connect", "work."].map((text) => ({ ...quote, text }));
  const initial = "> across\nFirst note\n\n> Connect\n\n> work.\n";
  const changes: string[] = [];
  await show(<ComposerQuotes slices={quotedDraft(initial, quotes).slices} onChange={(next) => changes.push(next)} />);
  await press("Quote 2, Connect");
  await press("Remove quote");
  expect(changes).toEqual(["> across\nFirst note\n\n> work.\n"]);
});

test("opens the whole passage, and goes to the message it is from", async () => {
  const passage = `${"Long text ".repeat(95)}Final words`;
  const jumps: string[] = [];
  await show(
    <ComposerQuotes
      slices={quotedDraft(`> ${passage}\n`, [{ ...quote, text: passage }]).slices}
      onChange={() => {}}
      onSource={(from) => jumps.push(from.messageId)}
    />,
  );
  await press(/^Quote 1, Long text/);
  expect(words()).toContain(passage);
  await press("Go to source message");
  expect(jumps).toEqual(["source"]);
});

test("adds a comment between consecutive quotes without treating a file as a message", async () => {
  const file: DraftQuote = { text: "From the file", source: { kind: "file", artifactId: "file" } };
  const draft = "> From the file\r\n> **An excerpt**\n> Its second line\n";
  const changes: string[] = [];
  await show(
    <ComposerQuotes
      slices={quotedDraft(draft, [file, quote]).slices}
      onChange={(next) => changes.push(next)}
      onSource={() => {}}
    />,
  );
  await press("Quote 1, From the file");
  expect(pressable("Go to source message")).toBeNull();
  expect(field("Comment").value).toBe("");
  await type("Comment", "A note");
  await press("Save");
  expect(changes).toEqual(["> From the file\r\nA note\r\n> **An excerpt**\n> Its second line\n"]);
});

test("a comment written in the sheet stays when it is flicked down or left for the source", async () => {
  const changes: string[] = [];
  const jumps: string[] = [];
  await show(
    <ComposerQuotes
      slices={
        quotedDraft("> across\nMine\n\n> Quartz\n", [
          { ...quote, text: "across" },
          { ...quote, text: "Quartz" },
        ]).slices
      }
      onChange={(next) => changes.push(next)}
      onSource={(from) => jumps.push(from.messageId)}
    />,
  );
  await press(/^Quote 1/);
  await flickDown();
  expect(changes).toEqual([]);
  await press(/^Quote 1/);
  await type("Comment", "Changed");
  await flickDown();
  await press(/^Quote 1/);
  await type("Comment", "Again");
  await press("Go to source message");
  expect(changes).toEqual(["> across\nChanged\n\n> Quartz\n", "> across\nAgain\n\n> Quartz\n"]);
  expect(jumps).toEqual(["source"]);
});
