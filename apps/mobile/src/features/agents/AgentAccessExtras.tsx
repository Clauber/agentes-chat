import {
  type Agent,
  refusesComputer,
  routinesQuery,
  useAgentDatabases,
  useAgentDetail,
  useAgentGroupAction,
  useAgentGroups,
  useAgentSkills,
  useAiStatus,
  useApi,
  useChannels,
  useComputer,
  useDatabases,
  useDesktopStatus,
  useDms,
  useMachines,
  useModelLabel,
  useModels,
  useSetAgentDatabase,
  useUpdateAgent,
} from "@agenteschat/client";
import { groupOf, NO_GROUP } from "@agenteschat/client/lib/agent-groups";
import { ownerPatchOf, ownerRoles, ownerValueOf, roleOwnerValue } from "@agenteschat/client/lib/agent-owner";
import { managesAgent, seesDetails } from "@agenteschat/client/lib/audience";
import { agentThinks } from "@agenteschat/client/lib/brain";
import { computerName, computerNameOf } from "@agenteschat/client/lib/computer";
import { defaultDatabasePolicy } from "@agenteschat/client/lib/databases";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  EmptyState,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type GroupedRowProps,
  ProviderLogo,
  RoleMark,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { openAgentAi } from "../ai/AgentAiScreen";
import { openComputer } from "../computer/AgentComputerRow";
import { usePickComputer } from "../computer/usePickComputer";
import { useFailed } from "../routines/hooks";
import { nextLabel } from "../routines/rule";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, useOrgId, useOwnerRoles } from "../shared/hooks";
import { changesAgentAi, ownerNameIn, ownerRoleOf } from "../shared/owner";
import { pickOne } from "../shared/PickerSheet";
import { PushedHeader, successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { openAgentEmail, useCopyAddress } from "./AgentEmailScreen";
import { ArchiveAgentSheet } from "./ArchiveAgentSheet";
import { plainRole } from "./logic";
import { type AgentSectionView, agentEmailMode, agentRoutinesSplit, agentSkillsSplit, isRefused } from "./sections";

const NO_OWNER = "__none__";

export const openAgentView = (id: string, view: AgentSectionView) =>
  router.push({ pathname: "/agent-view/[id]", params: { id, v: view } });

export function useAgentEmailRow(agent: Agent | undefined): GroupedRowProps | null {
  const { t } = useTranslation();
  const copy = useCopyAddress();
  const mode = agentEmailMode(agent);
  if (mode === "hidden" || !agent?.email) return null;
  const { address, state } = agent.email;
  const works = state === "on";
  return {
    icon: "mail",
    label: t("agentPage.tabs.email"),
    sub: works ? address : t(`agentEmail.state.${state}`),
    subLines: 0,
    ...(works ? { buttons: [{ icon: "copy", label: t("agentEmail.copy"), onPress: () => copy(address) }] } : {}),
    ...(mode === "manage" ? { chevron: true, onPress: () => openAgentEmail(agent.id) } : {}),
  };
}

export function AgentOwnerRow({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useFailed();
  const allRoles = useOwnerRoles();
  const update = useUpdateAgent(orgId, agent.id);
  const rightHand = isRightHand(agent);
  const editable = managesAgent(agent) && !rightHand;
  const ownerRole = ownerRoleOf(agent, allRoles);
  const owner = ownerNameIn(agent, dir.memberById, allRoles);
  const currentValue = ownerValueOf(agent, NO_OWNER);

  const pick = () => {
    const assignableRoles = ownerRoles(allRoles ?? []);
    const members = [...dir.memberById.values()];
    void pickOne({
      title: t("newAgent.owner"),
      value: currentValue,
      options: [
        ...assignableRoles.map((r) => ({
          key: roleOwnerValue(r.id),
          label: r.name,
          leading: { kind: "node" as const, node: <RoleMark color={r.color} icon={r.icon} size={24} /> },
        })),
        ...members.map((m) => ({
          key: m.userId,
          label: m.name,
          leading: { kind: "person" as const, userId: m.userId },
        })),
        {
          key: NO_OWNER,
          label: t("newAgent.noOwnerOption"),
          leading: { kind: "icon" as const, name: "shield" as const },
        },
      ],
    }).then((picked) => {
      if (picked === null || picked === currentValue) return;
      update.mutate(ownerPatchOf(picked, NO_OWNER), {
        onSuccess: () => {
          successHaptic();
          toast({ title: t("mobile.agentEdit.saved"), agentId: agent.id });
        },
        onError: failed,
      });
    });
  };

  return (
    <GroupedRow
      {...(ownerRole
        ? { leading: <RoleMark color={ownerRole.color} icon={ownerRole.icon} size={22} /> }
        : { icon: "person" as const })}
      label={t("mobile.agent.responsible")}
      value={owner ?? t("newAgent.noOwnerOption")}
      {...(editable ? { menu: true, disabled: update.isPending, onPress: pick } : {})}
    />
  );
}

export function AgentGroupRow({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const groups = useAgentGroups(orgId);
  const move = useAgentGroupAction(orgId);
  const list = groups.data ?? [];
  if (isRightHand(agent) || list.length === 0) return null;

  const current = groupOf(list, agent.id);
  const currentValue = current?.id ?? NO_GROUP;
  const editable = managesAgent(agent);

  const pick = () => {
    void pickOne({
      title: t("agentPage.fields.group"),
      value: currentValue,
      options: [
        ...list.map((g) => ({
          key: g.id,
          label: g.name,
          leading: { kind: "icon" as const, name: "apps" as const },
        })),
        { key: NO_GROUP, label: t("agentGroups.none"), leading: { kind: "icon" as const, name: "x" as const } },
      ],
    }).then((picked) => {
      if (picked === null || picked === currentValue) return;
      move.mutate(
        { type: "move", agentId: agent.id, groupId: picked === NO_GROUP ? null : picked },
        {
          onSuccess: () => {
            successHaptic();
            toast({ title: t("mobile.agentEdit.saved"), agentId: agent.id });
          },
          onError: failed,
        },
      );
    });
  };

  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="apps"
          label={t("agentPage.fields.group")}
          value={current?.name ?? t("agentGroups.none")}
          {...(editable ? { menu: true, disabled: move.isPending, onPress: pick } : {})}
        />
      </GroupedList>
    </>
  );
}

export function useAgentComputerRowProps(agent: Agent): GroupedRowProps | null {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const rightHand = isRightHand(agent);
  const personal = isPersonal(org);
  const pickComputer = usePickComputer(agent.id);
  const computer = useComputer(orgId, agent.id, !rightHand && seesDetails(agent));
  const machines = useMachines(orgId);
  const desktop = useDesktopStatus(orgId, agent.id, { poll: false });
  if (rightHand) return null;

  const target = computer.data?.target;
  const machine = machines.data?.find((m) => m.agents.some((a) => a.id === agent.id)) ?? null;
  const value =
    target?.kind === "machine"
      ? computerNameOf(t, org?.name ?? "", target.name, personal)
      : machine
        ? computerName(t, org?.name ?? "", machine, personal)
        : t("agentPage.none");

  const canWatch = !refusesComputer(desktop);
  return {
    icon: "laptop",
    label: t("agentPage.settings.computer"),
    value,
    ...(pickComputer
      ? { menu: true, onPress: pickComputer }
      : canWatch
        ? { chevron: true, onPress: () => openComputer(agent.id) }
        : {}),
  };
}

export function useVisibleTeamChannels() {
  const orgId = useOrgId();
  const channels = useChannels(orgId);
  const dms = useDms(orgId);
  const list = useMemo(() => {
    const dmIds = new Set((dms.data ?? []).map((d) => d.channelId));
    return (channels.data ?? []).filter((ch) => !dmIds.has(ch.id));
  }, [channels.data, dms.data]);
  const visibleIds = useMemo(() => new Set(list.map((ch) => ch.id)), [list]);
  const isError = channels.isError || dms.isError;
  const error = channels.error ?? dms.error;
  const ready = channels.isSuccess && !dms.isPending && !dms.isError;
  const refetch = () => Promise.all([channels.refetch(), dms.refetch()]);
  return { list, visibleIds, ready, isError, error, refetch };
}

export function useAgentChannelsRowProps(agent: Agent): GroupedRowProps | null {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const rightHand = isRightHand(agent);
  const detail = useAgentDetail(orgId, agent.id);
  const visible = useVisibleTeamChannels();
  if (rightHand) return null;

  const refused = (detail.isError && isRefused(detail.error)) || (visible.isError && isRefused(visible.error));
  const channels =
    !refused && visible.ready ? (detail.data?.channels ?? []).filter((ch) => visible.visibleIds.has(ch.id)) : [];
  const sub =
    refused || !visible.ready
      ? undefined
      : channels.length > 0
        ? channels.map((ch) => `#${ch.name}`).join(", ")
        : detail.isSuccess
          ? t("agentPage.none")
          : undefined;
  return {
    icon: "hash",
    label: t("newAgent.channels"),
    ...(sub ? { sub, subLines: 2 } : {}),
    chevron: true,
    onPress: () => openAgentView(agent.id, "channels"),
  };
}

export function AgentDatabasesRows({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const connections = useDatabases(orgId);
  const list = connections.data ?? [];
  const saved = useAgentDatabases(orgId, agent.id, list.length > 0);
  const setDb = useSetAgentDatabase(orgId);
  const [savingId, setSavingId] = useState<string | null>(null);
  const editable = managesAgent(agent);

  if (list.length === 0) return null;

  if (saved.isError && isRefused(saved.error)) return null;

  if (saved.isError && !saved.data) {
    return (
      <>
        <GroupedHeader>{t("database.rule.databases")}</GroupedHeader>
        <LoadFailed onRetry={() => void saved.refetch()} />
      </>
    );
  }

  if (saved.isLoading && !saved.data) {
    return (
      <>
        <GroupedHeader>{t("database.rule.databases")}</GroupedHeader>
        <SkeletonList rows={Math.min(list.length, 3)} />
      </>
    );
  }

  const grantsReady = saved.isSuccess && Array.isArray(saved.data);
  const busy = setDb.isPending || savingId !== null;

  return (
    <>
      <GroupedHeader>{t("database.rule.databases")}</GroupedHeader>
      <GroupedList>
        {list.map((connection) => {
          const existing = grantsReady ? (saved.data.find((d) => d.connectionId === connection.id) ?? null) : null;
          const level = existing?.level === "read" ? "read" : "none";
          const pick = () => {
            if (!grantsReady || busy) return;
            void pickOne({
              title: connection.label,
              value: level,
              options: [
                {
                  key: "read",
                  label: t("access.level.read"),
                  leading: { kind: "icon" as const, name: "eye" as const },
                },
                {
                  key: "none",
                  label: t("access.level.none"),
                  leading: { kind: "icon" as const, name: "eyeoff" as const },
                },
              ],
            }).then(async (picked) => {
              if ((picked !== "read" && picked !== "none") || picked === level) return;
              setSavingId(connection.id);
              try {
                const latest = await api.databases.agent(orgId, agent.id);
                const latestRow = latest.find((d) => d.connectionId === connection.id) ?? null;
                const latestLevel = latestRow?.level === "read" ? "read" : "none";
                if (latestLevel === picked) return;
                await setDb.mutateAsync({
                  agentId: agent.id,
                  connectionId: connection.id,
                  input: {
                    level: picked,
                    policy: latestRow?.policy ?? existing?.policy ?? defaultDatabasePolicy(connection),
                  },
                });
                successHaptic();
                toast({ title: t("database.agent.saved", { name: agent.name }), agentId: agent.id });
              } catch (e) {
                failed(e);
              } finally {
                setSavingId(null);
              }
            });
          };
          return (
            <GroupedRow
              key={connection.id}
              icon="server"
              label={connection.label}
              labelLines={0}
              {...(grantsReady ? { value: t(`access.level.${level}`) } : {})}
              {...(editable && grantsReady ? { menu: true, disabled: busy, onPress: pick } : {})}
            />
          );
        })}
      </GroupedList>
    </>
  );
}

export function AgentArchiveRow({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  if (!managesAgent(agent) || isRightHand(agent)) return null;
  const g = agentGrammar(agent.name);
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          icon="archive"
          label={t("agentPage.archive.action", g)}
          sub={t("agentPage.archive.help")}
          subLines={0}
          chevron
          onPress={() =>
            sheet.open(<ArchiveAgentSheet agent={{ id: agent.id, name: agent.name }} onDone={() => sheet.close()} />)
          }
        />
      </GroupedList>
    </>
  );
}

export type AgentSectionRowItem = GroupedRowProps & { key: string };

export function useAgentProfileSectionRows(
  agent: Agent | undefined,
  options: { includeInstructions?: boolean } = {},
): AgentSectionRowItem[] {
  const { includeInstructions = true } = options;
  const { t, i18n } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const canRead = Boolean(agent && seesDetails(agent) && orgId);
  const routines = useQuery({ ...routinesQuery(api, orgId), enabled: canRead });
  const skills = useAgentSkills(orgId, agent?.id ?? "", canRead && Boolean(agent?.id));

  const split = useMemo(() => (agent ? agentRoutinesSplit(routines.data, agent.id) : null), [routines.data, agent]);
  const skillsSplit = useMemo(() => agentSkillsSplit(skills.data), [skills.data]);

  if (!agent) return [];
  const routinesRefused = routines.isError && isRefused(routines.error);
  const skillsRefused = skills.isError && isRefused(skills.error);
  const activeAndPaused = !routinesRefused && split ? split.active.length + split.paused.length : 0;
  const nextRunSub =
    !routinesRefused && split?.nextRun
      ? t("agentPage.overview.nextRun", { when: nextLabel(i18n.language, split.nextRun.at, split.nextRun.zone) })
      : undefined;
  const excerpt = plainRole(agent.instructions);

  return [
    ...(includeInstructions
      ? [
          {
            key: "instructions",
            icon: "doc" as const,
            label: t("agentPage.tabs.instructions"),
            sub: excerpt || t("agentPage.none"),
            subLines: 2,
            chevron: true,
            onPress: () => openAgentView(agent.id, "instructions"),
          },
        ]
      : []),
    {
      key: "routines",
      icon: "clock",
      label: t("routines.title"),
      ...(activeAndPaused > 0 ? { value: String(activeAndPaused), figure: true } : {}),
      ...(nextRunSub ? { sub: nextRunSub, subLines: 1 } : {}),
      chevron: true,
      onPress: () => openAgentView(agent.id, "routines"),
    },
    {
      key: "skills",
      icon: "book",
      label: t("agentPage.tabs.skills"),
      ...(skills.isSuccess && !skillsRefused
        ? { value: t("agentPage.skillsOn", { count: skillsSplit.enabledCount }) }
        : {}),
      chevron: true,
      onPress: () => openAgentView(agent.id, "skills"),
    },
    {
      key: "files",
      icon: "drive",
      label: t("agentPage.tabs.files"),
      chevron: true,
      onPress: () => openAgentView(agent.id, "files"),
    },
  ];
}

export function AgentEditSectionRows({ agent, emailRow }: { agent: Agent; emailRow: GroupedRowProps | null }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const meId = useMeId();
  const models = useModels();
  const aiStatus = useAiStatus(orgId);
  const modelLabel = useModelLabel();
  const channelsRow = useAgentChannelsRowProps(agent);
  const computerRow = useAgentComputerRowProps(agent);
  const rightHand = isRightHand(agent);
  const canChangeAi = !rightHand && changesAgentAi(dir.memberById, meId, agent);
  const thinks = agentThinks(t, agent, {
    agents: dir.agents,
    models: models.data?.models ?? [],
    ...(aiStatus.data ? { status: aiStatus.data } : {}),
  });
  const thinksText = thinks.text || modelLabel(agent.model) || agent.model;

  return (
    <>
      <GroupedHeader>{t("common.details")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          key="routines"
          icon="clock"
          label={t("routines.title")}
          chevron
          onPress={() => openAgentView(agent.id, "routines")}
        />
        <GroupedRow
          key="skills"
          icon="book"
          label={t("agentPage.tabs.skills")}
          chevron
          onPress={() => openAgentView(agent.id, "skills")}
        />
        <GroupedRow
          key="files"
          icon="drive"
          label={t("agentPage.tabs.files")}
          chevron
          onPress={() => openAgentView(agent.id, "files")}
        />
        <GroupedRow
          key="access"
          icon="key"
          label={t("agentPage.tabs.access")}
          chevron
          onPress={() => openAgentView(agent.id, "access")}
        />
        {!rightHand ? (
          <GroupedRow
            key="thinks"
            {...(thinks.mark
              ? { leading: <ProviderLogo id={thinks.mark} size="row" /> }
              : { icon: "sparkle" as const })}
            label={t("mobile.intentAgents.thinks")}
            sub={thinksText}
            subLines={0}
            {...(canChangeAi ? { chevron: true, onPress: () => openAgentAi(agent.id) } : {})}
          />
        ) : null}
        {channelsRow ? <GroupedRow key="channels" {...channelsRow} /> : null}
        {computerRow ? <GroupedRow key="computer" {...computerRow} /> : null}
        {emailRow ? <GroupedRow key="email" {...emailRow} /> : null}
      </GroupedList>
    </>
  );
}

export function AgentGateScreen({
  title,
  icon,
  message,
  bg,
}: {
  title: string;
  icon: "agent" | "lock";
  message: string;
  bg: string;
}) {
  return (
    <View style={[styles.screen, { backgroundColor: bg }]}>
      <PushedHeader title={title} solid={false} />
      <EmptyState size="page" icon={icon} title={message} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
});
