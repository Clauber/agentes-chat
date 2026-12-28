import { type Agent, type AgentGroup, useAgentsBulk } from "@agenteschat/client";
import { groupOf, NO_GROUP } from "@agenteschat/client/lib/agent-groups";
import {
  ownerPatchOf,
  ownerRoles,
  ownerValueOf,
  ownsAgentAs,
  roleOwnerValue,
} from "@agenteschat/client/lib/agent-owner";
import {
  type AgentsBulkResult,
  ownerSaid,
  ownersBack,
  ownersBefore,
  sectorsBefore,
  splitByRight,
} from "@agenteschat/client/lib/agents-bulk";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { GROUPED_ROW, type HeaderMenuItem, RoleMark, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { openAgentAi } from "../ai/AgentAiScreen";
import { openAgentsAi } from "../ai/AgentSetupScreen";
import { closeOptionPick, openOptionPick, type PickChoice } from "../dashboards/option-pick";
import { Face } from "../shared/Face";
import { useDirectory, useMeId, useMyRoleIds, useOrgId, useOwnerRoles } from "../shared/hooks";
import { useBulkToast } from "./bulk-toast";

/*
 * What changes on several agents at once (as on the web's Equipe › Lista) or on one, from Agentes: its AI, its sector,
 * who answers for it. Each goes through the picker the app has for it, by each agent's rules (the sector and the owner
 * only where I manage the agent, the others named), and one toast says what changed with one Desfazer.
 */

/** The owner pick's "nobody" (the admins answer). */
const NOBODY = "none";

/**
 * Who may be picked: who manages the agent or answers for it (its AI is theirs to change). One function while who I am
 * and my roles stay: the rows are told who may be picked, and a new answer each time drew every one of them again.
 */
export function usePickable() {
  const meId = useMeId();
  const roleIds = useMyRoleIds();
  return useCallback(
    (a: Agent) => managesAgent(a) || (meId !== null && ownsAgentAs(a, meId, roleIds)),
    [meId, roleIds],
  );
}

/** One of the changes, as a menu's row: at the bar's "Mudar", and in an agent's own menu. */
export interface AgentsChange extends Pick<HeaderMenuItem, "icon" | "sf" | "label" | "onPress"> {
  key: "ai" | "sector" | "owner";
}

/**
 * What may change on the agents picked: Mudar IA, Setor (where the workspace has some) and Responsável. `busy`: one of
 * them is on its way.
 */
export function useAgentsChanges(groups: readonly AgentGroup[]): {
  changesOf: (picked: readonly Agent[]) => AgentsChange[];
  busy: boolean;
} {
  const { t } = useTranslation();
  const bulk = useAgentsBulk(useOrgId());
  const run = useRun();
  const dir = useDirectory();
  const roles = useOwnerRoles();
  const meId = useMeId();
  const toast = useToast();
  const names = useBulkToast().names;
  const changesOf = (picked: readonly Agent[]): AgentsChange[] => {
    const { can, cannot } = splitByRight([...picked], managesAgent);
    const note = (key: "cannotSector" | "cannotOwner") =>
      cannot.length > 0
        ? t(`team.list.bulk.${key}`, { count: cannot.length, names: names(cannot.map((a) => a.id)) })
        : undefined;
    // Nobody here it may change: why, instead of an empty list.
    const pick = (key: "cannotSector" | "cannotOwner", open: () => void) =>
      can.length === 0 ? toast({ title: note(key) ?? "", icon: "lock" }) : open();

    const sector = () =>
      pick("cannotSector", () => {
        openOptionPick({
          title: t("team.list.bulk.sector"),
          value: null,
          note: note("cannotSector"),
          options: [
            ...groups.map((g) => ({ key: g.id, label: g.name })),
            { key: NO_GROUP, label: t("agentGroups.none") },
          ],
          apply: (key) => {
            closeOptionPick();
            const groupId = key === NO_GROUP ? null : key;
            const ids = can.map((a) => a.id).filter((id) => (groupOf(groups, id)?.id ?? null) !== groupId);
            const before = sectorsBefore(groups, ids);
            const name = groups.find((g) => g.id === groupId)?.name ?? "";
            run(
              ids,
              () => bulk.mutateAsync({ type: "sector", changes: ids.map((agentId) => ({ agentId, groupId })) }),
              ({ done }) =>
                t(groupId ? "team.list.bulk.movedTo" : "team.list.bulk.movedOut", {
                  count: done.length,
                  names: names(done),
                  sector: name,
                }),
              ({ done }) =>
                bulk.mutateAsync({ type: "sector", changes: before.filter((b) => done.includes(b.agentId)) }),
            );
          },
        });
        router.push("/option-pick");
      });

    const owner = () =>
      pick("cannotOwner", () => {
        const roleOptions: PickChoice[] = ownerRoles(roles ?? []).map((r) => ({
          key: roleOwnerValue(r.id),
          label: r.name,
          leading: <RoleMark color={r.color} icon={r.icon} />,
          group: t("audience.roles"),
        }));
        const people: PickChoice[] = [...dir.memberById.values()].map((m) => ({
          key: m.userId,
          label: m.userId === meId ? t("newAgent.you", { name: m.name }) : m.name,
          leading: <Face who={{ type: "person", id: m.userId }} size={GROUPED_ROW.lead} live={false} />,
          ...(roleOptions.length > 0 ? { group: t("audience.people") } : {}),
        }));
        openOptionPick({
          title: t("team.list.bulk.owner"),
          value: null,
          note: note("cannotOwner"),
          options: [
            ...roleOptions,
            ...people,
            { key: NOBODY, label: t("newAgent.noOwnerOption"), sub: t("newAgent.noOwnerShort"), icon: "members" },
          ],
          apply: (key) => {
            closeOptionPick();
            const patch = ownerPatchOf(key, NOBODY);
            const changing = can.filter((a) => ownerValueOf(a, NOBODY) !== key);
            const ids = changing.map((a) => a.id);
            const before = ownersBefore(changing);
            const who = patch.ownerRoleId
              ? roles?.find((r) => r.id === patch.ownerRoleId)?.name
              : patch.ownerUserId
                ? dir.memberById.get(patch.ownerUserId)?.name
                : null;
            run(
              ids,
              () => bulk.mutateAsync({ type: "owner", changes: ids.map((agentId) => ({ agentId, ...patch })) }),
              (r) => ownerSaid(t, r, who, names),
              (r) => bulk.mutateAsync(ownersBack(before, r)),
              (done) => t("team.list.bulk.ownerUndone", { count: done.length, names: names(done) }),
            );
          },
        });
        router.push("/option-pick");
      });

    return [
      {
        key: "ai",
        icon: "bulb",
        sf: "lightbulb",
        label: t("team.list.bulk.ai"),
        // One agent: its own AI, as every other way to it.
        onPress: () =>
          picked.length === 1 && picked[0] ? openAgentAi(picked[0].id) : openAgentsAi(picked.map((a) => a.id)),
      },
      ...(groups.length > 0
        ? [
            {
              key: "sector" as const,
              icon: "members" as const,
              sf: "person.2" as const,
              label: t("team.list.bulk.sector"),
              onPress: sector,
            },
          ]
        : []),
      {
        key: "owner",
        icon: "audienceOwner",
        sf: "person.badge.key",
        label: t("team.list.bulk.owner"),
        onPress: owner,
      },
    ];
  };
  return { changesOf, busy: bulk.isPending };
}

/**
 * Runs a change on `ids` (none: nothing to change), then one toast with Desfazer for the agents it reached, and one
 * naming the ones it didn't with why.
 */
function useRun() {
  const toast = useToast();
  const said = useBulkToast();
  return (
    ids: string[],
    run: () => Promise<AgentsBulkResult>,
    text: (r: AgentsBulkResult) => string,
    undo: (r: AgentsBulkResult) => Promise<AgentsBulkResult>,
    undone?: (done: string[]) => string,
  ) => {
    if (ids.length === 0) return;
    void run().then(
      (r) => {
        if (r.done.length > 0) toast({ title: text(r), action: said.undo(() => undo(r), undone) });
        if (r.failed.length > 0) said.failed(r.failed, r.error);
      },
      (e) => said.failed(ids, e),
    );
  };
}
