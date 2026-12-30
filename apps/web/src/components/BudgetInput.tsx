import { amountProblem, amountText, tidyAmount } from "@agenteschat/client/lib/amounts";
import { readBudget } from "@agenteschat/client/lib/new-agent";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/lib/toast";
import { AmountInput } from "./AmountInput";

/**
 * A monthly budget typed where it shows, in dollars: saved when the field is left or on Enter, empty for none. `save`
 * says its own error.
 */
export function BudgetInput({
  label,
  saved,
  pending,
  placeholder,
  size,
  className,
  save,
}: {
  label: string;
  saved: number | null;
  /** The amount on its way while a save is; undefined: none is. */
  pending?: number | null;
  placeholder?: string;
  size?: "md" | "sm";
  className?: string;
  save: (amount: number | null) => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const toast = useToast();
  // Only what is typed here and not saved yet: an untouched field follows the saved budget.
  const [draft, setDraft] = useState<string | null>(null);
  // Left with a text that was not saved: the field says so for as long as it stands there.
  const [refused, setRefused] = useState(false);
  const text = draft ?? (saved === null ? "" : amountText(locale, saved));
  const leave = () => {
    const { amount, invalid } = readBudget(text, locale);
    // Undone back to the saved amount while a save is on its way, that amount goes too. First: a saved 0 left as it is
    // is no mistake.
    if (amount === (pending === undefined ? saved : pending)) {
      if (pending === undefined) setDraft(null);
      return;
    }
    if (invalid) {
      setRefused(true);
      return toast.show(amountProblem(t, locale, text) ?? t("agent.budgetInvalid"), "error");
    }
    save(amount).then(
      // As it was left: the same amount in another text ("1500,") is one being typed anew.
      () => setDraft((now) => (now === text || now === tidyAmount(text, locale) ? null : now)),
      () => {},
    );
  };
  return (
    <AmountInput
      aria-label={label}
      size={size}
      className={className}
      value={text}
      placeholder={placeholder}
      invalid={refused}
      onValueChange={(typed) => {
        setRefused(false);
        setDraft(typed);
      }}
      onBlur={leave}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
