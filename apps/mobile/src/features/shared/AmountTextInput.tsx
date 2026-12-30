import { useAmountField } from "@agenteschat/client/lib/use-amount-field";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { TextInput } from "react-native";

/** A field for an amount of money typed the person's own way: left, it shows the amount as it will be saved. */
export function AmountTextInput({
  value,
  onChangeText,
  onEndEditing,
  ...props
}: Omit<ComponentProps<typeof TextInput>, "value" | "onChangeText" | "onEndEditing" | "onFocus" | "keyboardType"> & {
  value: string;
  onChangeText: (text: string) => void;
  onEndEditing?: (() => void) | undefined;
}) {
  const amount = useAmountField(useTranslation().i18n.language, value, onChangeText);
  return (
    <TextInput
      {...props}
      value={amount.text}
      onChangeText={amount.type}
      onFocus={amount.enter}
      onEndEditing={() => {
        amount.leave();
        onEndEditing?.();
      }}
      keyboardType="decimal-pad"
    />
  );
}
