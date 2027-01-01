import { frozenBoard, homeDashboardPicker, useHomeBoard, useSetHomeDashboard, type Widget } from "@agenteschat/client";
import { phoneSpan } from "@agenteschat/ui/widgets/spec";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import {
  CardStrip,
  Icon,
  ListRow,
  ROOMY_ROW,
  STRIP_GAP,
  StripButton,
  useFontScale,
  usePulse,
  useStripSides,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { boardChoices, HOME, newWidgetHref, SEEN_ICON, stripCardHeight, widgetsInOrder } from "../dashboards/logic";
import { useDefaultDashboardAction } from "../dashboards/menu";
import { WidgetPeek } from "../dashboards/WidgetPeek";
import { boardHref } from "../links/logic";
import { useFailed } from "../routines/hooks";
import { LoadFailed } from "../shared/FirstUse";
import { useColors } from "../shared/hooks";
import { type PickOption, pickOne } from "../shared/PickerSheet";
import { Tile } from "../shared/parts";
import { CollapsibleSection, type SectionHold } from "./HomeSection";

/**
 * A widget's width on the strip (ADR 0135 §15): one a quarter of the board wide takes a column (two show whole and the
 * third peeks past the edge, so it reads as one that scrolls); one half the board wide or more takes two columns and
 * the gap between them, as on a board, so its rows and sentences show whole.
 */
const STRIP_WIDGET = 162;
const STRIP_WIDE = STRIP_WIDGET * 2 + STRIP_GAP;
const widthOf = (w: Widget) => (phoneSpan(w.layout.w) === 2 ? STRIP_WIDE : STRIP_WIDGET);

/** A step off what stands over the strip, with room above and below for its cards' hairline and shadow. */
const ROOM = { top: SPACE[3], bottom: SPACE[2] } as const;

/**
 * The home's widgets (ADR 0135 §15, §24): a strip of cards with no title, since each says what it is, that ends on what
 * there is to do with them (add one, switch boards when there are several, see them all). Each widget takes one or two
 * columns; tapping one opens it. A board with none yet is one row in the list's own shape, the way to the first one,
 * and nothing at all for who can't add one.
 */
export const HomeWidgets = memo(function HomeWidgets({
  collapsed,
  onToggle,
  hold,
}: {
  collapsed: boolean;
  onToggle: () => void;
  /** Its header's hold: Conversas' menu for this part (hide it, arrange them), given the title it shows. */
  hold?: (title: string) => SectionHold;
}) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const home = useHomeBoard(orgId);
  const choose = useSetHomeDashboard(orgId);
  const failed = useFailed();
  const workspaceDefault = useDefaultDashboardAction(
    home.list?.dashboards.find((b) => b.id === home.chosenId),
    home.list,
  );
  const where = home.chosenId ?? HOME;
  const board = home.board && frozenBoard(home.board, org);
  const title = home.chosenId ? (board?.title ?? home.chosenTitle ?? "") : t("dashboards.home");
  const widgets: Widget[] = board ? widgetsInOrder(board.widgets) : [];
  const canAdd = Boolean(board?.canEdit);
  // Boards besides My Home: there is one to switch to.
  const several = (home.list?.dashboards.length ?? 0) > 0;
  const add = () => router.push(newWidgetHref(where));
  // The board it shows, whose page has the others on its title.
  const seeAll = () => router.push(boardHref(where));
  const switchBoard = async () => {
    if (!home.list || choose.isPending) return;
    const picker = homeDashboardPicker(t, home.list);
    const seen = new Map(boardChoices(home.list.dashboards).map((b) => [b.id, b.seen]));
    const options: PickOption[] = picker.options.map(({ value, label, description }) => ({
      key: value,
      label,
      leading: { kind: "icon", name: SEEN_ICON[value === "default" ? "workspace" : (seen.get(value) ?? "home")] },
      // Who picks it goes on to another one as an administrator changes it, so its row says what it is.
      ...(value === "default" ? { sub: description } : {}),
    }));
    if (workspaceDefault)
      options.push({
        key: "set-default",
        label: workspaceDefault.label,
        leading: { kind: "icon", name: workspaceDefault.icon },
        section: "",
      });
    const key = await pickOne({ title: t("dashboards.switch"), value: picker.value, options });
    if (!key || key === picker.value) return;
    if (key === "set-default") return workspaceDefault?.onPress();
    choose.mutate(key === HOME ? null : key, { onError: failed });
  };
  if (!home.error && !home.loading && widgets.length === 0 && !canAdd && !several) return null;
  // Closed on this phone before, it keeps its title, which opens it again.
  return (
    <CollapsibleSection
      title={title}
      roomy
      bare
      collapsed={collapsed}
      onToggle={onToggle}
      {...(hold ? { hold: hold(title) } : {})}
    >
      {home.error ? (
        <LoadFailed size="inline" error={home.error} onRetry={() => void home.refetch()} />
      ) : home.loading ? (
        <StripLoading />
      ) : widgets.length > 0 ? (
        <CardStrip key={board?.id} label={title} widths={widgets.map(widthOf)} room={ROOM}>
          {widgets.map((w) => (
            <View key={w.id} style={{ width: widthOf(w) }}>
              <WidgetPeek widget={w} canEdit={canAdd} board={where} compact />
            </View>
          ))}
          {/* The strip ends on round buttons on no plate, their words under them: "Add" (who edits this board), the
              other boards when there are some, "See all". */}
          <View style={styles.ends}>
            {canAdd ? (
              <StripButton icon="plus" label={t("widgets.add.word")} said={t("widgets.add.label")} onPress={add} />
            ) : null}
            {several ? <StripButton icon="swap" label={t("dashboards.switch")} onPress={switchBoard} /> : null}
            <StripButton icon="right" label={t("dashboards.seeAll")} onPress={seeAll} />
          </View>
        </CardStrip>
      ) : (
        <ListRow
          roomy
          leading={<ChartTile />}
          title={canAdd ? t("dashboards.empty.title") : t("dashboards.switch")}
          sub={canAdd ? t("mobile.chats.firstWidget") : title}
          subLines={1}
          chevron
          opens={canAdd}
          accessibilityRole="button"
          onPress={canAdd ? add : switchBoard}
        />
      )}
    </CollapsibleSection>
  );
});

/** Where a conversation's row has a face: the chart of what will stand here. */
function ChartTile() {
  const c = useColors();
  return (
    <Tile size={ROOMY_ROW.avatar}>
      <Icon name="chart" size={22} color={c.muted} />
    </Tile>
  );
}

/** The strip while its board loads: cards of its own size, so nothing under it moves when they land. */
function StripLoading() {
  const c = useColors();
  const pulse = usePulse();
  const { box, edges } = useStripSides();
  const height = stripCardHeight(useFontScale());
  return (
    <Animated.View
      style={[styles.loading, box, edges, pulse]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {[0, 1, 2].map((i) => (
        <View key={i} style={[styles.bone, { height, backgroundColor: c.plate }]} />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  loading: {
    flexDirection: "row",
    overflow: "hidden",
    gap: STRIP_GAP,
    paddingTop: ROOM.top,
    paddingBottom: ROOM.bottom,
  },
  bone: { width: STRIP_WIDGET, borderRadius: 20, borderBottomLeftRadius: 6 },
  // The end's buttons side by side, as one pair (each its own 84 of room).
  ends: { flexDirection: "row" },
});
