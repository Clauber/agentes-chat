import { LinearGradient } from "expo-linear-gradient";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CHROME_MAX_SCALE,
  IconButton,
  PersonAvatar,
  PressScale,
  SOFT_BUTTON,
  Text,
  TextCap,
  textLineOf,
  useFontScale,
  useTheme,
  WithPresence,
} from "@/ui";
import { router } from "@/ui/navigation";
import { withAlpha } from "@/ui/palette";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { useMyFace } from "../shared/tabHeader";
import { useMyPerson } from "../status/hooks";
import { personLine } from "../status/logic";
import { useHelp } from "./help";
import { Lagged, type Way } from "./rows";

const ANDROID = Platform.OS === "android";
/** Your face, under the workspaces' marks. */
const FACE = 40;
/** The list ends in the page's color over this much, above your face and your words: none of it is read behind them. */
const FADE = SPACE[6];

/** How far the foot stands off the phone's own: over the home indicator, or over Android's bar. */
const under = (bottom: number) => (ANDROID ? bottom + SPACE[2] : Math.max(SPACE[4], bottom - SPACE[1]));
/** What the foot takes of the panel, for the list to end over it: your two lines, once they are taller than your face. */
export function useMenuFootHeight(): number {
  const { bottom } = useSafeAreaInsets();
  const scale = Math.min(useFontScale(), CHROME_MAX_SCALE);
  const lines = textLineOf("title", scale).height + textLineOf("footnote", scale).height;
  return FADE + Math.max(TOUCH, lines) + under(bottom);
}

/** You, at the menu's foot, over the list: your face with how you appear, Help and Settings. */
export function MenuFoot({ x, width, lag, close }: Way & { lag: number; close: () => void }) {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const height = useMenuFootHeight();
  const face = useMyFace();
  const me = useMyPerson();
  const help = useHelp();
  const presence = me?.presence ?? "online";
  const status = me?.status
    ? personLine(t, i18n.language || "en", me.status)
    : t(presence === "online" ? "presence.available" : `presence.${presence}`);
  const go = (href: "/me" | "/settings") => {
    close();
    router.push(href);
  };
  return (
    <LinearGradient
      pointerEvents="box-none"
      colors={[withAlpha(colors.bg, 0), colors.bg]}
      locations={[0, FADE / height]}
      style={[styles.foot, { paddingBottom: under(insets.bottom) }]}
    >
      <Lagged x={x} width={width} lag={lag} style={styles.line}>
        <PressScale
          fill={false}
          onPress={() => go("/me")}
          accessibilityRole="button"
          accessibilityLabel={`${face.name}, ${status}`}
          accessibilityHint={t("mobile.me.title")}
          style={styles.me}
          contentStyle={styles.meInside}
        >
          <WithPresence size={FACE} presence={me?.presence} ring={colors.bg}>
            <PersonAvatar name={face.name || "?"} size={FACE} photo={face.photo} />
          </WithPresence>
          <View style={styles.words}>
            <TextCap max={CHROME_MAX_SCALE}>
              <Text variant="title" numberOfLines={1}>
                {face.name}
              </Text>
              <Text variant="footnote" tone="muted" numberOfLines={1}>
                {status}
              </Text>
            </TextCap>
          </View>
        </PressScale>
        <View style={styles.ends}>
          <IconButton soft icon="help" label={t("mobile.me.help")} onPress={help} />
          <IconButton soft icon="cog" label={t("settings.title")} onPress={() => go("/settings")} />
        </View>
      </Lagged>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  foot: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: FADE },
  line: { flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingRight: SPACE[6], paddingLeft: SPACE[3] },
  // The face stands under the list's marks (20 from the edge), its light 8 around it.
  me: { flex: 1, borderRadius: SPACE[4] },
  meInside: { flexDirection: "row", alignItems: "center", gap: SPACE[3], paddingHorizontal: SPACE[2] },
  words: { flex: 1 },
  // Each one's target reaches past its circle: the two of them meet halfway.
  ends: { flexDirection: "row", alignItems: "center", gap: TOUCH - SOFT_BUTTON },
});
