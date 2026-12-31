import {
  type AgentGroup,
  useAgentGroupAction,
  useAgentGroups,
  useMembers,
  useWorkspaceUsesApi,
} from "@agenteschat/client";
import { amountProblem, amountText } from "@agenteschat/client/lib/amounts";
import { errorText } from "@agenteschat/client/lib/errors";
import { readBudget } from "@agenteschat/client/lib/new-agent";
import { can } from "@agenteschat/client/lib/permissions";
import { groupBudget } from "@agenteschat/client/lib/usage-parts";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import {
  Button,
  confirmAction,
  EmptyState,
  GROUPED_ROW,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  haptics,
  Locked,
  RowBones,
  SheetFoot,
  SheetTitle,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { BudgetField } from "../agents/BudgetSection";
import { plainRole } from "../agents/logic";
import { chooseAction, Gap, SettingsPage } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { PromptForm } from "../shared/PromptForm";
import { goBack, successHaptic, useLatest } from "../shared/parts";
import { NOBODY, nobodyOption, personOptions } from "../shared/pick-options";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { BudgetBar } from "../usage/CutList";

/** The web's name field (the server takes up to this many characters). */
const NAME = { max: 80 };

/** "Excluir setor", asked in the system's alert: its agents go back to Agentes. `done` runs once it is gone. */
export function useDeleteSector() {
  const { t } = useTranslation();
  const toast = useToast();
  const action = useAgentGroupAction(useOrgId());
  const ask = (group: AgentGroup, done?: () => void) =>
    confirmAction({
      title: t("agentGroups.deleteTitle", { name: group.name }),
      text: t("agentGroups.deleteText"),
      action: t("agentGroups.delete"),
      onConfirm: () =>
        action.mutate(
          { type: "remove", groupId: group.id },
          {
            onSuccess: () => {
              haptics.medium();
              done?.();
            },
            onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
          },
        ),
    });
  return { ask, pending: action.isPending };
}

/**
 * "Juntar com outro setor": the sector it goes into (another one of the same name first), then the system's alert says
 * what moves. Its agents and channels go to that one and it is deleted. `done` runs once it is gone.
 */
export function useMergeSector() {
  const { t } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const groups = useAgentGroups(orgId).data ?? [];
  const action = useAgentGroupAction(orgId);
  const ask = async (group: AgentGroup, done?: () => void) => {
    const same = (g: AgentGroup) => g.name.trim().toLowerCase() === group.name.trim().toLowerCase();
    const others = groups.filter((g) => g.id !== group.id).sort((a, b) => Number(same(b)) - Number(same(a)));
    const into = await pickOne({
      title: t("agentGroups.mergeTitle", { name: group.name }),
      note: t("agentGroups.mergeText", { name: group.name }),
      options: others.map((g) => ({ key: g.id, label: g.name })),
      acts: true,
    });
    const target = others.find((g) => g.id === into);
    if (!target) return;
    confirmAction({
      title: t("agentGroups.mergeTitle", { name: group.name }),
      text: `${t("agentGroups.mergeInto")}: ${target.name}`,
      action: t("agentGroups.mergeAction"),
      destructive: false,
      onConfirm: () =>
        action.mutate(
          { type: "merge", groupId: group.id, into: target.id },
          {
            onSuccess: () => {
              haptics.medium();
              done?.();
            },
            onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
          },
        ),
    });
  };
  return { ask, pending: action.isPending, can: groups.length > 1 };
}

/**
 * A setor header's "…" and long press in Agentes (who manages agents): Editar (its page) and Excluir setor, in the
 * app's own action list, as every "…" of the phone.
 */
export function useSectorMenu() {
  const { t } = useTranslation();
  const remove = useDeleteSector();
  const merge = useMergeSector();
  return (group: AgentGroup) =>
    chooseAction(
      group.name,
      [
        { icon: "pen", label: t("agentGroups.rename"), onPress: () => router.push(`/sector/${group.id}`) },
        ...(merge.can
          ? [{ icon: "join" as const, label: t("agentGroups.merge"), onPress: () => merge.ask(group) }]
          : []),
        { icon: "trash", label: t("agentGroups.delete"), destructive: true, onPress: () => remove.ask(group) },
      ],
      t("common.cancel"),
    );
}

/**
 * One setor (ADR 0148), from Equipe's list and a setor's menu in Agentes: its name, who cares for it and who stands in
 * (each a row, changed where it is pressed by who manages agents), its monthly budget, its agents (each opens its
 * profile), merging it into another, and, last, deleting it as a red row the system's alert confirms, saying its agents
 * go back to Agentes. Its look and its channels stay on the web.
 */
export function SectorScreen({ id }: { id: string }) {
  return (
    <SheetHostProvider>
      <Sector id={id} />
    </SheetHostProvider>
  );
}

function Sector({ id }: { id: string }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const orgId = useOrgId();
  const { org } = useOrg();
  const dir = useDirectory();
  const toast = useToast();
  const groups = useAgentGroups(orgId);
  const members = useMembers(orgId);
  const action = useAgentGroupAction(orgId);
  const remove = useDeleteSector();
  const merge = useMergeSector();
  const usesApi = useWorkspaceUsesApi(orgId);
  const group = groups.data?.find((g) => g.id === id);
  const manages = can(org, "manage_agents");
  const failed = (e: unknown) => toast({ title: errorText(t, e), icon: "x" });
  // What is picked is saved on the setor as it is then.
  const setPerson = useLatest((field: "leadUserId" | "backupUserId", userId: string | null) => {
    if (group && userId !== (group[field] ?? null))
      action.mutate({ type: "update", groupId: group.id, [field]: userId }, { onError: failed });
  });
  if (!group) {
    return (
      <SettingsPage title={t("agentGroups.group")}>
        {groups.isLoading ? (
          // The rows' own shape while the setor loads, never a spinner.
          <>
            <GroupedHeader>{t("agentGroups.group")}</GroupedHeader>
            <GroupedList>
              <RowBones />
              <RowBones name={56} />
            </GroupedList>
          </>
        ) : groups.data ? (
          <EmptyState size="page" title={t("common.gone")} />
        ) : (
          <LoadFailed error={groups.error} onRetry={() => void groups.refetch()} size="page" />
        )}
      </SettingsPage>
    );
  }
  const people = (members.data ?? []).filter((m) => m.userId);
  const nameOf = (userId: string | null | undefined) =>
    userId ? dir.nameOf({ type: "person", id: userId }) || t("channel.unknownPerson") : t("team.sectors.nobody");
  // The lead or the stand-in: nobody first, to clear it, then the people.
  const pick = async (title: string, field: "leadUserId" | "backupUserId") => {
    const who = await pickOne({
      title,
      options: [nobodyOption(t("team.sectors.nobody")), ...personOptions(people, (m) => `@${m.handle}`)],
      value: group[field] ?? NOBODY,
    });
    if (who) setPerson(field, who === NOBODY ? null : who);
  };
  const rename = () =>
    sheet.open(
      <PromptForm
        title={t("agentGroups.nameLabel")}
        placeholder={t("agentGroups.namePlaceholder")}
        submitLabel={t("common.save")}
        initial={group.name}
        limit={NAME}
        onSubmit={async (name) => {
          try {
            if (name !== group.name) await action.mutateAsync({ type: "update", groupId: group.id, name });
            successHaptic();
            sheet.close();
          } catch (error) {
            failed(error);
          }
        }}
      />,
    );
  const saved = group.monthlyBudgetUsd ?? null;
  const setBudget = () =>
    sheet.open(
      <BudgetForm
        title={t("team.sectors.budgetOf", { name: group.name })}
        saved={saved}
        save={async (monthlyBudgetUsd) => {
          try {
            if (monthlyBudgetUsd !== saved)
              await action.mutateAsync({ type: "update", groupId: group.id, monthlyBudgetUsd });
            successHaptic();
            sheet.close();
          } catch (error) {
            failed(error);
          }
        }}
      />,
    );
  const agents = group.agentIds.flatMap((agentId) => {
    const a = dir.agentById.get(agentId);
    return a ? [a] : [];
  });
  return (
    <SettingsPage
      title={group.name}
      // A change on its way: the bar's spinner where Save was, the page locked under it.
      busy={action.isPending}
      locked={remove.pending || merge.pending}
    >
      <Gap />
      <GroupedList>
        {manages ? (
          <GroupedRow icon="pen" label={t("agentGroups.nameLabel")} value={group.name} chevron onPress={rename} />
        ) : null}
        <GroupedRow
          icon="person"
          label={t("team.sectors.leadLabel")}
          value={nameOf(group.leadUserId)}
          {...(manages ? { menu: true, onPress: () => void pick(t("team.sectors.leadLabel"), "leadUserId") } : {})}
        />
        <GroupedRow
          icon="members"
          label={t("team.sectors.backupLabel")}
          value={nameOf(group.backupUserId)}
          {...(manages ? { menu: true, onPress: () => void pick(t("team.sectors.backupLabel"), "backupUserId") } : {})}
        />
        <BudgetRow
          group={group}
          // Undefined to who sees money: an older server, which would drop the amount in silence. On plans alone there is
          // no bill to hold to a budget.
          {...(manages &&
          can(org, "view_usage") &&
          group.monthlyBudgetUsd !== undefined &&
          (usesApi || group.budgetUsedPercent !== undefined)
            ? { onPress: setBudget }
            : {})}
        />
      </GroupedList>
      {!group.leadUserId ? <GroupedFooter>{t("team.sectors.gap.noLead")}</GroupedFooter> : null}
      <GroupedHeader>{t("mobile.agents.title")}</GroupedHeader>
      <GroupedList>
        {agents.map((a) => {
          // What it does in plain words, else its role; nothing under the name when it has neither.
          const does = plainRole(a.instructions) ?? a.role.trim();
          return (
            <GroupedRow
              key={a.id}
              leading={<AgentFace agentId={a.id} size={GROUPED_ROW.lead} live={false} />}
              label={a.name}
              {...(does ? { sub: does } : {})}
              chevron
              onPress={() => router.push(`/agent/${a.id}`)}
            />
          );
        })}
        {agents.length === 0 ? <GroupedRow label={t("team.sectors.nobody")} faint /> : null}
      </GroupedList>
      {manages ? (
        <>
          <Gap />
          <GroupedList>
            {merge.can ? (
              <GroupedRow icon="join" label={t("agentGroups.merge")} chevron onPress={() => merge.ask(group, goBack)} />
            ) : null}
            <GroupedRow icon="trash" label={t("agentGroups.delete")} danger onPress={() => remove.ask(group, goBack)} />
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
}

/** The department's month against its budget: the amount to who may set it, a line to anyone else, nothing without one. */
function BudgetRow({ group, onPress }: { group: AgentGroup; onPress?: () => void }) {
  const { t, i18n } = useTranslation();
  const budget = groupBudget(t, i18n.language, group);
  const label = t("rightHand.settings.budget");
  if (onPress)
    return budget ? (
      <GroupedRow
        icon="wallet"
        label={label}
        sub={budget.text}
        subLines={0}
        below={<BudgetBar {...budget} />}
        chevron
        onPress={onPress}
      />
    ) : (
      <GroupedRow icon="wallet" label={t("team.sectors.setBudget")} chevron onPress={onPress} />
    );
  return budget ? (
    <GroupedRow
      icon="wallet"
      label={label}
      hint={{ name: t("common.about", { label }), text: t("team.sectors.budgetHelp") }}
      status={budget.text}
      subLines={2}
      below={<BudgetBar {...budget} />}
    />
  ) : null;
}

/** A department's monthly budget, empty for none. */
function BudgetForm({
  title,
  saved,
  save,
}: {
  title: string;
  saved: number | null;
  save: (amount: number | null) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState(saved === null ? "" : amountText(i18n.language, saved));
  const [busy, setBusy] = useState(false);
  const { amount, invalid } = readBudget(text, i18n.language);
  // A saved 0 left as it is is no mistake.
  const wrong = invalid && amount !== saved;
  return (
    <>
      <SheetTitle title={title} />
      <Locked when={busy}>
        <BudgetField value={text} onChangeText={setText} label={title} autoFocus />
        <GroupedFooter wrong={wrong}>
          {(wrong && amountProblem(t, i18n.language, text)) || t("team.sectors.budgetHelp")}
        </GroupedFooter>
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={busy}
          disabled={wrong}
          onPress={() => {
            setBusy(true);
            void save(amount).finally(() => setBusy(false));
          }}
        />
      </SheetFoot>
    </>
  );
}
