import { useRefreshWidget, useRemoveWidget, type Widget } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { confirmAction, type HeaderMenuItem, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useFailed } from "../routines/hooks";
import { useDirectory, useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { HOME, shownWidgetTitle } from "./logic";

/** A widget's form: its name, its size, how often it updates and its look. */
export const widgetEditHref = (id: string) => `/widget-edit/${id}` as const;

type Acted = Pick<Widget, "id" | "title" | "kind" | "agentId" | "schedule">;

/** Where a widget stands: its board's id in the app's routes (`home` for My Home). */
export interface WidgetPlace {
  board: string;
  /** Runs as it is taken out, before the server answered: the page it had leaves, the list closes over it. */
  gone?: () => void;
  /** The server refused: it is back on its board. */
  kept?: () => void;
}

/**
 * What is done to a widget, the same from each place it shows: its own page, its card on a board, the board put in
 * order. What an update brings shows on the widget itself, so nothing else says it.
 */
export function useWidgetActs() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useFailed();
  const again = useRefreshWidget(orgId);
  const out = useRemoveWidget(orgId);

  const refresh = (w: Pick<Widget, "id">) => void again.mutateAsync(w.id).then(successHaptic, failed);

  /** Its routine stops and its history goes with it, so it asks first. */
  const remove = (w: Acted, { board, gone, kept }: WidgetPlace) => {
    const title = shownWidgetTitle(w.title, w.kind, (k) => t(k));
    const name = dir.anyAgent(w.agentId)?.name ?? t("channel.unknownAgent");
    const alone = w.schedule === "manual";
    confirmAction({
      title: t("widgets.removeConfirm.title", { title }),
      text: alone ? t("widgets.removeConfirm.textManual") : t("widgets.removeConfirm.textRoutine", { name }),
      action: t("widgets.removeConfirm.confirm"),
      onConfirm: () => {
        gone?.();
        // The page may be gone by the time it is answered, so what comes after it doesn't hang on the page.
        void out.mutateAsync(w.id).then(
          () => {
            successHaptic();
            // That it is out, the board shows. That a routine stopped, only this says.
            if (!alone)
              toast({
                title: t(board === HOME ? "widgets.removed.home" : "widgets.removed.board", { title, name }),
                icon: "check",
              });
          },
          (error) => {
            kept?.();
            failed(error);
          },
        );
      },
    });
  };

  /** Each as an item of a menu. */
  const items = (w: Acted, place: WidgetPlace) =>
    ({
      edit: {
        icon: "pen",
        sf: "pencil",
        label: t("widgets.panel.edit"),
        onPress: () => router.push(widgetEditHref(w.id)),
      },
      refresh: { icon: "replay", sf: "arrow.clockwise", label: t("widgets.menu.refresh"), onPress: () => refresh(w) },
      organize: {
        icon: "list",
        sf: "square.grid.2x2",
        label: t("widgets.organize.start"),
        onPress: () => router.push(`/board-organize/${place.board}`),
      },
      remove: {
        icon: "trash",
        sf: "trash",
        label: t(place.board === HOME ? "widgets.menu.removeHome" : "widgets.menu.removeBoard"),
        destructive: true,
        section: "out",
        onPress: () => remove(w, place),
      },
    }) satisfies Record<string, HeaderMenuItem>;

  return { refresh, refreshing: again.isPending, remove, items };
}
