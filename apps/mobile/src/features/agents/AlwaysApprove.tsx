import { type ApprovalRule, useApprovalRuleSwitch, useApprovalRules } from "@agenteschat/client";
import {
  type AccessResource,
  type LevelState,
  ruleOfTool,
  toolLabel,
  toolsAt,
} from "@agenteschat/client/lib/access-levels";
import { approvalRuleWords } from "@agenteschat/client/lib/approval-words";
import { approvalsLevelOf } from "@agenteschat/client/lib/approvals-level";
import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useErrorToast, useOrgId } from "../shared/hooks";
import { useAgentRights } from "./rights";

interface Row {
  key: string;
  label: string;
  rule?: ApprovalRule;
  /** What a switch keeps it by; none: only its own card can. */
  tool?: string;
}

/**
 * "Faz sem perguntar" in one app, as the web's: a switch for each action that asks at its level, and one, on, for every
 * other rule kept from a request's "Aprovar sempre" (an action, a branch), which turned off is gone. A switch saves at
 * once and its toast takes it back. What asks and can't be switched is named under "Pede aprovação": to who may not
 * change it, and all of it at "Sempre perguntar", which reads no rule (the ones kept stay, each with an × that takes it
 * back). On my own personal connection I alone decide.
 */
export function AlwaysApprove({
  agentId,
  resource: r,
  level,
}: {
  agentId: string;
  resource: AccessResource;
  level: LevelState;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const refused = useErrorToast();
  const { agent, org, mine } = useAgentRights(agentId);
  const rules = useApprovalRules(orgId, agentId);
  const { keep, takeOff, keeping, saving } = useApprovalRuleSwitch(orgId, agentId);
  const at = approvalsLevelOf(agent);
  const kept = (rules.data ?? []).filter((rule) => rule.connectionId === r.connectionId);
  // Which are approved is not known without the rules: no row, never a switch that may say otherwise.
  const tools = rules.data && at !== "never" ? toolsAt(r, level).filter((tool) => tool.sensitive) : [];
  const named: Row[] = tools.map((tool) => ({
    key: tool.name,
    label: toolLabel(t, r, tool),
    rule: ruleOfTool(tool, kept),
    tool: tool.rule,
  }));
  const covered = new Set(named.map(({ rule }) => rule));
  const others = kept.filter((rule) => !covered.has(rule));
  const rows: Row[] = [...named, ...others.map((rule) => ({ key: rule.id, label: approvalRuleWords(t, rule), rule }))];
  const failed = rules.isError && !rules.data;
  const may = r.personal || mine || can(org, "approve_actions");
  const switches = (row: Row) => may && Boolean(row.rule || (row.tool && at === "risky"));
  const asks = (row: Row) => at === "always" || (!row.rule && !switches(row));
  const title = t("agentPage.access.always.title");
  const said = (what: string, change: Promise<() => Promise<unknown>>, word: "added" | "removed") =>
    void change.then(
      (undo) =>
        toast({
          title: t(`agentPage.access.always.${word}`, { name: agent?.name }),
          subtitle: what,
          agentId,
          action: { label: t("agentPage.undo"), onPress: () => void undo().catch(refused) },
        }),
      refused,
    );

  const block = (asking: boolean) => {
    const shown = rows.filter((row) => asks(row) === asking);
    const fails = failed && (at === "always") === asking;
    if (shown.length === 0 && !fails) return null;
    return (
      <>
        {asking ? (
          <GroupedHeader>{t("connectorUse.use.ask")}</GroupedHeader>
        ) : (
          <GroupedHeader hint={{ name: t("common.about", { label: title }), text: t("agentPage.access.always.help") }}>
            {title}
          </GroupedHeader>
        )}
        {fails ? <LoadFailed error={rules.error} onRetry={() => void rules.refetch()} /> : null}
        <GroupedList>
          {shown.map((row) => {
            const { key, label, rule, tool } = row;
            const on = Boolean(rule) || (keeping !== undefined && keeping === tool);
            const { connectionId } = r;
            const flip = () => {
              if (!on && tool && connectionId) said(label, keep({ connectionId, tool }), "added");
              else if (rule) said(label, takeOff(rule.id), "removed");
            };
            return (
              <GroupedRow
                key={key}
                label={label}
                labelLines={0}
                {...(!switches(row)
                  ? {}
                  : asking
                    ? {
                        // Kept, but not read at this level: when it runs without asking, and an × to take it back. A
                        // switch would say on beside "Pede aprovação".
                        sub: t("agentPage.access.always.kept", { level: t("approvalsLevel.risky.title") }),
                        subLines: 0,
                        disabled: saving,
                        remove: { label: t("agentPage.access.always.remove", { what: label }), onPress: flip },
                      }
                    : { toggle: on, disabled: saving, onPress: flip })}
              />
            );
          })}
        </GroupedList>
      </>
    );
  };
  return (
    <>
      {block(false)}
      {block(true)}
    </>
  );
}
