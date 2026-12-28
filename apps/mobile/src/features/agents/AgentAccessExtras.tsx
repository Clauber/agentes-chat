import {
  type Agent,
  keys,
  refusesComputer,
  routinesQuery,
  useAgentDatabases,
  useAgentGroupAction,
  useAgentGroups,
  useAgentSkills,
  useApi,
  useChannels,
  useComputer,
  useDatabases,
  useDesktopStatus,
  useDms,
  useMachines,
  useModelLabel,
} from "@agenteschat/client";
import { groupOf, NO_GROUP } from "@agenteschat/client/lib/agent-groups";
import { managesAgent, seesDetails } from "@agenteschat/client/lib/audience";
import { computerName, computerNameOf } from "@agenteschat/client/lib/computer";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import {
  GroupedHeader,
  GroupedList,
  GroupedRow,
  type GroupedRowProps,
  ProviderLogo,
  SkeletonList,
  useToast,
} from "@/ui";
import { openAgentAi } from "../ai/AgentAiScreen";
import { openComputer } from "../computer/open";
import { usePickComputer } from "../computer/usePickComputer";
import { useFailed } from "../routines/hooks";
import { nextLabel } from "../routines/rule";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { changesAgentAi } from "../shared/owner";
import { pickOne } from "../shared/PickerSheet";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { ArchiveAgentSheet } from "./ArchiveAgentSheet";
import { agentRoutinesSplit, agentSkillsSplit, isRefused } from "./sections";
import { useAgentThinks } from "./useAgentThinks";
import { openAgentView } from "./view-link";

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

export function useAgentChannelsQuery(agentId: string, enabled = true) {
  const api = useApi();
  const orgId = useOrgId();
  return useQuery({
    queryKey: keys.agentChannels(orgId, agentId),
    queryFn: () => api.agents.channels(orgId, agentId),
    enabled: enabled && Boolean(orgId && agentId),
  });
}

export function useAgentChannelsRowProps(agent: Agent): GroupedRowProps | null {
  const { t } = useTranslation();
  const rightHand = isRightHand(agent);
  const memberships = useAgentChannelsQuery(agent.id, !rightHand && seesDetails(agent));
  const visible = useVisibleTeamChannels();
  if (rightHand) return null;

  const refused =
    (memberships.isError && isRefused(memberships.error)) || (visible.isError && isRefused(visible.error));
  const channels =
    !refused && visible.ready ? (memberships.data ?? []).filter((ch) => visible.visibleIds.has(ch.id)) : [];
  const sub =
    refused || !visible.ready
      ? undefined
      : channels.length > 0
        ? channels.map((ch) => `#${ch.name}`).join(", ")
        : memberships.isSuccess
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
  const orgId = useOrgId();
  const connections = useDatabases(orgId);
  const list = connections.data ?? [];
  const saved = useAgentDatabases(orgId, agent.id, connections.isSuccess && list.length > 0);

  if (connections.isError) {
    if (isRefused(connections.error)) return null;
    return (
      <>
        <GroupedHeader>{t("database.rule.databases")}</GroupedHeader>
        <LoadFailed error={connections.error} onRetry={() => void connections.refetch()} />
      </>
    );
  }

  if ((connections.isLoading && !connections.data) || list.length === 0) return null;

  if (saved.isError) {
    if (isRefused(saved.error)) return null;
    return (
      <>
        <GroupedHeader>{t("database.rule.databases")}</GroupedHeader>
        <LoadFailed error={saved.error} onRetry={() => void saved.refetch()} />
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

  return (
    <>
      <GroupedHeader>{t("database.rule.databases")}</GroupedHeader>
      <GroupedList>
        {list.map((connection) => {
          const existing = grantsReady ? (saved.data.find((d) => d.connectionId === connection.id) ?? null) : null;
          const level = existing?.level === "read" ? "read" : "none";
          return (
            <GroupedRow
              key={connection.id}
              icon="server"
              label={connection.label}
              labelLines={0}
              {...(grantsReady ? { value: t(`access.level.${level}`) } : {})}
            />
          );
        })}
      </GroupedList>
    </>
  );
}

export function AgentArchiveRow({ agent, onDone }: { agent: Agent; onDone?: () => void }) {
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
            sheet.open(
              <ArchiveAgentSheet
                agent={{ id: agent.id, name: agent.name }}
                onDone={() => sheet.close(() => onDone?.())}
              />,
            )
          }
        />
      </GroupedList>
    </>
  );
}

export type AgentSectionRowItem = GroupedRowProps & { key: string };

export function useAgentProfileSectionRows(agent: Agent): AgentSectionRowItem[] {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const rightHand = isRightHand(agent);
  const canRead = Boolean(seesDetails(agent) && orgId);
  const routines = useQuery({ ...routinesQuery(api, orgId), enabled: canRead });
  const skills = useAgentSkills(orgId, agent.id, canRead);
  const channelsRow = useAgentChannelsRowProps(agent);

  const split = useMemo(() => agentRoutinesSplit(routines.data, agent.id), [routines.data, agent.id]);
  const skillsSplit = useMemo(() => agentSkillsSplit(skills.data), [skills.data]);

  const routinesRefused = routines.isError && isRefused(routines.error);
  const skillsRefused = skills.isError && isRefused(skills.error);
  const routinesVisible = canRead && !routinesRefused;
  const activeAndPaused = routinesVisible ? split.active.length + split.paused.length : 0;
  const nextRunSub =
    routinesVisible && split.nextRun
      ? t("agentPage.overview.nextRun", { when: nextLabel(i18n.language, split.nextRun.at, split.nextRun.zone) })
      : undefined;

  return [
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
      ...(canRead && skills.isSuccess && !skillsRefused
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
    ...(!rightHand && channelsRow ? [{ key: "channels", ...channelsRow }] : []),
  ];
}

export function AgentEditSectionRows({ agent, emailRow }: { agent: Agent; emailRow: GroupedRowProps | null }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const meId = useMeId();
  const modelLabel = useModelLabel();
  const channelsRow = useAgentChannelsRowProps(agent);
  const computerRow = useAgentComputerRowProps(agent);
  const rightHand = isRightHand(agent);
  const canChangeAi = !rightHand && changesAgentAi(dir.memberById, meId, agent);
  const thinks = useAgentThinks(agent);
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
            {...(thinks.mark ? { logo: <ProviderLogo id={thinks.mark} size="row" /> } : { icon: "sparkle" as const })}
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
