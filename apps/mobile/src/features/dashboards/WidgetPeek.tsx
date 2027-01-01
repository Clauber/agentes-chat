import { useBuildOnceAi, type Widget, widgetNeedsAi } from "@agenteschat/client";
import type { WidgetBoardMode } from "@agenteschat/ui/widgets/look";
import { Link } from "expo-router";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import type { HeaderMenuItem } from "@/ui";
import { useContentWidth, useInList } from "@/ui/area";
import { router } from "@/ui/navigation";
import { widgetHref } from "../links/logic";
import { chooseAction } from "../settings/parts";
import { heldRow } from "../shared/held-row";
import { useOrgId } from "../shared/hooks";
import type { CustomHandlers } from "./CustomView";
import { useCustomHandlers } from "./custom-actions";
import { shownWidgetTitle } from "./logic";
import { useWidgetActs } from "./useWidgetActs";
import { useWidgetSurface, WidgetCard, type WidgetCardData } from "./WidgetView";

/** The long press's preview: the widget drawn big, as tall as this. */
const PREVIEW_HEIGHT = 360;

/**
 * A widget's card on a board or the home's strip: a tap opens its screen, and a hold what is done to it. Readers can
 * change this card's colors locally, who edits also gets the shared actions. On iOS both are the system's own gestures
 * (ADR 0135): the tap zooms the card into its screen (iOS 18+), the hold lifts it into a preview with the widget drawn
 * big, and a tap on that opens it too. In a large window's list (ADR 0212) the widget opens beside it, as what a row
 * opens does: no zoom, no preview. The board mode is the card's alone: the preview shows the widget's own look, and the
 * strip stays clean (ADR 0324 §3). `board`: its board in the app's routes (`home` for My Home).
 */
export const WidgetPeek = memo(function WidgetPeek({
  widget: w,
  canEdit,
  board,
  boardMode = "clean",
  onModeChange,
  compact = false,
}: {
  widget: Widget;
  canEdit: boolean;
  board: string;
  boardMode?: WidgetBoardMode;
  onModeChange?: (mode: WidgetBoardMode) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const width = useContentWidth();
  const beside = useInList();
  const surface = useWidgetSurface();
  const acts = useWidgetActs();
  useBuildOnceAi(useOrgId(), w, canEdit);
  const href = widgetHref(w.id);
  // The card's data, one object while the widget stays.
  const data = useMemo<WidgetCardData>(
    () => ({
      title: w.title,
      kind: w.kind,
      spec: w.spec,
      status: w.status,
      agentId: w.agentId,
      refreshedAt: w.refreshedAt,
      schedule: w.schedule,
      // On the strip too a widget half the board wide or more takes two columns; every card there is as short as
      // the shortest size, never drawn big.
      w: w.layout.w,
      h: compact ? 2 : w.layout.h,
      needsAi: widgetNeedsAi(w),
      wait: w.wait,
      step: w.step ?? null,
      look: w.look ?? null,
      lastRun: w.lastRun ?? null,
    }),
    [w, compact],
  );
  // A custom widget's buttons and ticks work on the board too (ADR 0324 §5).
  const custom = useCustomHandlers(w);
  const color = boardMode === "clean";
  const menu: HeaderMenuItem[] = [
    ...(onModeChange
      ? [
          {
            icon: "palette" as const,
            sf: "paintpalette" as const,
            label: t(color ? "widgets.panel.showColor" : "widgets.panel.showClean"),
            onPress: () => onModeChange(color ? "colorful" : "clean"),
          },
        ]
      : []),
    ...(canEdit ? Object.values(acts.items(w, { board })) : []),
  ];
  if (Platform.OS !== "ios" || beside) {
    const open = () =>
      chooseAction(
        shownWidgetTitle(w.title, w.kind, (k) => t(k)),
        menu.map((i) => ({ ...i, starts: i.section !== undefined })),
        t("mobile.common.cancel"),
      );
    return (
      <WidgetCard
        widget={data}
        compact={compact}
        boardMode={boardMode}
        custom={custom}
        onPress={() => router.push(href)}
        {...(menu.length > 0 ? { held: heldRow(t("widgets.menu.label"), open) } : {})}
      />
    );
  }
  return (
    <Link href={href} asChild>
      <Link.Trigger withAppleZoom>
        <PeekTrigger widget={data} compact={compact} boardMode={boardMode} custom={custom} />
      </Link.Trigger>
      <Link.Preview style={{ width: width - 32, height: PREVIEW_HEIGHT }}>
        {/* The card fills the preview; the surface behind it keeps its corners from showing white. */}
        <View style={[styles.preview, surface]}>
          <WidgetCard big widget={{ ...data, w: 8, h: 4 }} custom={custom} />
        </View>
      </Link.Preview>
      {menu.length > 0 ? (
        <Link.Menu>
          {menu.map((i) => (
            <Link.MenuAction key={i.label} icon={i.sf} destructive={i.destructive} onPress={i.onPress}>
              {i.label}
            </Link.MenuAction>
          ))}
        </Link.Menu>
      ) : null}
    </Link>
  );
});

/**
 * What the long press lifts: the card in a clear box. iOS fills the lifted shape (a rectangle) with the touched
 * view's background, so with the card itself there its gray showed square past the rounded corners; a clear box
 * kept as a real view (`collapsable={false}`, never flattened away) lets the card's own corners show. `onPress`
 * comes from the link (`Link.Trigger` passes it on).
 */
function PeekTrigger({
  widget,
  compact,
  boardMode,
  custom,
  onPress,
}: {
  widget: WidgetCardData;
  compact: boolean;
  boardMode: WidgetBoardMode;
  custom: CustomHandlers | undefined;
  onPress?: () => void;
}) {
  return (
    <View collapsable={false} style={styles.trigger}>
      <WidgetCard widget={widget} compact={compact} boardMode={boardMode} custom={custom} onPress={onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { flex: 1 },
  trigger: { flexGrow: 1, backgroundColor: "transparent" },
});
