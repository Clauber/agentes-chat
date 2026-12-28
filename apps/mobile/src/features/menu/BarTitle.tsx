import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { FADE_OUT, Icon, PAGE_X, POP_IN, PressScale, useOwnFoot, useTheme } from "@/ui";
import { router } from "@/ui/navigation";
import { useContentWidth } from "@/ui/pane";
import { SCREEN_X, SPACE, TOUCH } from "@/ui/rhythm";
import { systemText } from "@/ui/Text";
import { scaleMetrics, weights } from "@/ui/type-scale";
import { useAfterLaunch } from "../launch/after-launch";
import { useWorkspacesAcross } from "../me/WorkspacesPages";
import { useMenu } from "./control";
import { TITLE, titleScale } from "./logic";

const ANDROID = Platform.OS === "android";
/** The menu's glyph: its box, and the air its drawing leaves at the box's side. */
export const GLYPH = 24;
const GLYPH_AIR = 4;
/** What waits past the menu's glyph, or past the title's arrow: a dot as the lists' own. */
const DOT = 8;
/** What the bar's end takes of its width, with the air before it: you, and beside you the "+" of a wide window. */
const YOU = 68;
const YOU_AND_NEW = ANDROID ? 112 : 120;
/** The hold that opens the workspaces as a sheet (ADR 0154). */
const HOLD_MS = 350;

const LARGE = systemText("title1", weights.bold);
/** A place's name in its bar: a step under a large title, as a mark beside it is a step under a row's picture. */
export const BAR_NAME = { ...LARGE, ...scaleMetrics(LARGE.fontSize ?? 28, LARGE.lineHeight ?? 34, TITLE.size) };

/** How wide what names the bar may be: all of it but what its end takes (you, unless said). */
export function useBarRoom(end?: number): number {
  const atFoot = useOwnFoot();
  return useContentWidth() - PAGE_X - (end ?? (atFoot ? YOU : YOU_AND_NEW));
}

const openWorkspaces = () => router.push("/workspaces-sheet");

/** Whether something is unread in a workspace the menu leads to; asked once the launch is over. */
export const useUnreadElsewhere = () => useWorkspacesAcross(useAfterLaunch()).elsewhere > 0;

/** The dot that says so, its middle on the upper right corner of the glyph's box, clear of the drawing. */
export function UnreadDot() {
  const { colors } = useTheme();
  return <Animated.View entering={POP_IN} exiting={FADE_OUT} style={[barTitle.dot, { backgroundColor: colors.ink }]} />;
}

/**
 * What names a place in its own bar, at its start (`LargeTitleScreen`'s `barTitle`): the glyph of the menu under the
 * app (ADR 0035, addendum of 2026-12-22), which the title opens, then the place's name. The menu is at the screen's
 * left, so its glyph stands there. Held, it opens the workspaces as a sheet. As the list goes under the bar the name
 * folds to about the size of a bar's own title; the glyph keeps its size and its place on every one of them. A dot over
 * the glyph says that something is unread in a workspace it leads to.
 *
 * Where there is no menu (a wide window) the title does what `without` says, or is only read.
 */
export function BarTitle({
  y,
  said,
  without,
  children,
}: {
  y: SharedValue<number>;
  /** What a screen reader calls it. */
  said: string;
  /** What it opens where there is no menu, and how a screen reader says that. */
  without?: { said: string; open: () => void };
  /** The place's name, and what goes with it: they fold together. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const menu = useMenu();
  const elsewhere = useUnreadElsewhere();
  const room = useBarRoom();
  const folds = useAnimatedStyle(() => ({ transform: [{ scale: titleScale(y.get()) }] }));
  const name = <Animated.View style={[barTitle.place, folds]}>{children}</Animated.View>;
  const opens = menu ? { said: t("mobile.menu.title"), open: menu.open } : without;
  if (!opens)
    return (
      <View
        accessibilityRole="header"
        accessibilityLabel={said}
        style={[barTitle.press, barTitle.row, { maxWidth: room }]}
      >
        {name}
      </View>
    );
  return (
    <PressScale
      fill={false}
      onPress={opens.open}
      onLongPress={openWorkspaces}
      delayLongPress={HOLD_MS}
      accessibilityRole="button"
      accessibilityLabel={[said, opens.said, ...(elsewhere ? [t("mobile.menu.unreadElsewhere")] : [])].join(", ")}
      accessibilityHint={t("mobile.me.workspacesHoldHint")}
      style={[barTitle.press, { maxWidth: room }]}
    >
      <View style={barTitle.row}>
        {menu ? (
          <View style={barTitle.glyph}>
            <Icon name="menu" size={GLYPH} color={colors.ink} />
            {elsewhere ? <UnreadDot /> : null}
          </View>
        ) : null}
        {name}
      </View>
    </PressScale>
  );
}

/** Where the glyph and the name stand in the bar, the same whoever leads it. */
export const barTitle = StyleSheet.create({
  // The bar holds a view 16 in: 4 more, and what leads it stands over the list's pictures.
  press: { marginLeft: PAGE_X - SCREEN_X, borderRadius: SPACE[3] },
  row: { minHeight: TOUCH, flexDirection: "row", alignItems: "center", gap: SPACE[3] },
  // Its lines, not its box, stand over the list's pictures.
  glyph: { marginLeft: -GLYPH_AIR },
  place: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    // The dot's half past an arrow: Android's press cuts what stands out of it.
    paddingRight: DOT / 2,
    transformOrigin: "left center",
  },
  dot: { position: "absolute", top: 0, right: -DOT / 2, width: DOT, height: DOT, borderRadius: DOT / 2 },
});
