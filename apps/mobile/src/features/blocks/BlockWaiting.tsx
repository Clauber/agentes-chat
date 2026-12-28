import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Text } from "@/ui";
import { useMessageCardFrame } from "../chat/look";
import { LoadFailed } from "../shared/FirstUse";
import { useColors } from "../shared/hooks";

/** A choices, poll or live block's card until what it shows is in: being built, or why it didn't load. */
export function BlockWaiting({ reads }: { reads: { isError: boolean; error: unknown; refetch: () => unknown }[] }) {
  const card = useMessageCardFrame();
  const { t } = useTranslation();
  const c = useColors();
  const failed = reads.filter((r) => r.isError);
  if (failed[0])
    return (
      <View style={[styles.card, card.style]}>
        <LoadFailed
          error={failed[0].error}
          onRetry={() => {
            for (const r of failed) void r.refetch();
          }}
        />
      </View>
    );
  return (
    <View style={[styles.card, styles.building, card.style]}>
      <ActivityIndicator color={c.faint} />
      <Text variant="footnote" tone="muted">
        {t("mobile.blocks.building")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: "stretch",
    marginTop: 8,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    borderTopLeftRadius: 4,
  },
  building: { flexDirection: "row", alignItems: "center", gap: 8, padding: 16 },
});
