import { describe, expect, test } from "bun:test";
import { LOCALES } from "@agenteschat/i18n/locale";
import { amountProblem, amountText, numberText, parseAmount, readNumber, tidyAmount } from "../src/lib/amounts";

const t = ((key: string, vars?: { a: string; b: string }) =>
  vars ? `${key} ${vars.a}|${vars.b}` : key) as unknown as Parameters<typeof amountProblem>[0];

describe("an amount typed the person's own way", () => {
  test("thousands and decimals by the language's signs", () => {
    for (const [locale, text, amount] of [
      ["pt-BR", "1.500", 1500],
      ["pt-BR", "1.500,50", 1500.5],
      ["pt-BR", "1.234.567", 1_234_567],
      ["pt-BR", "40,5", 40.5],
      ["pt-BR", "40.5", 40.5],
      ["pt-BR", "0,075", 0.075],
      ["pt-BR", "0.075", 0.075],
      ["en", "1,500", 1500],
      ["en", "1,500.50", 1500.5],
      ["en", "12,500", 12_500],
      ["en", "40,5", 40.5],
      ["fr", "1 500", 1500],
      ["fr", "1\u202f500,50", 1500.5],
      ["en", "1'500.50", 1500.5],
      ["ja", "1,500", 1500],
    ] as const)
      expect([locale, text, parseAmount(text, locale)]).toEqual([locale, text, amount]);
  });

  test("both signs typed say which is which, in any language", () => {
    for (const { code: locale } of LOCALES) {
      expect([locale, parseAmount("1,500.50", locale)]).toEqual([locale, 1500.5]);
      expect([locale, parseAmount("1.500,50", locale)]).toEqual([locale, 1500.5]);
    }
  });

  test("what can be two amounts is asked, and each answer is read as it was offered", () => {
    expect(amountProblem(t, "pt-BR", "1,500")).toBe("agent.amountEither 1.500|1,50");
    expect(amountProblem(t, "en", "1.500")).toBe("agent.amountEither 1,500|1.50");
    // A last sign with no digits after it adds nothing.
    expect(amountProblem(t, "en", "1.500,")).toBe("agent.amountEither 1,500|1.50");
    expect(amountProblem(t, "pt-BR", "1,500.")).toBe("agent.amountEither 1.500|1,50");
    expect(parseAmount("1.500,", "pt-BR")).toBe(1500);
    expect(parseAmount("1500,", "pt-BR")).toBe(1500);
    expect(amountProblem(t, "en", "1.234")).toBe("agent.amountEither 1,234|1.2340");
    expect(amountProblem(t, "pt-BR", "1.5000")).toBe("agent.amountEither 15.000|1,50");
    expect(amountProblem(t, "en", "12,5000")).toBe("agent.amountEither 125,000|12.50");
    expect(parseAmount("1.500", "fr")).toBeNaN();
    expect(amountProblem(t, "pt-BR", "1.500")).toBeUndefined();
    expect(amountProblem(t, "pt-BR", "")).toBeUndefined();
    expect(amountProblem(t, "pt-BR", "0")).toBe("agent.budgetInvalid");
  });

  test("no amount: words, a minus, signs that group nothing", () => {
    for (const text of ["dez", "-3", "1.50.0", "1,5,0", "1 50", "1.500.00", ".", ""])
      expect([text, parseAmount(text, "pt-BR")]).toEqual([text, Number.NaN]);
    // Thousands never start with a zero: a sign typed after a small price is no seventy-five.
    expect(parseAmount("0.075,", "en")).toBeNaN();
    expect(parseAmount("0,075.", "pt-BR")).toBeNaN();
  });

  test("the field shows what will be saved, and reads it back the same in every language", () => {
    expect(tidyAmount("1.500", "pt-BR")).toBe("1.500");
    expect(tidyAmount("1500", "en")).toBe("1,500");
    expect(tidyAmount("40,5", "pt-BR")).toBe("40,50");
    expect(tidyAmount("1,500", "pt-BR")).toBe("1,500");
    for (const { code: locale } of LOCALES)
      for (const n of [0, 0.075, 1, 1.234, 1.5, 40.25, 999.999, 1500, 1500.5, 125_000, 1_234_567.891])
        for (const useGrouping of [true, false])
          expect([locale, n, parseAmount(amountText(locale, n, { useGrouping }), locale)]).toEqual([locale, n, n]);
  });

  test("a plain number: three decimals after the language's own sign are decimals", () => {
    expect(readNumber("1,234", "pt-BR")).toBe(1.234);
    expect(readNumber("3.1234", "pt-BR")).toBe(3.1234);
    expect(readNumber("-1.234,5", "pt-BR")).toBe(-1234.5);
    expect(readNumber("1.234", "fr")).toEqual([1234, 1.234]);
    for (const { code: locale } of LOCALES)
      for (const n of [-1.234, 0.5, 2026, 1234.567])
        expect([locale, readNumber(numberText(locale, n), locale)]).toEqual([locale, n]);
  });
});
