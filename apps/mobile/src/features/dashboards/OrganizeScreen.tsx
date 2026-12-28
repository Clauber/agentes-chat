import { type BoardItem, boardItems, type Dashboard, layoutOf, resizeItem, useSaveLayout } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { layoutToSize, sizeText, sizeToLayout, type WidgetSize } from "@agenteschat/ui/widgets/spec";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState, GROUPED_ROW, GroupedList, GroupedRow, haptics, Locked, SCREEN_X, useToast } from "@/ui";
import { ReorderList } from "@/ui/ReorderList";
import { SPACE } from "@/ui/rhythm";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, successHaptic } from "../shared/parts";
import { useBoard } from "./hooks";
import { boardRoute, layoutChanged, moveWidgetTo, shownWidgetTitle } from "./logic";
import { MissingScreen, useSizePick } from "./parts";
import { useWidgetActs } from "./useWidgetActs";

type WidgetItem = Extract<BoardItem, { type: "widget" }>;

/**
 * A board's widgets put in order, pushed from its menu (ADR 0135): each under its agent's face with its title and the
 * room it takes. The handle at a row's end moves it (`ReorderList`, as every list put in order by hand), a press on
 * the row changes its size, and its "…" moves it a step or takes it out. "Done" saves the order and the sizes at once
 * (leaving without it asks first); a home board's own tiles keep their places. `id` is `home` for My Home.
 */
export function OrganizeScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const { board, error, refetch } = useBoard(id);
  if (!board)
    return (
      <MissingScreen
        title={t("widgets.organize.start")}
        state={isGone(error) ? "gone" : error ? "failed" : "loading"}
        onRetry={() => void refetch()}
        gone={t("dashboards.errors.notFound")}
      />
    );
  return <Arrange key={board.id} board={board} />;
}

function Arrange({ board }: { board: Dashboard }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const save = useSaveLayout(orgId);
  const acts = useWidgetActs();
  const pickSize = useSizePick();
  const [before] = useState(() => boardItems(board.widgets, board.tiles));
  const [items, setItems] = useState<BoardItem[]>(before);
  const home = board.kind === "home";
  const widgets = items.flatMap((item) => (item.type === "widget" ? [item] : []));
  // A new order or size not saved asks before a back swipe drops it (a widget taken out here is already gone).
  const leave = useUnsavedGuard(
    layoutChanged(
      before.filter((x) => items.some((i) => i.id === x.id)),
      items,
    ),
  );
  const titleOf = (item: WidgetItem) => shownWidgetTitle(item.widget.title, item.widget.kind, (k) => t(k));

  const move = (from: number, to: number) => setItems((list) => moveWidgetTo(list, from, to));
  const resize = (itemId: string, size: WidgetSize) => {
    haptics.selection();
    setItems((list) => resizeItem(list, itemId, sizeToLayout(size)));
  };
  const done = () => {
    if (!layoutChanged(before, items)) {
      goBack();
      return;
    }
    save.mutate(
      { dashboardId: board.id, ...layoutOf(items), home },
      {
        onSuccess: () => {
          successHaptic();
          toast({ title: t("mobile.dashboards.organize.saved") });
          leave();
          goBack();
        },
        onError: failed,
      },
    );
  };
  /** Its row goes as it is taken out. One the server keeps comes back to where it was. */
  const takeOut = (item: WidgetItem) => {
    const at = items.indexOf(item);
    acts.remove(item.widget, {
      board: boardRoute(board),
      gone: () => setItems((list) => list.filter((x) => x.id !== item.id)),
      kept: () => setItems((list) => [...list.slice(0, at), item, ...list.slice(at)]),
    });
  };

  const row = (item: WidgetItem, at: number) => {
    const size = layoutToSize(item);
    const title = titleOf(item);
    return (
      <GroupedRow
        leading={<AgentFace agentId={item.widget.agentId} size={GROUPED_ROW.lead} live={false} />}
        label={title}
        sub={sizeText(size)}
        onPress={() => pickSize(size, (next) => resize(item.id, next))}
        actions={{
          label: `${title}, ${t("widgets.menu.label")}`,
          title,
          items: [
            {
              icon: "up",
              label: t("mobile.dashboards.organize.up"),
              disabled: at === 0,
              onPress: () => move(at, at - 1),
            },
            {
              icon: "down",
              label: t("mobile.dashboards.organize.down"),
              disabled: at === widgets.length - 1,
              onPress: () => move(at, at + 1),
            },
            {
              icon: "trash",
              label: t("widgets.organize.remove"),
              destructive: true,
              section: "out",
              onPress: () => takeOut(item),
            },
          ],
        }}
      />
    );
  };
  return (
    <PaperScreen
      title={t("widgets.organize.start")}
      subtitle={home ? t("dashboards.home") : board.title}
      action={{ label: t("widgets.organize.done"), disabled: save.isPending, onPress: done }}
    >
      <View style={styles.in}>
        {widgets.length === 0 ? (
          <EmptyState size="inline" title={t("dashboards.empty.text")} />
        ) : (
          <Locked when={save.isPending}>
            <GroupedList>
              <ReorderList
                items={widgets}
                keyOf={(item) => item.id}
                movable={widgets.length}
                disabled={save.isPending}
                handleLabel={(item) => t("mobile.homeLayout.move", { name: titleOf(item) })}
                onMove={move}
                renderItem={row}
              />
            </GroupedList>
          </Locked>
        )}
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4] },
});
