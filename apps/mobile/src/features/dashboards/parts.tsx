import { type Dashboard, type WidgetFormat, type WidgetSchedule, widgetSizeHint } from "@agenteschat/client";
import { isWidgetSize, sizeText, WIDGET_SCHEDULES, WIDGET_SIZES, type WidgetSize } from "@agenteschat/ui/widgets/spec";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, withSpring } from "react-native-reanimated";
import Svg, { Path, Rect } from "react-native-svg";
import { EmptyState, GroupedRow, Icon, type IconName, SkeletonList, useReducedMotion, useTheme } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { PaperScreen } from "../shared/PaperScreen";
import { pickOne } from "../shared/PickerSheet";
import { useCustomRoles } from "./hooks";
import { footprint, roleNamesOf } from "./logic";

/** Pieces the dashboards' screens share (ADR 0135). */

/**
 * A pushed screen whose subject isn't here (a board, a widget, a routine): its bar over the grouped gray, then the
 * rows' shape while it loads, why it couldn't load with Retry, or that it is gone (deleted, or not the viewer's to
 * see). Never a bare spinner, never a dead end.
 */
export function MissingScreen({
  title,
  state,
  onRetry,
  gone,
}: {
  title: string;
  state: "loading" | "failed" | "gone";
  onRetry: () => void;
  /** What "gone" means here ("Este painel não existe, ou você não o vê."). */
  gone: string;
}) {
  const { t } = useTranslation();
  return (
    <PaperScreen title={title}>
      <View style={styles.missing}>
        {state === "loading" ? (
          <SkeletonList rows={3} />
        ) : state === "failed" ? (
          <LoadFailed onRetry={onRetry} />
        ) : (
          <EmptyState size="panel" icon="search" title={t("mobile.notFound.title")} subtitle={gone} />
        )}
      </View>
    </PaperScreen>
  );
}

/** Who sees a board, in words: everybody, the roles by their names, or only this person. */
export function useBoardSeen() {
  const { t } = useTranslation();
  const roles = useCustomRoles();
  return (board: Pick<Dashboard, "audience" | "roleIds">): string => {
    if (board.audience !== "roles") return t(`dashboards.audience.${board.audience}`);
    return roleNamesOf(board.roleIds, roles).join(", ") || t("dashboards.audience.roles");
  };
}

/** Line glyphs of the formats that have no icon of their own: a number, a goal's track, a line over time. */
const KIND_PATHS: Partial<Record<WidgetFormat, { d: string; w?: number }[]>> = {
  kpi: [{ d: "M6.5 8.5 9 6.5v11" }, { d: "M13 8.5a2.6 2.6 0 0 1 5.2 0c0 2.6-5.2 4.6-5.2 9h5.4" }],
  goal: [{ d: "M6 12h7", w: 3.2 }],
  line: [{ d: "M4 16.5 9 11l4 3.2L20 7" }, { d: "M4 20h16" }],
  // Numbers side by side: two columns of a number and its line, a hairline between them.
  stats: [{ d: "M5 9h4.5" }, { d: "M5 14h6" }, { d: "M14.5 9h4.5" }, { d: "M14.5 14h5" }, { d: "M12 6v12", w: 1.2 }],
  // A ranking: bars lying down, longest first.
  rank: [
    { d: "M4.5 7h15", w: 2.6 },
    { d: "M4.5 12h10", w: 2.6 },
    { d: "M4.5 17h5.5", w: 2.6 },
  ],
  // Days: a little calendar of cells.
  days: [
    { d: "M5 6.5h3v3H5z" },
    { d: "M10.5 6.5h3v3h-3z" },
    { d: "M16 6.5h3v3h-3z" },
    { d: "M5 14.5h3v3H5z" },
    { d: "M10.5 14.5h3v3h-3z" },
    { d: "M16 14.5h3v3h-3z" },
  ],
  // Services: a check per row and its line.
  status: [
    { d: "M4.5 8l1.7 1.7 3-3.2" },
    { d: "M12.5 8.2H20" },
    { d: "M4.5 16l1.7 1.7 3-3.2" },
    { d: "M12.5 16.2H20" },
  ],
  // A funnel: each step shorter, centred.
  funnel: [
    { d: "M4 6.5h16", w: 2.6 },
    { d: "M7 12h10", w: 2.6 },
    { d: "M10 17.5h4", w: 2.6 },
  ],
  // Parts of a whole: one bar cut in parts.
  share: [{ d: "M4 9h16v6H4z" }, { d: "M11.5 9v6" }, { d: "M16.5 9v6" }],
};
const KIND_ICONS: Partial<Record<WidgetFormat, IconName>> = {
  auto: "sparkle",
  bars: "chart",
  list: "list",
  text: "text",
};

/** A format's small glyph (the format chips): the line icons' style. */
export function KindGlyph({ kind, size = 16, color }: { kind: WidgetFormat; size?: number; color: string }) {
  const icon = KIND_ICONS[kind];
  if (icon) return <Icon name={icon} size={size} color={color} />;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessible={false}>
      {kind === "goal" ? (
        <Rect x={3.5} y={8.5} width={17} height={7} rx={2.5} stroke={color} strokeWidth={1.7} />
      ) : null}
      {(KIND_PATHS[kind] ?? []).map((p) => (
        <Path key={p.d} d={p.d} stroke={color} strokeWidth={p.w ?? 1.7} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

/**
 * How often a widget updates, in words and picked at the finger: another one, or null when it stays. `pinned`: a chart
 * kept as it came, which nobody redoes unless one says how often.
 */
export function useSchedulePick() {
  const { t } = useTranslation();
  const said = (s: WidgetSchedule, pinned = false) =>
    t(pinned && s === "manual" ? "dashboards.newWidget.noUpdate" : `widgets.schedules.${s}`);
  const pick = async (now: WidgetSchedule, pinned = false): Promise<WidgetSchedule | null> => {
    const key = await pickOne({
      title: t("dashboards.newWidget.updates"),
      value: now,
      options: WIDGET_SCHEDULES.map((s) => ({ key: s, label: said(s, pinned) })),
    });
    return WIDGET_SCHEDULES.find((s) => s === key && s !== now) ?? null;
  };
  return { said, pick };
}

/** How often a widget updates, as a row of a form. */
export function ScheduleRow({
  value,
  onChange,
  pinned,
}: {
  value: WidgetSchedule;
  onChange: (schedule: WidgetSchedule) => void;
  pinned?: boolean;
}) {
  const { t } = useTranslation();
  const { said, pick } = useSchedulePick();
  return (
    <GroupedRow
      label={t("dashboards.newWidget.updates")}
      value={said(value, pinned)}
      menu
      onPress={() => void pick(value, pinned).then((next) => next && onChange(next))}
    />
  );
}

/**
 * A widget's size in the app's picker (ADR 0135 §23): the nine sizes, each as its cells ("4 × 3"), what it takes in
 * words ("Half the width · 3 rows") and drawn small as the room it takes on the board, the one in use checked. No
 * search: nine read at a glance. `onChange` hears only a different size.
 */
export function useSizePick() {
  const { t } = useTranslation();
  return (value: WidgetSize, onChange: (size: WidgetSize) => void) => {
    void pickOne({
      title: t("widgets.sizes.label"),
      value,
      search: false,
      options: WIDGET_SIZES.map((s) => ({
        key: s,
        label: sizeText(s),
        sub: widgetSizeHint(t, s),
        leading: { kind: "node" as const, node: <SizeFootprint size={s} /> },
      })),
    }).then((key) => {
      if (isWidgetSize(key) && key !== value) onChange(key);
    });
  };
}

/** A widget's size as a row of a form: "Size" and its cells at the end ("4 × 3"), opening the picker. */
export function SizeRow({ value, onChange }: { value: WidgetSize; onChange: (size: WidgetSize) => void }) {
  const { t } = useTranslation();
  const pick = useSizePick();
  return (
    <GroupedRow label={t("widgets.sizes.label")} value={sizeText(value)} menu onPress={() => pick(value, onChange)} />
  );
}

/** The size's small drawing: the whole board (its 8 columns, a widget's 4 rows at the most) as a square this big. */
const FOOT = 22;
/** The square's frame around the drawing. */
const FOOT_RIM = 2;
/** A size's drawing settling: a reposition, no overshoot past it. */
const FOOT_SPRING = { duration: 400, dampingRatio: 0.8 };

/** The room a size takes on the board, drawn small (`footprint`); it grows and shrinks as the size changes. */
export function SizeFootprint({ size }: { size: WidgetSize }) {
  const { colors: c } = useTheme();
  const reduced = useReducedMotion();
  const { wide, tall } = footprint(size);
  const width = Math.round(wide * FOOT);
  const height = Math.round(tall * FOOT);
  const fill = useAnimatedStyle(() => ({
    width: reduced ? width : withSpring(width, FOOT_SPRING),
    height: reduced ? height : withSpring(height, FOOT_SPRING),
  }));
  return (
    <View
      style={[styles.foot, { backgroundColor: c.sunken, borderColor: c.sunken }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[styles.footFill, { backgroundColor: c.faint }, fill]} />
    </View>
  );
}

const styles = StyleSheet.create({
  missing: { paddingHorizontal: 16 },
  foot: {
    width: FOOT + FOOT_RIM * 2,
    height: FOOT + FOOT_RIM * 2,
    borderWidth: FOOT_RIM,
    borderRadius: 6,
    borderBottomLeftRadius: 2,
  },
  footFill: { borderRadius: 3, borderBottomLeftRadius: 1, opacity: 0.55 },
});
