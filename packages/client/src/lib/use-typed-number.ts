import type { TFunction } from "i18next";
import { useState } from "react";
import { amountQuestion, numberText, readNumber } from "./amounts";

/**
 * A number field typed the person's own way over a value kept as "1500.5": what the field shows, and the question
 * when the text can be two numbers. The value is empty while the text can't be read. Others may set it too: left, a
 * field shows its unread text only until there is a number again.
 */
export function useTypedNumber(t: TFunction, locale: string, value: string, onChange: (value: string) => void) {
  // What is typed here; null: the field follows the value.
  const [typed, setTyped] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  if (left && typed !== null && value !== "") setTyped(null);
  const read = typed === null ? null : readNumber(typed, locale);
  return {
    text: typed ?? (value !== "" && Number.isFinite(Number(value)) ? numberText(locale, Number(value)) : value),
    type: (text: string) => {
      const n = readNumber(text, locale);
      setTyped(text);
      setLeft(false);
      onChange(typeof n === "number" ? String(n) : "");
    },
    leave: () => (typeof read === "number" ? setTyped(null) : setLeft(true)),
    invalid: !!typed?.trim() && typeof read !== "number",
    question: typed === null ? undefined : amountQuestion(t, locale, typed, { money: false }),
  };
}
