import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { FADE_OUT, Icon, PAGE_X, POP_IN, PressScale, useOwnFoot, useTheme } from "@/ui";
import { router } from "@/ui/navigation";
import { photoRoom } from "@/ui/page";
import { useBarSide, useBarStart, useContentWidth, usePane } from "@/ui/pane";
import { SPACE, TOUCH } from "@/ui/rhythm";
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
/**
 * What ends the bar, with the air before it: you, and beside you the "+" of a wide window. An iPhone, or an iPad, wants
 * some 16 points between the box of what starts a bar and that of what ends it, or it puts both away in a "…" of its own,
 * which opens nothing: here they are 18 apart.
 */
const YOU = ANDROID ? 52 : 62;
const YOU_AND_NEW = ANDROID ? 96 : 114;
/** What a pane's bar, which is ours and puts nothing away, needs less of that air. */
const IN_PANE = ANDROID ? 0 : 10;
/** The hold that opens the workspaces as a sheet (ADR 0154). */
const HOLD_MS = 350;

const LARGE = systemText("title1", weights.bold);
/** A place's name in its bar: a step under a large title, as a mark beside it is a step under a row's picture. */
export const BAR_NAME = { ...LARGE, ...scaleMetrics(LARGE.fontSize ?? 28, LARGE.lineHeight ?? 34, TITLE.size) };

/**
 * The room of what names the bar: from over the list's pictures, whatever the bar keeps at its sides, or from past the
 * window's own buttons, to what ends it (you, unless said).
 */
export function useBarRoom(end?: number): { marginLeft: number; maxWidth: number } {
  const atFoot = useOwnFoot();
  const side = useBarSide();
  const start = useBarStart();
  const begins = Math.max(PAGE_X, start);
  const room = useContentWidth() - begins - side + (usePane() ? IN_PANE : 0);
  // Where a bar keeps less at its end, your photo's room is more than a finger's.
  const photo = ANDROID ? 0 : photoRoom(side).width - TOUCH;
  return { marginLeft: begins - start, maxWidth: room - (end ?? (atFoot ? YOU : YOU_AND_NEW) + photo) };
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
      <View accessibilityRole="header" accessibilityLabel={said} style={[barTitle.press, barTitle.row, room]}>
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
      style={[barTitle.press, room]}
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
  press: { borderRadius: SPACE[3] },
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
