import { useAiSharing } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { liquidHere, RowAction, Text, useTheme } from "@/ui";
import { ComposerBackdrop } from "@/ui/Composer";
import { composerGlass } from "@/ui/field-surface";
import { SPACE } from "@/ui/rhythm";

/** Over the field after "Agora não": the words are still there, not sent, and the question is one tap away. */
export function HeldLine({ onReview }: { onReview: () => void }) {
  const { t } = useTranslation();
  const glass = composerGlass(liquidHere, useTheme());
  // Allowed meanwhile (in Conta, on another phone): nothing is missing any more.
  if (!useAiSharing().asks) return null;
  return (
    <View style={[styles.line, glass && styles.onGlass]} accessibilityLiveRegion="polite">
      {glass ? <ComposerBackdrop radius={16} /> : null}
      <Text variant="footnote" tone="muted" style={styles.words}>
        {t("mobile.aiSharing.held")}
      </Text>
      <RowAction label={t("mobile.aiSharing.review")} onPress={onReview} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE[2], paddingBottom: SPACE[1] },
  // On the glass field it stands on a plate of its own, as the field's other lines do (TalkAsks.tsx).
  onGlass: { paddingHorizontal: SPACE[3], paddingVertical: SPACE[1], marginBottom: SPACE[1] },
  words: { flexShrink: 1 },
});
