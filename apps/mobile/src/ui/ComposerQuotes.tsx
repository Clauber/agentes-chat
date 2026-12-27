import {
  type DraftQuote,
  type DraftQuoteSlice,
  joinDraftQuotes,
  removeDraftQuote,
  splitDraftQuotes,
} from "@agenteschat/client/lib/quotes";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button } from "./Button";
import { GroupedList, GroupedTextField } from "./Grouped";
import { Pressable } from "./Pressable";
import { controlRadius } from "./radius";
import { SPACE, TOUCH } from "./rhythm";
import { Sheet } from "./Sheet";
import { SheetBar } from "./SheetBar";
import { Text } from "./Text";
import { useTheme } from "./theme";

const START_BREAK = /^\r?\n/;

export interface ComposerQuoteProjection {
  slices: readonly DraftQuoteSlice[];
  prefix: string;
  field: string;
}

export function projectComposerQuotes(draft: string, remembered: readonly DraftQuote[]): ComposerQuoteProjection {
  const slices = splitDraftQuotes(draft, remembered);
  if (!slices.some((slice) => slice.kind === "quote")) return { slices, prefix: "", field: draft };
  const last = slices.at(-1);
  const field = last?.kind === "comment" ? last.text.replace(START_BREAK, "") : "";
  return { slices, prefix: draft.slice(0, draft.length - field.length), field };
}

function removeComposerQuote(slices: readonly DraftQuoteSlice[], index: number): DraftQuoteSlice[] {
  const next = removeDraftQuote(slices, index);
  const after = slices[index + 1];
  // Undo insertQuote's separators without trimming a comment or joining two quote lines.
  if (after) {
    const followed = slices[index + 2]?.kind === "quote";
    const separator = followed ? /^(?:\r?\n){2}$/ : /^\r?\n$/;
    if (after.kind !== "comment") return next;
    if (!separator.test(after.text)) {
      if (index === 0) next[0] = { kind: "comment", text: after.text.replace(START_BREAK, "") };
      return next;
    }
    next.splice(index, 1);
    if (followed) return next;
  }

  const before = slices[index - 1];
  if (before?.kind === "comment") {
    const text = before.text.replace(/(^|[^\r\n])(\r?\n)\r?\n$/, (_, preceding: string, firstBreak: string) =>
      preceding === "" && slices[index - 2]?.kind === "quote" ? firstBreak : preceding,
    );
    next[index - 1] = { kind: "comment", text };
  }
  return next;
}

function commentAt(slices: readonly DraftQuoteSlice[], selected: number) {
  const leading = slices[selected]?.kind === "comment";
  const index = leading ? selected : selected + 1;
  const slice = slices[index];
  const exists = slice?.kind === "comment";
  const raw = exists ? slice.text : "";
  const start = leading ? "" : (raw.match(START_BREAK)?.[0] ?? "");
  const tail = raw.slice(start.length);
  const followed = slices[index + (exists ? 1 : 0)]?.kind === "quote";
  const end = followed ? (tail.match(/\r?\n$/)?.[0] ?? "") : "";
  return {
    index,
    exists,
    text: tail.slice(0, tail.length - end.length),
    before: leading ? "" : start || "\n",
    after: followed ? end || start || "\n" : "",
  };
}

type SourceLookup = (messageId: string) => (() => void) | undefined;

interface ComposerQuotesProps {
  projection: ComposerQuoteProjection;
  onChange: (nextDraft: string) => void;
  lookupSource?: SourceLookup;
}

export function ComposerQuotes({ projection, onChange, lookupSource }: ComposerQuotesProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [selection, setEdit] = useState<{ index: number; draft: string; text: string } | null>(null);
  const [sheetMounted, setSheetMounted] = useState(false);
  const { slices, prefix, field } = projection;
  const draft = prefix + field;
  if (selection && selection.draft !== draft) setEdit(null);
  const active = selection ? slices[selection.index] : undefined;
  const quote = active?.kind === "quote" ? active.quote : undefined;
  const source = quote?.source.kind === "message" ? quote.source.messageId : undefined;
  const comment = selection ? commentAt(slices, selection.index) : undefined;
  const quoteTitle = t("mobile.composer.quoteTitle");
  const draftTitle = t("mobile.composer.draftText");
  const close = () => setEdit(null);
  const change = (next: readonly DraftQuoteSlice[]) => {
    close();
    onChange(joinDraftQuotes(next));
  };
  let number = 0;
  const occurrences = new Map<string, number>();

  return (
    <>
      {prefix ? (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          style={styles.strip}
          contentContainerStyle={styles.row}
        >
          {slices.map((slice, index) => {
            const passage = slice.kind === "quote" ? slice.quote.text : index === 0 ? slice.text : "";
            if (!passage.trim()) return null;
            const preview = passage.trim().replace(/\s+/g, " ");
            const title = slice.kind === "quote" ? `${quoteTitle} ${++number}` : draftTitle;
            const spoken = preview.length > 100 ? `${preview.slice(0, 100)}…` : preview;
            const note =
              slice.kind === "quote" && index + 2 < slices.length
                ? commentAt(slices, index).text.trim().replace(/\s+/g, " ")
                : "";
            const identity = slice.kind === "quote" ? slice.text : "";
            const occurrence = (occurrences.get(identity) ?? 0) + 1;
            occurrences.set(identity, occurrence);
            return (
              <Pressable
                key={`${occurrence}:${identity}`}
                tapOnly
                accessibilityRole="button"
                accessibilityLabel={[title, spoken, note.slice(0, 100)].filter(Boolean).join(", ")}
                onPress={() => {
                  setSheetMounted(true);
                  setEdit({ index, draft, text: commentAt(slices, index).text });
                }}
                style={[styles.chip, { backgroundColor: colors.tonal }]}
              >
                <Text variant="callout" numberOfLines={1}>
                  {slice.kind === "quote" ? `“${preview}”` : preview}
                </Text>
                {note ? (
                  <Text variant="caption" numberOfLines={1}>
                    {note}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {sheetMounted ? (
        <Sheet
          open={!!selection}
          onClose={close}
          detents={[1]}
          header={<SheetBar title={quote ? quoteTitle : draftTitle} onClose={close} />}
        >
          {selection && comment ? (
            <View style={styles.details}>
              {quote ? <Text selectable>{quote.text}</Text> : null}
              <GroupedList>
                <GroupedTextField
                  multiline
                  label={quote ? t("mobile.composer.quoteComment") : draftTitle}
                  value={selection.text}
                  onChangeText={(text) => setEdit({ ...selection, text })}
                  style={styles.comment}
                />
              </GroupedList>
              <Button
                variant="primary"
                label={t("common.save")}
                disabled={selection.text === comment.text}
                onPress={() => {
                  const next = [...slices];
                  next.splice(comment.index, comment.exists ? 1 : 0, {
                    kind: "comment",
                    text: comment.before + selection.text + comment.after,
                  });
                  change(next);
                }}
                wide
                wrap
              />
              {source && lookupSource?.(source) ? (
                <Button
                  variant="secondary"
                  label={t("mobile.composer.quoteSource")}
                  onPress={() => {
                    const jump = lookupSource(source);
                    if (!jump) return;
                    close();
                    jump();
                  }}
                  wide
                  wrap
                />
              ) : null}
              {quote ? (
                <Button
                  variant="ghost"
                  danger
                  label={t("mobile.composer.removeQuote")}
                  onPress={() => change(removeComposerQuote(slices, selection.index))}
                  wide
                  wrap
                />
              ) : null}
            </View>
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  strip: { flexGrow: 0, width: "100%" },
  row: { gap: SPACE[2] },
  chip: {
    minHeight: TOUCH,
    maxWidth: 240,
    borderRadius: controlRadius(TOUCH),
    paddingHorizontal: SPACE[3],
    justifyContent: "center",
  },
  details: { gap: SPACE[3] },
  comment: { maxHeight: 200 },
});
