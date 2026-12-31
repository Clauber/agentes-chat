import { expect, test } from "bun:test";
import { type Line, piecesOf } from "../../src/features/new/plates";

const WORDS = "Café com Ana sexta 15h no centro";
/** Where a word stands in the line written. */
const at = (word: string) => ({ from: WORDS.indexOf(word), to: WORDS.indexOf(word) + word.length });
/** The line laid out as these, one under the other. */
const laid = (...texts: string[]): Line[] => texts.map((text, i) => ({ text, y: i * 28, height: 28 }));
const plates = (words: string, lines: Line[], marks: { from: number; to: number }[]) =>
  piecesOf(words, lines, marks)?.map(({ before, text, y }) => [before, text, y]);

test("a plate stands under its words, and what is said side by side has one", () => {
  expect(plates(WORDS, laid(WORDS), [at("15h"), at("com Ana"), at("sexta")])).toEqual([
    ["Café ", "com Ana sexta 15h", 0],
  ]);
  expect(plates(WORDS, laid(WORDS), [at("com Ana"), at("15h")])).toEqual([
    ["Café ", "com Ana", 0],
    ["Café com Ana sexta ", "15h", 0],
  ]);
});

test("where the line turns the plate does, without the space it turns at", () => {
  expect(plates(WORDS, laid("Café com Ana ", "sexta 15h no centro"), [at("com Ana"), at("sexta"), at("15h")])).toEqual([
    ["Café ", "com Ana", 0],
    ["", "sexta 15h", 28],
  ]);
});

test("the same word twice, and a line of its own between", () => {
  const words = "Pão\n\npão sexta";
  const from = words.indexOf("sexta");
  expect(plates(words, laid("Pão\n", "\n", "pão sexta"), [{ from, to: from + 5 }])).toEqual([["pão ", "sexta", 56]]);
});

test("lines laid out before the last letters say nothing of where they are", () => {
  const marks = [at("sexta")];
  expect(piecesOf(WORDS, laid("Café com Ana sexta"), marks)).toBeNull();
  expect(piecesOf(WORDS, laid("Chá com Ana sexta 15h no centro"), marks)).toBeNull();
  expect(piecesOf(WORDS, [], marks)).toBeNull();
  expect(piecesOf(WORDS, [], [])).toEqual([]);
});
