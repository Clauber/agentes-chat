import type { Approval } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { PAGE_X, Pressable, Text, useFontScale } from "@/ui";
import { useContentWidth } from "@/ui/area";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { variantMetrics } from "@/ui/type-scale";
import { linesOf } from "../shared/waiting-fit";
import { writtenWords } from "./logic";

/** How many lines of what a request writes its card shows. */
const LINES = 3;
/** How many of an email's subject. */
const SUBJECT_LINES = 2;
/** What a card and its page keep at their sides. */
const CARD_SIDES = 4 * PAGE_X;

/**
 * The first lines of what a request will send or write, on the card that decides it: an email's subject and how it
 * starts, a post, a comment, a file's text. A longer text, or one of several, ends in "Read all", which opens its tray
 * (`onRead`), or only says so where the whole card is what opens it. `brief`: a request in a list, whose own row opens
 * it, so a longer text just ends in "…". Nothing for one that writes no text or has to be read first (`writtenWords`).
 */
export function RequestLines({
  approval,
  onRead,
  brief = false,
}: {
  approval: Approval;
  onRead?: () => void;
  brief?: boolean;
}) {
  const { t } = useTranslation();
  const scale = useFontScale();
  const width = useContentWidth();
  const words = writtenWords(approval);
  if (!words) return null;
  const { subject, kind, files, text, more: several } = words;
  const lines = brief ? 2 : LINES;
  // Told from its letters, in the room a card has on this phone, so nothing on the card moves once it is drawn.
  const past = (said: string, most: number) =>
    linesOf(said, width - CARD_SIDES, variantMetrics(os, "subhead").fontSize * scale) > most;
  const longSubject = past(subject ?? "", SUBJECT_LINES);
  const long = longSubject || past(text, lines);
  const more = (
    <Text variant="subhead" style={styles.strong}>
      {t("agentPage.overview.readAll")}
    </Text>
  );
  return (
    <View style={styles.words}>
      {subject !== undefined ? (
        <Text variant="subhead" numberOfLines={longSubject ? SUBJECT_LINES : undefined} style={styles.strong}>
          {subject || t("approval.email.noSubject")}
        </Text>
      ) : kind && !brief ? (
        <Text variant="footnote" tone="muted">
          {t(`approval.change.${kind}`)}
        </Text>
      ) : null}
      {files ? <Text variant="subhead">{files}</Text> : null}
      {text ? (
        <Text variant="subhead" numberOfLines={long ? lines : undefined}>
          {text}
        </Text>
      ) : null}
      {!several && (!long || brief) ? null : onRead ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={SPACE[3]}
          onPress={onRead}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          {more}
        </Pressable>
      ) : (
        more
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  words: { gap: SPACE[1] },
  strong: { fontWeight: "600" },
  more: { alignSelf: "flex-start" },
  pressed: { opacity: 0.6 },
});
