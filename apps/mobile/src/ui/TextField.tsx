import type { ReactNode, Ref } from "react";
import {
  type StyleProp,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  type TextInputProps,
  View,
  type ViewStyle,
} from "react-native";
import { InfoHint } from "./InfoHint";
import { TOUCH } from "./rhythm";
import { SecretInput } from "./SecretInput";
import { Text, useFieldText } from "./Text";
import { useTheme } from "./theme";
import { useFieldFace } from "./useFieldFace";

/** What a key, a token or an address asks of the keyboard: nothing corrected, capitalised, suggested or kept. */
export const CODE_INPUT = {
  autoCapitalize: "none",
  autoCorrect: false,
  autoComplete: "off",
  spellCheck: false,
} as const satisfies TextInputProps;

export interface TextFieldProps extends Omit<TextInputProps, "ref" | "style"> {
  /** What the field is for: over it, and what a screen reader says. */
  label: string;
  /** Where the words around the field already name it: the label is only spoken. */
  bare?: boolean;
  /** Behind an ⓘ beside the label. */
  hint?: { name: string; text: string };
  /** Dots in place of the value, and `CODE_INPUT`. */
  secret?: boolean;
  /** With `secret`: the value may hold several lines (`SecretInput`). */
  lines?: boolean;
  /** Refused: the edge turns red (the reason goes in a line under the form). */
  invalid?: boolean;
  /** Inside the field at its end (a Paste button). */
  end?: ReactNode;
  ref?: Ref<TextInputInstance | null>;
  style?: StyleProp<ViewStyle>;
}

/**
 * A field that stands on its own, in a sheet's form or a card. In a grouped list it is `GroupedTextField`, for a
 * paragraph `TextArea`.
 */
export function TextField({
  label,
  bare = false,
  hint,
  secret = false,
  lines = false,
  invalid = false,
  end,
  ref,
  style,
  ...input
}: TextFieldProps) {
  const { colors } = useTheme();
  const face = useFieldFace(invalid);
  const text = useFieldText("body");
  const typed = {
    ref,
    placeholderTextColor: colors.faint,
    ...input,
    style: [styles.input, lines && styles.lines, text, { color: colors.ink }],
  };
  const field = (
    <View style={[styles.box, face, bare && style]}>
      {secret ? (
        <SecretInput accessibilityLabel={label} {...typed} value={input.value ?? ""} lines={lines} />
      ) : (
        <TextInput accessibilityLabel={label} {...typed} />
      )}
      {end}
    </View>
  );
  if (bare) return field;
  const words = (
    <Text variant="footnote" tone="muted" accessible={false}>
      {label}
    </Text>
  );
  return (
    <View style={[styles.stack, style]}>
      {hint ? (
        <InfoHint {...hint} variant="footnote">
          {words}
        </InfoHint>
      ) : (
        words
      )}
      {field}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 4 },
  box: {
    minHeight: TOUCH,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
    paddingRight: 8,
  },
  // Its own height is the box's, so a tap anywhere in it types. The words start where a row's do (16 in).
  input: { flex: 1, minWidth: 0, alignSelf: "stretch", paddingLeft: 16, paddingRight: 8, paddingVertical: 8 },
  // Nothing stretches it there: one line and its room are the box's height.
  lines: { paddingVertical: 12 },
});
