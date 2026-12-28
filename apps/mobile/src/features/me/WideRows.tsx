import { useArchivedChannels, useIssues, useOverview } from "@agenteschat/client";
import { toYmd } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { isPersonal, modeKey } from "@agenteschat/client/lib/workspace-mode";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { menuPlaces, myTasks, PLACES, type WorkRow } from "../menu/logic";
import { useMeId } from "../shared/hooks";
import { MentionCount, UnreadDot } from "../shared/parts";
import { useTasksUnreadMarks, useThreadMarks } from "../shared/queries";
import { useOpenPage } from "../shared/SplitPanes";
import { workspacesBeyond } from "./logic";
import { useWorkspacesAcross, WorkspaceMark } from "./WorkspacesPages";

/**
 * What the menu under the tabs leads to on a phone, on your page of a large screen (ADR 0212), which has no such menu:
 * the workspaces, the one you are in and its settings, then its places in their two groups (`menuPlaces`).
 */
export function WideRows() {
  const { t } = useTranslation();
  const { org, orgId } = useOrg();
  const open = useOpenPage();
  const { groups, elsewhere } = useWorkspacesAcross();
  const beyond = workspacesBeyond(groups, orgId);
  const more =
    beyond.others === 0
      ? org
        ? t(modeKey(org, `mobile.me.role.${org.role}`))
        : ""
      : beyond.servers === 0
        ? t("mobile.me.workspaceMore", { count: beyond.others })
        : beyond.servers === 1
          ? t("mobile.me.workspaceMoreElsewhere", { count: beyond.others })
          : t("mobile.me.workspaceMoreServers", { count: beyond.others });
  const values = useValues();
  const [going = [], kept = []] = menuPlaces(isPersonal(org));
  const row = (place: WorkRow) =>
    values[place] === null ? null : (
      <GroupedRow
        key={place}
        icon={PLACES[place].icon}
        label={t(PLACES[place].label)}
        {...values[place]}
        chevron
        onPress={() => open(PLACES[place].href)}
      />
    );
  return (
    <>
      <GroupedHeader>{t("mobile.me.workspace")}</GroupedHeader>
      <GroupedList>
        {org ? (
          <GroupedRow
            leading={<WorkspaceMark org={org} />}
            label={org.name}
            sub={more}
            // What's unread in the other workspaces (ADR 0154).
            {...(elsewhere > 0 ? { value: String(elsewhere), figure: true } : {})}
            chevron
            onPress={() => open("/me/workspaces")}
          />
        ) : null}
        <GroupedRow icon="cog" label={t("settings.title")} chevron onPress={() => open("/settings")} />
      </GroupedList>
      <GroupedHeader>{t("mobile.me.work")}</GroupedHeader>
      <GroupedList>{[...going, ...kept].map(row)}</GroupedList>
    </>
  );
}

/** What a place's row says at its end; null: there is nothing in it for this person, so it has no row. */
type Value = { value?: string; valueLeading?: ReactNode; figure?: boolean } | null;

function useValues(): Partial<Record<WorkRow, Value>> {
  const { t } = useTranslation();
  const { org, orgId } = useOrg();
  const { all } = myTasks(useIssues(orgId, "", "", { poll: false }).data, useMeId(), toYmd(new Date()));
  const { mentions } = useTasksUnreadMarks();
  const { waiting, unread } = useThreadMarks();
  const archived = useArchivedChannels(orgId).data?.length ?? 0;
  const code = useOverview(orgId).data?.code;
  return {
    issues: {
      ...(all > 0 ? { value: t("mobile.me.issuesWithMe", { count: all }) } : {}),
      ...(mentions > 0 ? { valueLeading: <MentionCount count={mentions} /> } : {}),
    },
    threads:
      waiting > 0
        ? {
            valueLeading: <MentionCount count={waiting} said={t("notifications.summaryWaiting", { count: waiting })} />,
          }
        : unread > 0
          ? { valueLeading: <UnreadDot said={t("shell.unreadThreads", { count: unread })} /> }
          : {},
    skills: can(org, "read") ? {} : null,
    // As in the web's sidebar: who takes part in a session keeps the way to it.
    code: code ? {} : null,
    archived: archived > 0 ? { value: String(archived), figure: true } : null,
  };
}
