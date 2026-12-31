import { formatInt } from "@agenteschat/client/lib/format";
import { LIMIT_NEAR, overLimitText, tooLongText, tooLongToSend } from "@agenteschat/client/lib/message-length";
import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput, type TextInputInstance, type TextInputProps } from "react-native";
import { Text, useSystemText } from "@/ui";
import { useFieldFace } from "@/ui/useFieldFace";
import { useColors } from "./hooks";

/**
 * How much a field holds, in place of `maxLength`, which drops pasted or dictated text past it without a word: here
 * nothing is ever cut, and the screen holds its submit while `overLimit` says so. `fix`: for words that go to the
 * agent as the person's message, the message's size and limit, then this way out; without it the field's own line.
 */
export interface TextLimit {
  max: number;
  fix?: string;
}

/** Counted as the server counts it (trimmed). */
export const overLimit = (value: string | undefined, limit: TextLimit | undefined) =>
  limit !== undefined && tooLongToSend(value ?? "", limit.max);

/**
 * A multi-line field (sheets: reason to refuse, a new
 * agent, a task, a mission's goal). The design system has the composer and
 * the search field but no plain text area, so it is composed here. `ref`: the
 * field, for a screen that focuses it (an idea added to a text). It grows with
 * its text up to `maxHeight`, then scrolls inside (with `scrollEnabled` false
 * it grows whole, the screen scrolling it). With `limit` (never with
 * `maxLength`, kept for one-line names), a counter under it from 90% of the
 * limit, and past it the field's error line.
 */
export function TextArea({
  style,
  minHeight = 84,
  maxHeight,
  limit,
  invalid = false,
  plain = false,
  ref,
  ...props
}: Omit<TextInputProps, "ref"> & {
  minHeight?: number;
  maxHeight?: number;
  limit?: TextLimit;
  /** What it holds was refused, and the screen says why under it. */
  invalid?: boolean;
  /** A sheet that is this text alone: no box around it, its words on the sheet's own edge. */
  plain?: boolean;
  ref?: Ref<TextInputInstance | null>;
}) {
  const c = useColors();
  const { t, i18n } = useTranslation();
  // What people write grows with their text size, as the text around it.
  const words = useSystemText("body");
  const length = (props.value ?? "").trim().length;
  const over = overLimit(props.value, limit);
  const face = useFieldFace(over || invalid);
  const near = limit !== undefined && length >= limit.max * LIMIT_NEAR;
  const line = plain ? null : styles.line;
  const overLine =
    limit && over
      ? limit.fix
        ? `${tooLongText(t, i18n.language, length, limit.max)} ${limit.fix}`
        : overLimitText(t, i18n.language, length, limit.max)
      : null;
  return (
    <>
      <TextInput
        ref={ref}
        multiline
        textAlignVertical="top"
        placeholderTextColor={c.faint}
        {...props}
        style={[
          plain ? styles.plain : [styles.field, face],
          words,
          {
            minHeight,
            maxHeight: props.scrollEnabled === false ? undefined : (maxHeight ?? Math.max(minHeight, 280)),
            color: c.ink,
          },
          style,
        ]}
      />
      {overLine ? (
        <Text variant="footnote" tone="danger" accessibilityLiveRegion="polite" style={line}>
          {overLine}
        </Text>
      ) : near && limit ? (
        <Text variant="footnote" style={[line, styles.count]}>
          {formatInt(i18n.language, length)} / {formatInt(i18n.language, limit.max)}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  field: {
    borderWidth: StyleSheet.hairlineWidth,
    // The words where a row's and a one-line field's start (16 in), under the label over the field.
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
  },
  // Android's field has room of its own around its words.
  plain: { padding: 0 },
  // Under the field's words, as far in as they are.
  line: { paddingHorizontal: 16 },
  count: { alignSelf: "flex-end", fontVariant: ["tabular-nums"] },
});
