import { useState } from "react";
import { tidyAmount } from "./amounts";

/**
 * What a money field shows, web and phone: left, the amount as it will be saved, thousands signs included; entered,
 * the same amount without them, because a digit added to "1.500" or taken from it would read as 1.5.
 */
export function useAmountField(locale: string, value: string, onChange: (text: string) => void) {
  // Null: nobody is in the field. `typed`: the last text typed since it was entered, shown as it is.
  const [inside, setInside] = useState<{ typed?: string } | null>(null);
  return {
    text: inside && inside.typed !== value ? tidyAmount(value, locale, { useGrouping: false }) : value,
    inside: inside !== null,
    enter: () => setInside({}),
    type: (text: string) => {
      setInside({ typed: text });
      onChange(text);
    },
    leave: () => {
      setInside(null);
      const shown = tidyAmount(value, locale);
      if (shown !== value) onChange(shown);
    },
  };
}
