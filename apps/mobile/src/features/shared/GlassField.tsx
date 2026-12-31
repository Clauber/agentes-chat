import type { ReactNode, RefObject } from "react";
import { StyleSheet, TextInput, type TextInputInstance, type TextInputProps, View } from "react-native";
import { Text, useTheme } from "@/ui";
import { FIELD_COLUMNS, inputText, oneLineIos, placeholderText } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { useFontScale } from "@/ui/text-scale";
import { CHROME_MAX_SCALE, CONTENT_MAX_SCALE } from "@/ui/type-scale";
import { HandsKeysOn, onceDrawn, TAKES_KEYS } from "./KeepsKeys";
import { useKeysGone } from "./useKeysGone";

/** The glass with one line of words in it: the conversation's own field (`Composer`). */
export const FIELD_LEAST = FIELD_COLUMNS.button + FIELD_COLUMNS.inset * 2;

/** What a field says of its own to the system: the caret one writes at, the keys for its words, what Return does. */
type FieldProps =
  | "selection"
  | "onSelectionChange"
  | "onTouchEnd"
  | "keyboardType"
  | "returnKeyType"
  | "submitBehavior"
  | "onSubmitEditing"
  | "autoCorrect"
  | "spellCheck"
  | "maxLength";

/**
 * The place to write in the glass at a page's foot (`Dock`, ADR 0339), over the keyboard, which it takes as it comes:
 * the conversation's own field, as tall as its words, from its foot up. `start` stands before the words and `end` after
 * them, by the line one writes in; `over` stands over them all and `under` between them and the keyboard. It closes with
 * the keyboard.
 */
export function GlassField({
  input,
  value,
  onChangeText,
  hint,
  label = hint,
  onHeight,
  onClose,
  start,
  end,
  over,
  under,
  ...field
}: {
  input: RefObject<TextInputInstance | null>;
  value: string;
  onChangeText: (words: string) => void;
  /** What stands in it while it is empty. */
  hint: string;
  /** What a screen reader calls it, when it isn't that. */
  label?: string;
  /** How tall the glass is with these words. */
  onHeight: (height: number) => void;
  onClose: () => void;
  start?: ReactNode;
  end?: ReactNode;
  over?: ReactNode;
  under?: ReactNode;
} & Pick<TextInputProps, FieldProps>) {
  const { colors } = useTheme();
  const scale = Math.min(useFontScale(), CONTENT_MAX_SCALE);
  useKeysGone(() => input.current?.blur());
  return (
    <View style={styles.box} onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))}>
      {over}
      <View style={styles.line}>
        {start ? <View style={styles.start}>{start}</View> : null}
        <View style={styles.words}>
          {value ? null : (
            <View pointerEvents="none" style={styles.hint}>
              <Text
                variant="body"
                numberOfLines={1}
                maxFontSizeMultiplier={CHROME_MAX_SCALE}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[placeholderText, { color: colors.faint }]}
              >
                {hint}
              </Text>
            </View>
          )}
          <HandsKeysOn input={input}>
            <TextInput
              ref={input}
              autoFocus={TAKES_KEYS}
              multiline
              value={value}
              onChangeText={onChangeText}
              onBlur={() => onceDrawn(onClose)}
              accessibilityLabel={label}
              maxFontSizeMultiplier={CONTENT_MAX_SCALE}
              {...field}
              style={[
                inputText,
                styles.input,
                { color: colors.ink },
                value || os !== "ios" ? null : { maxHeight: oneLineIos(scale) },
              ]}
            />
          </HandsKeysOn>
        </View>
        {end}
      </View>
      {under}
    </View>
  );
}

const styles = StyleSheet.create({
  // As tall as its words: the glass follows them, from its foot up.
  box: { position: "absolute", left: 0, right: 0, bottom: 0, padding: FIELD_COLUMNS.inset },
  line: { flexDirection: "row", alignItems: "flex-end", gap: SPACE[3] },
  start: { alignSelf: "flex-start", height: FIELD_COLUMNS.button, justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  hint: { ...StyleSheet.absoluteFill, justifyContent: "center" },
  input: { flex: 0, width: "100%" },
});
