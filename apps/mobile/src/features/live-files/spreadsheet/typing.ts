import { functionNames, type SheetLocale } from "@agenteschat/live/spreadsheet";
import type { Caret } from "../shared/words";

/*
 * What goes into a cell being written besides the letters one types (ADR 0196, ADR 0339): the keys over the keyboard,
 * the sum of the numbers by it, and the address of a cell tapped on the sheet. Pure: the glass writes with it.
 */

/** The words of a cell being written, once something went in. */
export interface Typing {
  text: string;
  /** Where the caret goes. */
  caret: number;
  /** The address just put there: tapped after it, another cell's takes its place. */
  put: Caret | null;
}

const goes = (text: string, { start, end }: Caret, words: string): Typing => ({
  text: text.slice(0, start) + words + text.slice(end),
  caret: start + words.length,
  put: null,
});

/** A key goes where the caret is, over what is chosen. "=" by a value starts a formula with it. */
export const keyInto = (text: string, at: Caret, key: string): Typing =>
  key === "=" && text && !text.startsWith("=")
    ? { ...goes(text, { start: 0, end: 0 }, key), caret: text.length + key.length }
    : goes(text, at, key);

/**
 * The sum's key: in a formula, its name. In a cell with none the sum of the numbers by it (`by`, "C2:C8"), ready to be
 * taken, or to be of others: the next cell tapped takes their place.
 */
export function sumInto(text: string, at: Caret, by: string | null, locale: SheetLocale): Typing {
  const name = `${sumName(locale)}(`;
  if (text.startsWith("=")) return goes(text, at, name);
  const opens = `=${name}`;
  if (!by) return { text: opens, caret: opens.length, put: null };
  const put = { start: opens.length, end: opens.length + by.length };
  return { text: `${opens}${by})`, caret: put.end, put };
}

/** A cell tapped gives its address to a formula that waits for a value there; null where none is taken. */
export function addressInto(
  text: string,
  at: Caret,
  address: string,
  put: Caret | null,
  locale: Pick<SheetLocale, "argSep">,
): Typing | null {
  const over = put?.end === at.start ? { ...at, start: put.start } : at;
  if (over === at && !takesValue(text, at.start, locale)) return null;
  const typing = goes(text, over, address);
  return { ...typing, put: { start: over.start, end: typing.caret } };
}

/** After "=", "(", an operator or the argument separator. */
function takesValue(text: string, at: number, { argSep }: Pick<SheetLocale, "argSep">): boolean {
  if (!text.startsWith("=")) return false;
  const last = text.slice(0, at).trimEnd().slice(-1);
  return last !== "" && (last === argSep || "=(+-*/^&<>:".includes(last));
}

/** SUM as the person's language names it ("SOMA"). */
export const sumName = (locale: SheetLocale): string =>
  functionNames(locale).find(({ canonical }) => canonical === "SUM")?.name ?? "SUM";

/**
 * The keys over the keyboard, in the person's language (`;` between arguments in Portuguese). A tapped cell gives its
 * address, so what one looks for first are the signs between them, which a phone's keyboard keeps two pages away.
 */
export const formulaKeys = (locale: SheetLocale): string[] => [
  "=",
  "+",
  "-",
  "*",
  "/",
  sumName(locale),
  "(",
  ")",
  locale.argSep,
  ":",
  "$",
  "%",
];
