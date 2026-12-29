import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useFontScale, usePulse, useTheme } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { SPACE } from "@/ui/rhythm";
import { textLineOf } from "@/ui/Text";

/** How much of the width each line takes: a paragraph's, the last one short. */
const LINES = [0.94, 0.86, 0.9, 0.58] as const;

/**
 * A page of words on its way: a paragraph's lines where its own will stand. `line`: how tall a line of theirs is.
 * `drawn`: how tall its letters are.
 */
export function TextBones({ line, drawn = line * 0.77 }: { line: number; drawn?: number }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const pulse = usePulse();
  return (
    <Animated.View
      accessible
      accessibilityLabel={t("mobile.common.loading")}
      accessibilityState={{ busy: true }}
      style={pulse}
    >
      {LINES.map((share) => (
        <View key={share} style={[styles.line, { height: line }]}>
          <View
            style={{ width: `${share * 100}%`, height: drawn * 0.7, borderRadius: drawn, backgroundColor: c.plate }}
          />
        </View>
      ))}
    </Animated.View>
  );
}

/** The same where a page's text will stand, under its title. */
export function PageBones() {
  const { height } = textLineOf("body", useFontScale());
  return (
    <View style={styles.page}>
      <TextBones line={height} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { justifyContent: "center" },
  page: { paddingHorizontal: PAGE_X, paddingTop: SPACE[2] },
});
