import { type AgentLineChange, useSetAgentLines, useTeam } from "@agenteschat/client";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { joinNames } from "@agenteschat/client/lib/format";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { mayReportTo, mayUndoLines, reportsOf, supervisorOf } from "@agenteschat/client/lib/team-views";
import { useTranslation } from "react-i18next";
import { GroupedFooter, GroupedList, GroupedRow, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { Gap } from "../settings/parts";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { useLatest } from "../shared/parts";
import { agentOptions, NOBODY, nobodyOption } from "../shared/pick-options";

/**
 * Responde a (ADR 0148 addendum), as the web's field: who manages the agent (the server's `canManage`) picks the agent
 * it reports to (the agents it may report to, and nobody), applied at once, with Desfazer in the toast while the server
 * would take it back (`mayUndoLines`); anyone else reads it. A supervisor lists who reports to it. No drag on the phone.
 */
export function ReportsToSection({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useFailed();
  const team = useTeam(orgId).data?.agents ?? [];
  const set = useSetAgentLines(orgId);
  const lodiId = rightHandOf(dir.agents)?.id;
  const agent = team.find((a) => a.id === agentId);
  // What is picked is applied to the team as it is then.
  const apply = useLatest(
    (changes: AgentLineChange[], undoing = false): void =>
      void set.mutateAsync(changes).then(({ previous }) => {
        const to = changes[0]?.reportsToAgentId;
        const name = agent?.name ?? "";
        toast({
          title: to
            ? t("team.reportsTo.done", { agent: name, to: team.find((a) => a.id === to)?.name ?? "" })
            : t("team.reportsTo.cleared", { agent: name }),
          agentId,
          // Undoing puts it back under its former supervisor: only one the person manages, or nobody (ADR 0085
          // addendum of 2026-11-17). Nothing changed, nothing to undo.
          ...(undoing || previous.length === 0 || !mayUndoLines(previous, team)
            ? {}
            : { action: { label: t("agentGroups.undo"), onPress: () => apply(previous, true) } }),
        });
      }, failed),
  );
  if (!agent || agent.id === lodiId) return null;
  const manages = managesAgent(agent);
  const current = supervisorOf(agent, team);
  const reports = reportsOf(agentId, team);
  if (!manages && !current && reports.length === 0) return null;
  const choose = async () => {
    // Only supervisors the person manages, the current one kept (ADR 0085 addendum of 2026-11-17).
    const choices = team.filter(
      (a) =>
        a.id !== lodiId &&
        a.id !== agentId &&
        mayReportTo(team, agentId, a.id) &&
        (a.canManage === true || a.id === agent.reportsToAgentId),
    );
    const now = agent.reportsToAgentId ?? NOBODY;
    const to = await pickOne({
      title: t("team.reportsTo.label"),
      note: t("team.reportsTo.help"),
      options: [nobodyOption(t("team.reportsTo.none")), ...agentOptions(choices, { roles: true })],
      value: now,
    });
    if (to && to !== now) apply([{ agentId, reportsToAgentId: to === NOBODY ? null : to }]);
  };
  return (
    <>
      {/* Its one row says its name: a headerless group's gap, never the name twice. */}
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="members"
          label={t("team.reportsTo.label")}
          hint={{ name: t("common.about", { label: t("team.reportsTo.label") }), text: t("team.reportsTo.help") }}
          value={current?.name ?? t("team.reportsTo.none")}
          {...(manages ? { menu: true, disabled: set.isPending, onPress: () => void choose() } : {})}
        />
      </GroupedList>
      {reports.length > 0 ? (
        <GroupedFooter>
          {t("mobile.agentEdit.reports", {
            name: agent.name,
            names: joinNames(
              reports.map((r) => r.name),
              t,
            ),
          })}
        </GroupedFooter>
      ) : null}
    </>
  );
}
