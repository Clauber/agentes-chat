import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SkyField, type SkyLook } from "@/sky/PixelSky";
import { useSkyHour } from "@/sky/Sky";
import { haptics, PressScale, SCREEN_X, Text, type ThemePreference, useTheme } from "@/ui";
import { appColors, type Scheme, withAlpha } from "@/ui/palette";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { weights } from "@/ui/type-scale";

const CHOICES: readonly ThemePreference[] = ["light", "dark", "system"];
/** A picture of the app: as tall as this, its corners, and how far down its sky goes. */
const TALL = 124;
const CORNER = 20;
const SKY = { height: 72, melt: 56, lift: 150 } as const;
/** The words on it, from the top down: where each line is and how far from the right it ends. */
const LINES = [
  { top: 40, right: 46 },
  { top: 56, right: 34 },
  { top: 72, right: 52 },
] as const;

/**
 * The app's three looks, each drawn as it is and picked by its picture: light, dark, and the phone's own, which is one
 * cut by the other. The app changes under the finger.
 */
export function ThemeCards() {
  const { t } = useTranslation();
  const { colors, preference, setPreference } = useTheme();
  const wide = useContentWidth() - 2 * (useReadableSide() + SCREEN_X);
  const width = Math.floor((wide - (CHOICES.length - 1) * SPACE[3]) / CHOICES.length);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t("shell.theme")} style={styles.cards}>
      {CHOICES.map((choice) => {
        const on = choice === preference;
        const label = t(`mobile.theme.${choice}`);
        return (
          <PressScale
            key={choice}
            fill={false}
            haptic={false}
            onPress={() => {
              if (on) return;
              haptics.selection();
              setPreference(choice);
            }}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityState={{ checked: on }}
            style={{ width }}
            contentStyle={styles.card}
          >
            <View
              style={[
                styles.picture,
                { boxShadow: on ? `0px 0px 0px 2.5px ${colors.ink}` : `0px 0px 0px 0.5px ${colors.separator}` },
              ]}
            >
              <View style={styles.clip}>
                {choice === "system" ? (
                  <Cut width={width} over={<Look scheme="dark" width={width} />}>
                    <Look scheme="light" width={width} />
                  </Cut>
                ) : (
                  <Look scheme={choice} width={width} />
                )}
              </View>
            </View>
            {/* One size whether picked or not, so the three stand on one line. */}
            <Text
              variant="footnote"
              tone={on ? "ink" : "muted"}
              numberOfLines={2}
              style={[styles.name, on ? styles.picked : null]}
            >
              {label}
            </Text>
          </PressScale>
        );
      })}
    </View>
  );
}

/** The app in one of its schemes, in small: its sky, a few words and its button. */
function Look({ scheme, width }: { scheme: Scheme; width: number }) {
  const hour = useSkyHour();
  const { bg, ink } = appColors(scheme, os);
  const look = useMemo<SkyLook>(() => ({ hour, surface: bg, dark: scheme === "dark" }), [hour, bg, scheme]);
  return (
    <View style={[styles.look, { width, backgroundColor: bg }]}>
      <SkyField look={look} width={width} height={SKY.height} melt={SKY.melt} lift={SKY.lift} style={styles.sky} />
      {LINES.map((line) => (
        <View
          key={line.top}
          style={[styles.line, line, { backgroundColor: withAlpha(ink, scheme === "dark" ? 0.18 : 0.12) }]}
        />
      ))}
      <View style={[styles.button, { backgroundColor: ink }]} />
    </View>
  );
}

/** One picture cut by another (`over`) from its foot's left to its top's right. */
function Cut({ width, over, children }: { width: number; over: ReactNode; children: ReactNode }) {
  const turn = Math.atan2(TALL, width);
  return (
    <>
      {children}
      <View
        style={[styles.cut, { width: Math.hypot(width, TALL), height: width, transform: [{ rotate: `${-turn}rad` }] }]}
      >
        <View style={[styles.under, { width, transform: [{ rotate: `${turn}rad` }] }]}>{over}</View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  cards: { flexDirection: "row", gap: SPACE[3] },
  card: { gap: SPACE[2] },
  picture: { height: TALL, borderRadius: CORNER, borderCurve: "continuous" },
  clip: { flex: 1, borderRadius: CORNER, borderCurve: "continuous", overflow: "hidden" },
  look: { height: TALL },
  sky: { top: 0 },
  line: { position: "absolute", left: 14, height: 7, borderRadius: 3.5 },
  button: { position: "absolute", left: 12, right: 12, bottom: 13, height: 14, borderRadius: 7 },
  // Its top edge lies along the cut, and what it holds is turned back, so only the edge is ever at an angle.
  cut: { position: "absolute", left: 0, top: TALL, overflow: "hidden", transformOrigin: "0% 0%" },
  under: { position: "absolute", left: 0, top: -TALL, height: TALL, transformOrigin: "0% 100%" },
  name: { textAlign: "center" },
  picked: { fontWeight: weights.semibold },
});
