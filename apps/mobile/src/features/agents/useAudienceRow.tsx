import { type Agent, type AgentAudience, type AudienceMode, useWidenAudience } from "@agenteschat/client";
import { hasAgentOwner } from "@agenteschat/client/lib/agent-owner";
import {
  audienceLines,
  audienceModeKey,
  audienceNotice,
  audienceOf,
  audiencePatch,
  audienceSummary,
  canEditAudience,
} from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import {
  GROUPED_ROW,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  type GroupedRowProps,
  type IconName,
  RoleMark,
  SheetTitle,
  useToast,
} from "@/ui";
import { useWidenAsk } from "../chat/ReachLines";
import { Face } from "../shared/Face";
import { useDirectory, useErrorToast, useMeId, useMyRoleIds, useOwnerRoles } from "../shared/hooks";
import { ownerNameIn, ownerRoleOf } from "../shared/owner";
import { pickOne } from "../shared/PickerSheet";
import { useSheet } from "../shared/SheetHost";
import { usePicked } from "../shared/usePicked";
import { openAudience } from "./setup/SetupStepScreen";

/** Everyone, some of them, one: a person less in each. */
const ICON: Record<AudienceMode, IconName> = { everyone: "audienceEveryone", people: "members", owner: "person" };

/**
 * "Who can talk" as a row, with who an agent answers on it. Who may change that picks everyone or only who answers for
 * it in a menu, shown at once and undone from its toast: Undo brings back the people a wider choice dropped. Some
 * people are picked on the screen the row opens at that choice, and so is all of it for an agent on a plan, where
 * whether the plan serves others is half the answer. Who may only read opens the list, one by one.
 */
export function useAudienceRow(agent: Agent): GroupedRowProps {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId();
  const myRoleIds = useMyRoleIds();
  const dir = useDirectory();
  const roles = useOwnerRoles();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useErrorToast();
  const widen = useWidenAudience(orgId, agent.id);
  const ask = useWidenAsk(agent);
  const { picked, save } = usePicked<AgentAudience>();
  const shown = picked ? { ...agent, audience: picked } : agent;
  const { mode } = audienceOf(shown);
  const g = agentGrammar(agent.name);
  const nameOf = (id: string) => dir.memberById.get(id)?.name;
  const roleName = (id: string) => roles?.find((r) => r.id === id)?.name;

  /** Null when the person said no to what a wider audience takes from the agent. */
  const change = (next: AgentAudience) => save(next, () => widen.saveAsync(next, ask(next)));
  const undo = (before: AgentAudience) => void change(before).catch(failed);
  const choose = async () => {
    const ownerRole = ownerRoleOf(agent, roles);
    const labels: Record<AudienceMode, string> = {
      everyone: t(audienceModeKey(org, "everyone")),
      people: t(audienceModeKey(org, "people")),
      owner: ownerRole ? t("audience.mode.ownerRole", { role: ownerRole.name }) : t("audience.mode.owner"),
    };
    const modes: AudienceMode[] = hasAgentOwner(agent) ? ["everyone", "people", "owner"] : ["everyone", "people"];
    const key = await pickOne({
      title: t("audience.title", g),
      value: mode,
      options: modes.map((m) => ({ key: m, label: labels[m], leading: { kind: "icon", name: ICON[m] } })),
    });
    const next = modes.find((m) => m === key);
    if (next === "people") return openAudience(agent.id, "people");
    if (!next || next === mode) return;
    const before = audienceOf(shown);
    const audience = audiencePatch({ ...before, mode: next });
    change(audience).then((saved) => {
      if (!saved) return;
      toast({
        title:
          next === "everyone"
            ? t("audience.plan.opened", g)
            : audienceNotice(t, { ...agent, audience }, nameOf, roleName),
        agentId: agent.id,
        action: { label: t("agentPage.undo"), onPress: () => undo(audiencePatch(before)) },
      });
    }, failed);
  };

  const onPlan = Boolean(agent.brain && agent.brain.kind !== "model");
  const act: Pick<GroupedRowProps, "menu" | "chevron" | "onPress"> = !canEditAudience(
    org ?? undefined,
    agent,
    meId ?? "",
    myRoleIds,
  )
    ? mode === "people"
      ? { chevron: true, onPress: () => sheet.open(<WhoTalks agent={agent} />) }
      : {}
    : onPlan
      ? { chevron: true, onPress: () => openAudience(agent.id) }
      : { menu: true, onPress: () => void choose() };
  return {
    icon: "members",
    label: t("audience.section"),
    value: audienceSummary(t, shown, nameOf, roleName, org),
    wholeValue: true,
    ...act,
  };
}

/** The roles and the people it answers, a line each, and who always may as the one who answers for it. */
function WhoTalks({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const roles = useOwnerRoles();
  const ownerRole = ownerRoleOf(agent, roles);
  const owner = ownerNameIn(agent, dir.memberById, roles);
  return (
    <>
      <SheetTitle title={t("audience.title", agentGrammar(agent.name))} />
      <GroupedList>
        {audienceLines(agent, roles ?? [], [...dir.memberById.values()]).map((line) =>
          line.kind === "role" ? (
            <GroupedRow
              key={line.role.id}
              leading={<RoleMark color={line.role.color} icon={line.role.icon} />}
              label={line.role.name}
            />
          ) : line.kind === "person" ? (
            <GroupedRow
              key={line.person.userId}
              leading={<Face who={{ type: "person", id: line.person.userId }} size={GROUPED_ROW.lead} live={false} />}
              label={line.person.name}
            />
          ) : null,
        )}
      </GroupedList>
      {owner ? (
        <GroupedFooter>
          {ownerRole
            ? t("audience.ownerRoleAlways", { role: ownerRole.name })
            : t("audience.ownerAlways", { name: owner })}
        </GroupedFooter>
      ) : null}
    </>
  );
}
