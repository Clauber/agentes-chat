import type { TFunction } from "i18next";
import { numberFormat } from "./format";

/** How a language writes 12345.6: its thousands sign ("" for one that uses a space) and its decimal sign. */
function signsOf(locale: string) {
  const [, group = "", decimal = "."] = /^12(\D*)345(\D)6$/.exec(numberFormat(locale).format(12_345.6)) ?? [];
  return { group: group.trim(), decimal };
}

/** "1234", or thousands in threes under one sign, which never start with a zero: "1.234.567", "1 234". */
const WHOLE = /^(\d+|[1-9]\d{0,2}([., ])\d{3}(\2\d{3})*)$/;

/**
 * A number as a person types it in their language, with or without thousands signs. Null when it isn't one; both ways
 * it can be read, `[1500, 1.5]`, when the text alone doesn't say. With `money`, that includes three digits after the
 * language's own decimal sign: "1,500" in Portuguese is more likely another language's 1500 than 1.5 dollars.
 */
export function readNumber(
  text: string,
  locale: string,
  { money = false }: { money?: boolean } = {},
): number | [whole: number, decimal: number] | null {
  const [, minus, typed = ""] = /^([-+−]?)(.*)$/.exec(text.trim().replace(/[\s'’]/g, " ")) ?? [];
  const signed = (digits: string) => (minus && minus !== "+" ? -1 : 1) * Number(digits);
  const whole = (part: string) => (WHOLE.test(part) ? part.replace(/\D/g, "") : null);

  const at = Math.max(typed.lastIndexOf(","), typed.lastIndexOf("."));
  const mark = typed[at];
  if (mark === undefined || typed.indexOf(mark) !== at) {
    const digits = whole(typed);
    return digits === null ? null : signed(digits);
  }
  const before = typed.slice(0, at);
  const after = typed.slice(at + 1);
  // A sign with nothing after it says nothing yet: "1.500," is still the "1.500" that English is asked about.
  if (after === "" && WHOLE.test(before)) return readNumber(`${minus}${before}`, locale, { money });
  const digits = before === "" && after ? "0" : whole(before);
  if (digits === null || !/^\d*$/.test(after)) return null;
  const decimal = signed(`${digits}.${after}`);
  // Thousands come in threes, after one to three digits that start with no zero, and alone: "1.234,500" has its decimals.
  if (after.length < 3 || !/^[1-9]\d{0,2}$/.test(before)) return decimal;
  const signs = signsOf(locale);
  // "1.5000" in Portuguese: a digit added to its fifteen hundred, or another language's 1.5.
  if (after.length > 3) return mark === signs.decimal || !money ? decimal : [signed(digits + after), decimal];
  if (mark === signs.group) return signed(digits + after);
  return mark === signs.decimal && !money ? decimal : [signed(digits + after), decimal];
}

/** A plain number as its field shows it, no thousands signs: it may be a year. */
export const numberText = (locale: string, n: number) =>
  numberFormat(locale, { maximumFractionDigits: 10, useGrouping: false }).format(n);

/** An amount of money typed in a field; NaN when it isn't one, or could be two (see `amountProblem`). */
export function parseAmount(text: string, locale: string): number {
  const read = readNumber(text, locale, { money: true });
  return typeof read === "number" && read >= 0 ? read : Number.NaN;
}

/** An amount as its field shows it, by default with thousands signs; `parseAmount` reads the same amount back. */
export function amountText(locale: string, amount: number, { useGrouping = true } = {}): string {
  const decimals = String(amount).split(".")[1]?.length ?? 0;
  // Three decimals would read as thousands: a fourth says they aren't.
  const shown = decimals === 0 ? 0 : decimals === 3 && amount >= 1 ? 4 : Math.max(2, decimals);
  return numberFormat(locale, { minimumFractionDigits: shown, maximumFractionDigits: shown, useGrouping }).format(
    amount,
  );
}

/** What was typed as it will be saved, for a field being left; the text itself while it is no amount. */
export function tidyAmount(text: string, locale: string, options?: { useGrouping: boolean }): string {
  const amount = parseAmount(text, locale);
  return Number.isNaN(amount) ? text : amountText(locale, amount, options);
}

/** The question for a text that can be two amounts, naming how to write each; undefined for any other. */
export function amountQuestion(
  t: TFunction,
  locale: string,
  text: string,
  { money = true }: { money?: boolean } = {},
): string | undefined {
  const read = readNumber(text, locale, { money });
  if (!Array.isArray(read)) return undefined;
  return t("agent.amountEither", { a: amountText(locale, read[0]), b: amountText(locale, read[1]) });
}

/** Why a typed amount can't be saved, in words; undefined for an empty field and for an amount over zero. */
export function amountProblem(t: TFunction, locale: string, text: string): string | undefined {
  if (text.trim() === "" || parseAmount(text, locale) > 0) return undefined;
  return amountQuestion(t, locale, text) ?? t("agent.budgetInvalid");
}
