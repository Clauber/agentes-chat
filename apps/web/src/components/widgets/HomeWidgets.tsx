import { frozenBoard, homeDashboardPicker, useHomeBoard, useSetHomeDashboard } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { MenuItem, MoreMenu, Select } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, type Ref, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDefaultDashboardAction } from "@/components/dashboards/DefaultDashboard";
import { NewWidgetDialog } from "@/components/dashboards/NewWidgetDialog";
import { ErrorState, LoadingCards } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useOpenParam } from "@/lib/open-param";
import { useToast } from "@/lib/toast";
import { BoardActions } from "./parts";
import { WidgetBoard } from "./WidgetBoard";
import { WidgetPanel } from "./WidgetPanel";
import "./widgets.css";

/**
 * The widgets of Início and who may change them (ADR 0135 §9, §18): the person's home board's, or those of the
 * dashboard chosen for Início. The page header holds their actions (`HomeWidgetsActions`), the page their grid
 * (`HomeWidgets`) and what opens over it (`HomeWidgetsLayers`).
 */
export function useHomeWidgets(orgId: string) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const home = useHomeBoard(orgId);
  const [arrangingId, setArrangingId] = useState<string | null>(null);
  // A live change to the workspace default must not move a widget draft to a different dashboard.
  const [addingTo, setAddingTo] = useState<string | null | undefined>();
  const [openId, setOpenId] = useOpenParam("widget");
  const board = home.board && frozenBoard(home.board, org);
  return {
    home,
    board,
    /** Their name, for whoever reads the page aloud: "My Home", or the chosen dashboard's title. */
    title: home.chosenId ? (board?.title ?? home.chosenTitle ?? "") : t("widgets.home"),
    /** Something to draw: a widget, or that they are on their way or didn't come. */
    any: !!home.error || home.loading || !!board?.widgets.length,
    arranging: !!board?.canEdit && arrangingId === board.id,
    setArranging: (arranging: boolean) => setArrangingId(arranging ? (board?.id ?? null) : null),
    addingTo,
    setAddingTo,
    openId,
    setOpenId,
  };
}

export type HomeWidgetsState = ReturnType<typeof useHomeWidgets>;

/**
 * Início's header: which dashboard its widgets are, switched in place, and "+ Widget", while the widgets show
 * (`shown`); `children`, the page's own; behind the ⋯, Organize, the workspace's default and the full list (with New
 * dashboard), reachable even on a workspace's first visit.
 */
export function HomeWidgetsActions({
  orgId,
  widgets,
  shown,
  doneRef,
  children,
}: {
  orgId: string;
  widgets: HomeWidgetsState;
  shown: boolean;
  /** On the button that ends Organize, which stands where `children` do. */
  doneRef?: Ref<HTMLButtonElement>;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const choose = useSetHomeDashboard(orgId);
  const { board } = widgets;
  const { list, chosenId } = widgets.home;
  const picker = shown && list && list.dashboards.length > 0 ? homeDashboardPicker(t, list) : null;
  const workspaceDefault = useDefaultDashboardAction(
    list?.dashboards.find((b) => b.id === chosenId),
    list,
  );
  const arranging = shown && widgets.arranging;
  return (
    <>
      {picker && (
        <Select
          size="sm"
          align="end"
          className="home-board-picker"
          aria-label={t("dashboards.switch")}
          disabled={choose.isPending}
          value={picker.value}
          renderValue={() => picker.title}
          options={picker.options}
          onValueChange={(value) => {
            widgets.setArranging(false);
            choose.mutate(value === "home" ? null : value, {
              onError: (error) => toast.show(errorText(t, error), "error"),
            });
          }}
        />
      )}
      {workspaceDefault?.dialog}
      {shown && board?.canEdit && (
        <BoardActions
          arranging={arranging}
          onDone={() => widgets.setArranging(false)}
          doneRef={doneRef}
          onAdd={() => widgets.setAddingTo(chosenId)}
        />
      )}
      {!arranging && children}
      <MoreMenu>
        {shown && board?.canEdit && board.widgets.length > 0 && !arranging && (
          <MenuItem icon="grid" onSelect={() => widgets.setArranging(true)}>
            {t("home.customize.organize")}
          </MenuItem>
        )}
        {workspaceDefault && (
          <MenuItem icon="globe" onSelect={workspaceDefault.ask}>
            {workspaceDefault.label}
          </MenuItem>
        )}
        <MenuItem icon="list" onSelect={() => void navigate({ to: "/org/$orgId/dashboards", params: { orgId } })}>
          {t("dashboards.seeAllBoards")}
        </MenuItem>
      </MoreMenu>
    </>
  );
}

/**
 * The widgets of Início, one of its parts (ADR 0135): the board's grid, under no title of its own. "Organize" (in the
 * page header) drags and resizes them, "+ Widget" asks an agent for one or pins a chart from the chat, and one opens
 * in its side panel. With a dashboard chosen for Início, "+" and Organize change it, for who may edit it.
 */
export function HomeWidgets({ orgId, widgets }: { orgId: string; widgets: HomeWidgetsState }) {
  const { home, board, arranging, openId, setOpenId } = widgets;
  if (home.error) return <ErrorState error={home.error} onRetry={() => void home.refetch()} />;
  if (!board) return <LoadingCards count={1} />;
  return (
    <WidgetBoard key={board.id} orgId={orgId} board={board} arranging={arranging} onOpen={setOpenId} openId={openId} />
  );
}

/** What opens over Início for its widgets, whether they show there or not: one's panel and the new one's dialog. */
export function HomeWidgetsLayers({
  orgId,
  widgets,
  shown,
}: {
  orgId: string;
  widgets: HomeWidgetsState;
  shown: boolean;
}) {
  const { board, openId, setOpenId, addingTo, setAddingTo } = widgets;
  return (
    <>
      <WidgetPanel
        orgId={orgId}
        widgetId={openId}
        onClose={() => setOpenId(null)}
        onArrange={shown && board?.widgets.some((w) => w.id === openId) ? () => widgets.setArranging(true) : undefined}
      />
      <NewWidgetDialog
        orgId={orgId}
        open={addingTo !== undefined}
        onClose={() => setAddingTo(undefined)}
        dashboardId={addingTo ?? null}
      />
    </>
  );
}
