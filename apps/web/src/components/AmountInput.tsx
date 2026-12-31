import { usdSign } from "@agenteschat/client/lib/format";
import { useAmountField } from "@agenteschat/client/lib/use-amount-field";
import { AffixInput, Input } from "@agenteschat/ui";
import { type ComponentProps, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

/**
 * An amount in dollars typed the person's own way: left, the field shows it as it will be saved. `bare` where the
 * dollar's sign stands outside the field.
 */
export function AmountInput({
  value,
  onValueChange,
  onFocus,
  onBlur,
  bare = false,
  ...rest
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "inputMode"> & {
  value: string;
  onValueChange: (text: string) => void;
  bare?: boolean;
}) {
  const locale = useTranslation().i18n.language;
  const amount = useAmountField(locale, value, onValueChange);
  // Tab selects the whole field; its text changing as it is entered would leave the caret at the end instead.
  const selected = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    if (amount.inside) selected.current?.select();
  }, [amount.inside]);
  const field: ComponentProps<typeof Input> = {
    ...rest,
    inputMode: "decimal",
    value: amount.text,
    onChange: (e) => amount.type(e.target.value),
    onFocus: (e) => {
      const { selectionStart, selectionEnd, value: shown } = e.currentTarget;
      selected.current = selectionStart === 0 && selectionEnd === shown.length ? e.currentTarget : null;
      amount.enter();
      onFocus?.(e);
    },
    onBlur: (e) => {
      amount.leave();
      onBlur?.(e);
    },
  };
  return bare ? <Input {...field} /> : <AffixInput prefix={usdSign(locale)} {...field} />;
}
