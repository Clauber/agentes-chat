import { formatInt } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, DOCK, type DockShape, IconButton, type IconName, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { FitText } from "@/ui/WordCutText";
import { BackClears } from "./BackClears";

/** What may be done with all that is picked. */
export interface PicksAct {
  /** Its mark, for one that isn't the main one: `label` is then what a screen reader says. */
  icon: IconName;
  label: string;
  onPress: () => void;
}

interface Picks {
  count: number;
  /** How many, in the words of what is picked ("2 selected"), and what to do while nothing is. */
  said: string;
  hint: string;
  /** The main thing to do with them, in words. */
  act: { label: string; onPress: () => void };
  /** The others, by their mark. */
  others?: PicksAct[];
  /** What was asked for them is under way. */
  busy?: boolean;
  onClose: () => void;
}

/**
 * A page's glass while several of its rows are being picked (ADR 0339), in the place of what it holds at rest: the way
 * out, how many are picked, and what to do with them all. So what is picked and what becomes of it are together under
 * the thumb, and the page has no second bar. Android's back leaves the picking before it leaves the page.
 */
export function picksShape(picks: Picks): DockShape {
  return { key: "picks", height: DOCK.height, content: <Picked {...picks} /> };
}

function Picked({ count, said, hint, act, others = [], busy = false, onClose }: Picks) {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const none = count === 0;
  return (
    <View style={styles.bar}>
      <BackClears filtered={!busy} onWhole={onClose} />
      <IconButton soft icon="x" label={t("mobile.picks.stop")} disabled={busy} onPress={onClose} />
      <View accessible accessibilityLabel={none ? hint : said} accessibilityLiveRegion="polite" style={styles.said}>
        <FitText
          variant="cardTitle"
          whole={none ? hint : said}
          short={none ? hint : formatInt(i18n.language, count)}
          maxFontSizeMultiplier={CHROME_MAX_SCALE}
          style={{ color: none ? colors.muted : colors.ink }}
        />
      </View>
      {others.map(({ icon, label, onPress }) => (
        <IconButton key={icon} soft icon={icon} label={label} disabled={none || busy} onPress={onPress} />
      ))}
      <Button
        variant="primary"
        size="sm"
        centered
        label={act.label}
        loading={busy}
        disabled={none}
        onPress={act.onPress}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingHorizontal: SPACE[2] },
  said: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", paddingStart: SPACE[1] },
});
