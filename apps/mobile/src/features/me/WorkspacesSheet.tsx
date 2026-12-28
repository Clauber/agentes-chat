import { useTranslation } from "react-i18next";
import { GroupedFooter, GroupedList, GroupedRow, SheetScreen, SheetTitle, useSheetWay } from "@/ui";
import { Gap } from "../settings/parts";
import { AddWorkspacePage, useOpenWorkspaceRow, useWorkspacesAcross, WorkspaceGroups } from "./WorkspacesPages";

/**
 * The workspaces as a sheet, from holding the workspace's mark in the bar (ADR 0154): the same groups per server as
 * the page in Você, the check on the current one, the unread counts, "Adicionar workspace" at the end, its next page,
 * and one line saying every one stays signed in. Tapping a workspace closes it first, so the switch is seen on the
 * screen under it.
 */
export function WorkspacesSheet() {
  const { t } = useTranslation();
  const { groups } = useWorkspacesAcross();
  const open = useOpenWorkspaceRow();
  return (
    <SheetScreen fit>
      <SheetTitle title={t("mobile.me.workspaces")} />
      <WorkspaceGroups groups={groups} onOpen={open} />
      <Gap />
      <AddRow />
      {/* The page's own line: one way to say it, in the sheet and on the page. */}
      <GroupedFooter>{t("mobile.me.workspacesFoot")}</GroupedFooter>
    </SheetScreen>
  );
}

function AddRow() {
  const { t } = useTranslation();
  const { push } = useSheetWay();
  return (
    <GroupedList>
      <GroupedRow
        icon="plus"
        label={t("mobile.me.addWorkspace")}
        chevron
        onPress={() => push?.(<AddWorkspacePage />)}
      />
    </GroupedList>
  );
}
