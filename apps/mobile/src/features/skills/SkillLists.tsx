import type { Agent, SkillDetail, SkillUse } from "@agenteschat/client";
import { relativeTime } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { type SkillAccessRow, type SkillVersionRow, skillAccessRows } from "@agenteschat/client/lib/skill-changes";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GROUPED_ROW, GroupedHeader, GroupedList, GroupedRow, RoleMark } from "@/ui";
import { router } from "@/ui/navigation";
import { SCREEN_X } from "@/ui/rhythm";
import { chatHref } from "../links/logic";
import { AgentFace, Face } from "../shared/Face";
import { useOwnerRoles } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { Tile } from "../shared/parts";
import { ByFace } from "./ChangeCard";
import { useSkillNames } from "./useSkillNames";

/*
 * Under a skill's text: the agents that know it, who has access and its versions, three lists of one shape.
 */

/** How many rows a list shows before the rest. */
const ROWS = 6;

/** A list under the text; its heading opens the whole of it. */
function SideList({
  title,
  onOpen,
  children,
}: {
  title: string;
  onOpen?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <View style={styles.list}>
      <GroupedHeader onPress={onOpen}>{title}</GroupedHeader>
      <GroupedList>{children}</GroupedList>
    </View>
  );
}

/** The agents that know it, each with how often it used it this week; a press shows its last times, to open where. */
export function SkillAgents({
  s,
  knowers,
  onOpen,
}: {
  s: SkillDetail;
  knowers: readonly Pick<Agent, "id" | "name">[];
  onOpen?: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const place = (u: SkillUse, agent: string) => {
    const who = agentGrammar(agent);
    const where =
      u.channelKind === "channel" && u.channelName
        ? t("skills.one.inChannel", { agent, channel: u.channelName, ...who })
        : u.channelKind === "dm"
          ? t("skills.one.inDm", who)
          : u.channelKind === "task"
            ? t("skills.one.inTask", who)
            : t("skills.one.somewhere", who);
    return `${where} · ${relativeTime(t, i18n.language, u.at)}`;
  };
  const times = async ({ id, name }: Pick<Agent, "id" | "name">) => {
    const uses = (s.uses ?? []).filter((u) => u.agentId === id);
    const picked = await pickOne({
      title: t("skills.one.timesOf", { name }),
      acts: true,
      question: true,
      search: false,
      none: t("skills.one.noTimes"),
      options: uses.map((u, i) => ({
        key: `${i}`,
        label:
          u.channelId && u.messageId
            ? u.excerpt
              ? t("skills.one.quoted", { words: u.excerpt })
              : t("skills.one.openConversation")
            : t("skills.one.usedPrivately"),
        labelLines: 0,
        sub: place(u, name),
        subLines: 0,
        disabled: !(u.channelId && u.messageId),
      })),
    });
    const use = picked === null ? undefined : uses[Number(picked)];
    if (use?.channelId && use.messageId) router.push(chatHref(use.channelId, use.threadId, use.messageId) as never);
  };
  return (
    <SideList title={t("skills.one.agents")} onOpen={onOpen}>
      {knowers.length === 0 ? <GroupedRow icon="agent" label={t("skills.one.nobody")} faint /> : null}
      {knowers.map((a) => {
        const week = s.weekByAgent?.[a.id] ?? 0;
        return (
          <GroupedRow
            key={a.id}
            leading={<AgentFace agentId={a.id} size={GROUPED_ROW.lead} live={false} />}
            label={a.name}
            sub={week > 0 ? t("skills.one.weekTimes", { count: week }) : t("skills.one.notYet")}
            onPress={() => void times(a)}
          />
        );
      })}
    </SideList>
  );
}

/** What leads a line of who has access. */
function AccessLead({ r }: { r: SkillAccessRow }) {
  const role = useOwnerRoles()?.find((x) => r.kind === "role" && x.id === r.id);
  if (role) return <RoleMark color={role.color} icon={role.icon} />;
  if ((r.kind === "person" || r.kind === "agent") && r.id)
    return <Face who={{ type: r.kind, id: r.id }} size={GROUPED_ROW.lead} live={false} />;
  return <Tile icon={r.kind === "managers" ? "shield" : "members"} size={GROUPED_ROW.lead} />;
}

/** Who has access, in the order of the list its heading opens. */
export function SkillAccessList({ s, onOpen }: { s: SkillDetail; onOpen?: (() => void) | undefined }) {
  const { t } = useTranslation();
  const rows = skillAccessRows(t, s, useSkillNames());
  const over = rows.length - ROWS;
  return (
    <SideList title={t("skills.access.title")} onOpen={onOpen}>
      {rows.slice(0, ROWS).map((r) => (
        <GroupedRow
          key={r.key}
          leading={<AccessLead r={r} />}
          label={r.name}
          value={r.level}
          {...(onOpen ? { onPress: onOpen } : {})}
        />
      ))}
      {over > 0 && onOpen ? <GroupedRow label={t("skills.access.more", { count: over })} onPress={onOpen} /> : null}
    </SideList>
  );
}

/** Its versions, the newest first; one opens on what it changed. */
export function SkillVersions({
  rows,
  onOpen,
}: {
  rows: readonly SkillVersionRow[];
  onOpen: (row: SkillVersionRow) => void;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  return (
    <SideList title={t("skills.versions.title")}>
      {(all ? rows : rows.slice(0, ROWS)).map((r) => (
        <GroupedRow
          key={r.id}
          leading={<ByFace by={r.event.by} />}
          label={r.name}
          value={r.end}
          {...(r.readable ? { chevron: true, onPress: () => onOpen(r) } : {})}
        />
      ))}
      {!all && rows.length > ROWS ? (
        <GroupedRow label={t("skills.versions.more")} onPress={() => setAll(true)} />
      ) : null}
    </SideList>
  );
}

const styles = StyleSheet.create({ list: { marginHorizontal: SCREEN_X } });
