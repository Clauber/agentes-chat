import {
  type DraftQuoteSlice,
  draftComment,
  joinDraftQuotes,
  removeDraftQuote,
  withDraftComment,
} from "@agenteschat/client/lib/quotes";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, type ScrollViewInstance, StyleSheet, useWindowDimensions } from "react-native";
import { Button } from "@/ui/Button";
import { COMPOSER_FILE_RADIUS } from "@/ui/Composer";
import { GroupedList, GroupedRow } from "@/ui/Grouped";
import { corners, RADIUS } from "@/ui/radius";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { Sheet } from "@/ui/Sheet";
import { SheetFoot, SheetTitle } from "@/ui/SheetHead";
import { TextArea } from "../shared/TextArea";
import { PassageCard, type QuotedMessage } from "./OriginalCard";

/**
 * What the message being written quotes, over its words in the field: each passage as the card it is once sent, with
 * what is said under it (the last one's is in the field). A tap opens the whole passage.
 */
export function ComposerQuotes({
  slices,
  onChange,
  onSource,
}: {
  slices: readonly DraftQuoteSlice[];
  onChange: (nextDraft: string) => void;
  onSource?: ((from: QuotedMessage) => void) | undefined;
}) {
  const { t } = useTranslation();
  const { fontScale } = useWindowDimensions();
  const [selection, setEdit] = useState<{ index: number; draft: string; text: string } | null>(null);
  const draft = joinDraftQuotes(slices);
  if (selection && selection.draft !== draft) setEdit(null);
  const active = selection ? slices[selection.index] : undefined;
  const quote = active?.kind === "quote" ? active.quote : undefined;
  const source = quote?.source?.kind === "message" && !quote.source.deleted ? quote.source : undefined;
  const quoteTitle = t("channel.draftQuote.title");
  const draftTitle = t("channel.draftQuote.opening");
  const change = (next: readonly DraftQuoteSlice[]) => {
    setEdit(null);
    onChange(joinDraftQuotes(next));
  };
  const changed = !!selection && selection.text !== draftComment(slices, selection.index);
  // However the sheet is left, what was written in it stays: a flick down closes it before anything could be asked.
  const close = () => {
    if (changed) change(withDraftComment(slices, selection.index, selection.text));
    else setEdit(null);
  };
  const shown = slices.flatMap((slice, index) =>
    slice.kind === "quote" || (index === 0 && slice.text.trim()) ? [{ slice, index }] : [],
  );
  const alone = shown.length === 1;
  const about = quote ? t("channel.draftQuote.comment") : draftTitle;
  const page = selection ? (
    <>
      <SheetTitle title={quote ? quoteTitle : draftTitle} />
      {quote ? <PassageCard source={quote.source} text={quote.text} style={styles.whole} /> : null}
      <TextArea
        accessibilityLabel={about}
        placeholder={about}
        value={selection.text}
        onChangeText={(text) => setEdit({ ...selection, text })}
        maxHeight={200 * fontScale}
      />
      {quote ? (
        <GroupedList>
          {source && onSource ? (
            <GroupedRow
              icon="message"
              label={t("channel.draftQuote.source")}
              onPress={() => {
                close();
                onSource({ messageId: source.messageId, threadId: source.threadId ?? null });
              }}
            />
          ) : null}
          <GroupedRow
            icon="trash"
            danger
            label={t("channel.draftQuote.remove")}
            onPress={() => change(removeDraftQuote(slices, selection.index))}
          />
        </GroupedList>
      ) : null}
      <SheetFoot>
        <Button variant="primary" label={t("common.save")} disabled={!changed} onPress={close} wide wrap />
      </SheetFoot>
    </>
  ) : null;
  // What it says stays on it while it leaves.
  const leaves = useRef<ReactNode>(null);
  if (page) leaves.current = page;
  const strip = useRef<ScrollViewInstance>(null);
  const held = useRef(shown.length);
  let number = 0;
  const occurrences = new Map<string, number>();
  const cards = shown.map(({ slice, index }) => {
    const occurrence = (occurrences.get(slice.text) ?? 0) + 1;
    occurrences.set(slice.text, occurrence);
    const of = slice.kind === "quote" ? slice.quote : undefined;
    return (
      <PassageCard
        key={of ? `${occurrence}:${slice.text}` : "opening"}
        source={of?.source ?? null}
        text={of?.text ?? slice.text.trim()}
        lines={2}
        note={of && index + 2 < slices.length ? draftComment(slices, index).trim().replace(/\s+/g, " ") : ""}
        label={of ? `${quoteTitle} ${++number}` : draftTitle}
        onPress={() => setEdit({ index, draft, text: draftComment(slices, index) })}
        style={[styles.card, alone ? styles.alone : styles.oneOfMany]}
      />
    );
  });

  return (
    <>
      {alone ? (
        cards
      ) : (
        <ScrollView
          ref={strip}
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          onContentSizeChange={() => {
            if (shown.length > held.current) strip.current?.scrollToEnd({ animated: false });
            held.current = shown.length;
          }}
          style={styles.strip}
          contentContainerStyle={styles.row}
        >
          {cards}
        </ScrollView>
      )}
      <Sheet
        open={page !== null}
        onClose={close}
        onGone={() => {
          leaves.current = null;
        }}
      >
        {page ?? leaves.current}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  strip: { flexGrow: 0 },
  row: { gap: SPACE[2] },
  card: { borderRadius: COMPOSER_FILE_RADIUS },
  // One line stands in the middle of its target. Beside others, their first lines stand on one line.
  alone: { justifyContent: "center" },
  oneOfMany: { width: 272 },
  whole: {
    ...corners(RADIUS.section, RADIUS.section, RADIUS.section, RADIUS.sm),
    minHeight: TOUCH,
    justifyContent: "center",
    paddingVertical: SPACE[3],
  },
});
