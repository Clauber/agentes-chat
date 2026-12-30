import type { AccessTool, ApprovalRule } from "@agenteschat/client";
import { useApprovalRuleSwitch, useApprovalRules } from "@agenteschat/client";
import { ruleOfTool } from "@agenteschat/client/lib/access-levels";
import { approvalRuleWords } from "@agenteschat/client/lib/approval-words";
import { approvalsLevelOf } from "@agenteschat/client/lib/approvals-level";
import { can } from "@agenteschat/client/lib/permissions";
import { CloseButton, Section, SettingRow, SettingRows, Switch } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { useAgentEdit } from "./context";

interface Row {
  key: string;
  label: string;
  rule?: ApprovalRule;
  /** What a switch keeps it by; none: only its own card can. */
  tool?: string;
}

/**
 * "Faz sem perguntar" for one connection, in its dialog: a switch for each action that asks at its level, and one, on,
 * for every other rule kept from a card's "Aprovar sempre" (an action, a branch, a SQL target), which turned off is
 * gone. No connection: the commands on the agent's computer. A switch saves at once and its toast takes it back. What
 * asks and can't be switched is named under "Pede aprovação": to who may not change it, and all of it at "Sempre
 * perguntar", which reads no rule (the ones kept stay, each with an × that takes it back). `mine`: the viewer's own
 * personal connection, whose person alone decides.
 */
export function AlwaysApprove({
  connectionId,
  tools = [],
  labelOf,
  mine = false,
}: {
  connectionId: string | null;
  /** The sensitive tools of the level, approved or not. */
  tools?: AccessTool[];
  labelOf?: (tool: AccessTool) => string;
  mine?: boolean;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { agent, viewer } = useAgentEdit();
  const rules = useApprovalRules(org.id, agent.id);
  const { keep, takeOff, keeping, saving } = useApprovalRuleSwitch(org.id, agent.id);
  const level = approvalsLevelOf(agent);
  const kept = (rules.data ?? []).filter((r) => r.connectionId === connectionId);
  // Which are approved is not known without the rules: no row, never a switch that may say otherwise.
  const named: Row[] = (rules.data && level !== "never" ? tools : []).map((tool) => ({
    key: tool.name,
    label: labelOf?.(tool) ?? tool.label,
    rule: ruleOfTool(tool, kept),
    tool: tool.rule,
  }));
  const covered = new Set(named.map((r) => r.rule));
  const others = kept.filter((r) => !covered.has(r));
  const rows: Row[] = [...named, ...others.map((rule) => ({ key: rule.id, label: approvalRuleWords(t, rule), rule }))];
  const failed = rules.isError && !rules.data;
  const may = mine || can(org, "approve_actions") || viewer === "owner";
  const switches = (r: Row) => may && Boolean(r.rule || (r.tool && level === "risky"));
  const asks = (r: Row) => level === "always" || (!r.rule && !switches(r));
  // A failure says itself (the app's one toast for a save that failed), and the switch is back where it was.
  const failure = () => {};
  const flip = (what: string, change: Promise<() => Promise<unknown>>, said: "added" | "removed") =>
    void change.then(
      (undo) =>
        toast.show(
          t(`agentPage.access.always.${said}`, { name: agent.name }),
          "info",
          { label: t("agentPage.undo"), run: () => void undo().catch(failure), keeps: true },
          what,
        ),
      failure,
    );
  const block = (asking: boolean) => {
    const shown = rows.filter((r) => asks(r) === asking);
    const fails = failed && (level === "always") === asking;
    if (shown.length === 0 && !fails) return null;
    return (
      <Section
        title={asking ? t("connectorUse.use.ask") : t("agentPage.access.always.title")}
        info={
          asking
            ? undefined
            : {
                name: t("common.about", { label: t("agentPage.access.always.title") }),
                text: t("agentPage.access.always.help"),
              }
        }
      >
        {fails && <ErrorState error={rules.error} onRetry={() => void rules.refetch()} />}
        <SettingRows dialog>
          {shown.map((r) => {
            const { key, label, rule, tool } = r;
            return (
              <SettingRow
                key={key}
                title={label}
                // The section's own words are the bold ones.
                nested
                // Kept, but not read at this level: when it runs without asking.
                status={
                  asking && switches(r)
                    ? t("agentPage.access.always.kept", { level: t("approvalsLevel.risky.title") })
                    : undefined
                }
              >
                {!switches(r) ? undefined : asking ? (
                  // A switch would say on beside "Pede aprovação": there a kept rule has the × that takes it back.
                  <CloseButton
                    label={t("agentPage.access.always.remove", { what: label })}
                    disabled={saving}
                    onClick={() => rule && flip(label, takeOff(rule.id), "removed")}
                  />
                ) : (
                  <Switch
                    checked={Boolean(rule) || (keeping !== undefined && keeping === tool)}
                    disabled={saving}
                    onCheckedChange={(on) => {
                      if (on && tool && connectionId) flip(label, keep({ connectionId, tool }), "added");
                      else if (rule) flip(label, takeOff(rule.id), "removed");
                    }}
                  />
                )}
              </SettingRow>
            );
          })}
        </SettingRows>
      </Section>
    );
  };
  return (
    <>
      {block(false)}
      {block(true)}
    </>
  );
}
