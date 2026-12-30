import { useAgentAccess, useApprovalRuleSwitch, useApprovalRules } from "@agenteschat/client";
import { approvalRuleServer, approvalRuleWords } from "@agenteschat/client/lib/approval-words";
import { approvalsLevelOf } from "@agenteschat/client/lib/approvals-level";
import { useTranslation } from "react-i18next";
import { GroupedFooter, GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { useConnectedById } from "../settings/hooks";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useErrorToast, useOrgId, useWhen } from "../shared/hooks";
import { usesOf } from "./logic";
import { useAgentRights } from "./rights";

/**
 * "Faz sem perguntar", as on the web's Aplicativos: what the agent runs without asking, approved for good from a
 * request, by whom and when. Its owner and whoever decides approvals take one back with its ×, at once, with Undo.
 * What they run in an app they use is in that app's own sheet, so here are the rest: commands on their computer, and
 * what was kept in an app they no longer use. Shown only when there is something. At "Sempre perguntar" no rule is
 * read: the list says so.
 */
export function AlwaysApproved({ agentId, name, mayRemove }: { agentId: string; name: string; mayRemove: boolean }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const when = useWhen();
  const dir = useDirectory();
  const connected = useConnectedById();
  const rules = useApprovalRules(orgId, agentId);
  const { takeOff, saving } = useApprovalRuleSwitch(orgId, agentId);
  const { agent, details } = useAgentRights(agentId);
  const access = useAgentAccess(orgId, agentId, details);
  const inApps = new Set(usesOf(access.data).flatMap((line) => line.connectionId ?? []));
  const list = (rules.data ?? []).filter((rule) => !rule.connectionId || !inApps.has(rule.connectionId));
  // Which apps they use is still coming: the ones with a sheet would show here and go.
  if (access.isLoading) return null;
  const asks = approvalsLevelOf(agent) === "always";
  const title = t(asks ? "connectorUse.use.ask" : "agentPage.access.always.title");
  if (list.length === 0)
    return rules.isError ? (
      <>
        <GroupedHeader>{title}</GroupedHeader>
        <LoadFailed error={rules.error} onRetry={() => void rules.refetch()} />
      </>
    ) : null;
  return (
    <>
      <GroupedHeader>{title}</GroupedHeader>
      <GroupedList>
        {list.map((rule) => {
          const what = approvalRuleWords(t, rule);
          const who = rule.createdByUserId ? dir.memberById.get(rule.createdByUserId)?.name : undefined;
          const at = when.short(rule.createdAt);
          return (
            <GroupedRow
              key={rule.id}
              logo={
                <ConnectorIcon
                  def={(rule.connectionId && connected.get(rule.connectionId)?.def) || null}
                  image={rule.connectionId ? connected.get(rule.connectionId)?.image : null}
                  label={approvalRuleServer(t, rule)}
                  size="row"
                />
              }
              label={what}
              sub={
                who
                  ? t("agentPage.access.always.by", { name: who, when: at })
                  : t("agentPage.access.always.byNobody", { when: at })
              }
              subLines={2}
              // Its × takes it back at once (gone while a removal is on its way).
              {...(mayRemove && !saving
                ? {
                    remove: {
                      label: t("agentPage.access.always.remove", { what }),
                      onPress: () =>
                        void takeOff(rule.id).then(
                          (undo) =>
                            toast({
                              title: t("agentPage.access.always.removed", { name }),
                              subtitle: what,
                              agentId,
                              action: { label: t("agentPage.undo"), onPress: () => void undo().catch(failed) },
                            }),
                          failed,
                        ),
                    },
                  }
                : {})}
            />
          );
        })}
      </GroupedList>
      <GroupedFooter>
        {asks
          ? t("agentPage.access.always.kept", { level: t("approvalsLevel.risky.title") })
          : t("agentPage.access.always.help")}
      </GroupedFooter>
    </>
  );
}
