import { describe, expect, test } from "bun:test";
import { spoken, unsaidIn } from "../src";

/** What a voice reads of an agent's message to somebody driving (ADR 0354). */

describe("spoken", () => {
  test("a message's marks, addresses and emoji are never spelled out", () => {
    const { text, unsaid } = spoken(
      "## Release\n\n**Done** 🎉 The build is on [the board](https://example.com/b/1), and `main` is green.\nSee https://www.example.com/runs/42?tab=logs",
    );
    expect(text).toBe("Release.\nDone The build is on the board, and main is green.\nSee example.com.");
    expect(unsaid).toEqual([]);
  });

  test("each item of a list is a breath of its own, a numbered one with its number", () => {
    expect(spoken("Three left:\n- the login\n- [ ] the *tests*\n- docs!").text).toBe(
      "Three left:\nthe login.\nthe tests.\ndocs!",
    );
    expect(spoken("1. Build\n2. Deploy").text).toBe("1. Build.\n2. Deploy.");
  });

  test("a table, a chart and code are told of, not read", () => {
    const { text, unsaid } = spoken(
      "Sales went up.\n\n| Month | Sales |\n|---|---|\n| May | 10 |\n\n```chart\n{}\n```\n\n```ts\nconst a = 1;\n```",
    );
    expect(text).toBe("Sales went up.");
    expect(unsaid).toEqual(["table", "chart", "code"]);
    expect(unsaidIn("en", unsaid)).toBe("There's a table in the chat.");
    expect(unsaidIn("pt-BR", unsaid)).toBe("Tem uma tabela na conversa.");
  });

  test("a mention is said by its name", () => {
    const nameOf = (handle: string) => (handle === "dev" ? "Theo" : null);
    expect(spoken("I asked @dev, and @bia knows. Write to ana@example.com", { nameOf }).text).toBe(
      "I asked Theo, and bia knows. Write to ana@example.com.",
    );
  });

  test("a long answer stops at the end of a sentence and says there is more", () => {
    const long = `${"This sentence is one of many. ".repeat(40)}`;
    const { text, unsaid } = spoken(long, { max: 100 });
    expect(text).toBe("This sentence is one of many. This sentence is one of many. This sentence is one of many.");
    expect(unsaid).toEqual(["more"]);
    // A list's number ends no sentence.
    expect(spoken(`Before all\n1. ${"word ".repeat(60)}`, { max: 60 }).text).not.toMatch(/1\.$/);
  });

  test("a message of any length is read no farther than a voice could go, and the rest counts as unsaid", () => {
    // The cut falls inside the last letter, which takes two units.
    const code = `\`\`\`\n${"x".repeat(4988)}\n\`\`\`\n`;
    const { text, unsaid } = spoken(`${code}ok𠮷 𠮷`);
    expect(text).toBe("ok.");
    expect(unsaid).toEqual(["more", "code"]);
    expect(spoken(`Done. ${" ".repeat(6000)}Then this`).text).toBe("Done.");
  });

  test("where a long message is cut, no half of a word or of an address is said", () => {
    // What is left to read after the code: `room` characters.
    const after = (room: number, rest: string) => {
      const code = `\`\`\`\n${"x".repeat(5000 - 9 - room)}\n\`\`\`\n`;
      const { text, unsaid } = spoken(code + rest);
      expect(unsaid).toEqual(["more", "code"]);
      return text;
    };
    expect(after(16, "The report is ready today")).toBe("The report is.");
    expect(after(19, "The report is ready today")).toBe("The report is ready.");
    expect(after(20, "Look at https://example.com/b/1 now")).toBe("Look at.");
    expect(after(36, "Look at [the sales board](https://example.com/b/1) now")).toBe("Look at the sales.");
    expect(after(16, "Look at [the sales board](https://example.com/b/1) now")).toBe("Look at the.");
    expect(after(12, "Look at [the sales board](https://example.com/b/1) now")).toBe("Look at the.");
    // Nowhere a word ends: read as far as it goes.
    expect(after(4, "報告書ができました")).toBe("報告書が.");
    expect(spoken(`https://example.com/${"a".repeat(6000)}`).text).toBe("example.com.");
  });

  test.each([".", " ", "*", "_", "[", "|", "-", "`", ">", "=", "!", "\n", "->", " |", ". ", "[[", '."', "1. ", "~~a"])(
    "100,000 of %j take no time",
    (mark) => {
      const began = performance.now();
      const { unsaid } = spoken(`Done ${mark.repeat(100_000)}x`);
      expect(performance.now() - began).toBeLessThan(1000);
      expect(unsaid).toContain("more");
    },
  );

  test("what is only marks or a picture says nothing", () => {
    expect(spoken("👍").text).toBe("");
    expect(spoken("---").text).toBe("");
    expect(unsaidIn("en", [], 2)).toBe("There are 2 files in the chat.");
    expect(unsaidIn("en", [])).toBe("");
  });
});
