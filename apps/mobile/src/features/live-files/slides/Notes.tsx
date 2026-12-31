import { LOCAL } from "@agenteschat/live";
import type { DocBlock } from "@agenteschat/live/document";
import { setNotes } from "@agenteschat/live/slides";
import { type RefObject, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, type TextInputInstance, View } from "react-native";
import type * as Y from "yjs";
import { Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { CONTENT_MAX_SCALE } from "@/ui/type-scale";
import { onceDrawn } from "../../shared/KeepsKeys";
import { TextArea } from "../../shared/TextArea";
import { useDocTextSize, wordsStyle } from "../document/DocWords";
import { useSharedWords } from "../shared/useSharedWords";
import { notesOf } from "./edits";
import { useSlideAttempt } from "./useSlideAttempt";

/** A slide's notes read as a document's words do. */
const PARAGRAPH: DocBlock = { type: "paragraph", runs: [] };

/**
 * What to say with a slide (ADR 0196 §9), under it: written where it stands by who may change the file, as anyone else
 * writes it, and read by the others, who see nothing where there is none.
 */
export function Notes({
  doc,
  slideId,
  edits,
  onWriting,
}: {
  doc: Y.Doc;
  slideId: string;
  edits: boolean;
  onWriting: (writing: boolean) => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const input = useRef<TextInputInstance | null>(null);
  const attempt = useSlideAttempt();
  const words = useSharedWords({
    doc,
    input,
    read: () => notesOf(doc, slideId),
    write: (next) => attempt(() => setNotes(doc, slideId, next, LOCAL)),
  });
  const look = wordsStyle(PARAGRAPH, c, useDocTextSize());
  if (!edits && !words.value.trim()) return null;
  return (
    <View>
      <Text variant="section" accessibilityRole="header" style={styles.title}>
        {t("live.slides.notes.short")}
      </Text>
      {edits ? (
        <TextArea
          ref={input as RefObject<TextInputInstance | null>}
          {...words}
          plain
          scrollEnabled={false}
          minHeight={look.line * LINES}
          placeholder={t("mobile.live.slides.notesPlaceholder")}
          accessibilityLabel={t("live.slides.notes.title")}
          maxFontSizeMultiplier={CONTENT_MAX_SCALE}
          onFocus={() => onWriting(true)}
          onBlur={() => onceDrawn(() => onWriting(false))}
          // Where these words stand once they are read, as in a document.
          style={[look.style, os === "android" ? { paddingTop: words.value ? 0 : look.drop } : { top: -look.rise }]}
        />
      ) : (
        <Text selectable maxFontSizeMultiplier={CONTENT_MAX_SCALE} style={look.style}>
          {words.value}
        </Text>
      )}
    </View>
  );
}

/** An empty field is this many lines tall for a finger. */
const LINES = 3;

const styles = StyleSheet.create({
  title: { marginBottom: SPACE[2] },
});
