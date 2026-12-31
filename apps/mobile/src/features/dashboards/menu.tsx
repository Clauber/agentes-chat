import {
  canSetDefaultDashboard,
  type Dashboard,
  type DashboardList,
  type DashboardSummary,
  useDashboards,
  useDeleteDashboard,
  useSetDefaultDashboard,
  useSetHomeDashboard,
  useUpdateDashboard,
} from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { confirmAction, type HeaderAction, type HeaderMenuItem, type SFSymbolName, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useFailed } from "../routines/hooks";
import { moreAction } from "../settings/parts";
import { useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { BoardNameTray } from "./BoardNameTray";
import { BoardShareTray } from "./BoardShareTray";
import { type BoardMenuKey, boardAfter, boardMenuKeys, HOME } from "./logic";
import { useBoardSeen } from "./parts";

/** A board menu's SF Symbols (iOS), beside each choice's line icon (Android). */
const SF: Record<BoardMenuKey, SFSymbolName> = {
  home: "house",
  unhome: "house.slash",
  organize: "square.grid.2x2",
  share: "person.2",
  edit: "pencil",
  pin: "pin",
  unpin: "pin.slash",
  delete: "trash",
};

/** Home's picker and the dashboard's menu confirm the same workspace-wide change. */
export function useDefaultDashboardAction(
  board: DashboardSummary | undefined,
  list: DashboardList | undefined,
): HeaderMenuItem | null {
  const { t } = useTranslation();
  const { org, orgId } = useOrg();
  const save = useSetDefaultDashboard(orgId);
  const toast = useToast();
  const failed = useFailed();
  if (!org || !board || list?.defaultDashboardId === undefined || !canSetDefaultDashboard(org, board)) return null;
  const clear = list.defaultDashboardId === board.id;
  const label = t(clear ? "dashboards.clearDefault" : "dashboards.makeDefault");
  return {
    icon: "globe",
    sf: "globe",
    label,
    onPress: () => {
      if (save.isPending) return;
      confirmAction({
        title: board.title,
        text: t(clear ? "dashboards.clearDefaultHint" : "dashboards.defaultHint"),
        action: label,
        destructive: false,
        onConfirm: () =>
          save.mutate(clear ? null : board.id, {
            onSuccess: () => {
              successHaptic();
              toast({ title: t("common.saved") });
            },
            onError: failed,
          }),
      });
    },
  };
}

/** The groups of a board's menu, with the system's line between them. */
const SECTION: Partial<Record<BoardMenuKey, string>> = { home: "home", unhome: "home", delete: "out" };

/**
 * What is done to a board, in the bar's menu: shown on Home or not (ADR 0135 §18) and, for who may, its order, who sees
 * it, its name, its place at the top, and deleting it. Its name and who sees it are trays over the page, so it needs one
 * to open them on. `show`: the page goes on to another board, as this one is deleted, and back to it if it wasn't. Null
 * until the board is there, and with nothing to offer.
 */
export function useBoardMenu(board: Dashboard | undefined, show: (id: string) => void): HeaderAction | null {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const seen = useBoardSeen();
  const update = useUpdateDashboard(orgId);
  const remove = useDeleteDashboard(orgId);
  const list = useDashboards(orgId).data;
  const setHome = useSetHomeDashboard(orgId);
  const workspaceDefault = useDefaultDashboardAction(board, list);
  if (!board) return null;
  const home = board.kind === "home";
  const chosen = list?.homeDashboardId ?? null;
  const onHome = home ? !chosen : chosen === board.id;
  const title = home ? t("dashboards.home") : board.title;
  const showOnHome = (id: string | null) =>
    setHome.mutate(id, {
      onSuccess: () => {
        successHaptic();
        if (id) toast({ title: t("dashboards.onHomeDone") });
      },
      onError: failed,
    });
  const setPinned = (pinned: boolean) =>
    update.mutate(
      { dashboardId: board.id, pinned },
      {
        onSuccess: () => {
          successHaptic();
          toast({ title: pinned ? t("mobile.dashboards.pinned") : t("mobile.dashboards.unpinned") });
        },
        onError: failed,
      },
    );
  const confirmDelete = () =>
    confirmAction({
      title: t("dashboards.delete.title", { title }),
      text: t("common.joinSentences", { a: t("dashboards.delete.text"), b: t("common.cantUndo") }),
      action: t("dashboards.delete.confirm"),
      onConfirm: () => {
        show(boardAfter(list, board.id));
        // The page may be gone by the time it is answered, so what comes after it doesn't hang on the page.
        void remove.mutateAsync(board.id).then(
          () => {
            successHaptic();
            toast({ title: t("dashboards.delete.done", { title }), icon: "check" });
          },
          (error) => {
            failed(error);
            show(board.id);
          },
        );
      },
    });
  const all: Record<BoardMenuKey, Omit<HeaderMenuItem, "sf" | "section">> = {
    home: { icon: "home", label: t("dashboards.useOnHome"), onPress: () => showOnHome(home ? null : board.id) },
    unhome: { icon: "home", label: t("dashboards.stopOnHome"), onPress: () => showOnHome(null) },
    organize: {
      icon: "list",
      label: t("widgets.organize.start"),
      onPress: () => router.push(`/board-organize/${home ? HOME : board.id}`),
    },
    share: {
      icon: "share",
      label: t("dashboards.share.action"),
      sub: seen(board),
      onPress: () => sheet.open(<BoardShareTray board={board} />),
    },
    edit: { icon: "pen", label: t("dashboards.rename"), onPress: () => sheet.open(<BoardNameTray board={board} />) },
    pin: { icon: "pin", label: t("dashboards.pinTop"), onPress: () => setPinned(true) },
    unpin: { icon: "pin", label: t("dashboards.unpin"), onPress: () => setPinned(false) },
    delete: { icon: "trash", label: t("dashboards.delete.action"), destructive: true, onPress: confirmDelete },
  };
  const items: HeaderMenuItem[] = boardMenuKeys(board, onHome).map((key) => ({
    ...all[key],
    sf: SF[key],
    section: SECTION[key] ?? "board",
  }));
  if (workspaceDefault) items.splice(1, 0, { ...workspaceDefault, section: "home" });
  return moreAction(title, items, { label: t("widgets.menu.label"), cancel: t("mobile.common.cancel") });
}
