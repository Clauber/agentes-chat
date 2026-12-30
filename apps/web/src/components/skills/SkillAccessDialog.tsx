import type { Skill, SkillAccess, SkillLevel } from "@agenteschat/client";
import { useRoles, useSetSkillAccess, useSkillSettings } from "@agenteschat/client";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import {
  agentsSkillLevel,
  firstSkillLevel,
  type SkillApprover,
  type SkillSubject,
  skillAccessPatch,
  skillApproverOf,
  skillLevelOf,
  skillLevelsFor,
  withSkillApprover,
  withSkillLevel,
} from "@agenteschat/client/lib/skill-changes";
import {
  type AccessBase,
  AccessDialog,
  type AccessLevel,
  type AccessSubject,
  Field,
  Icon,
  type IconName,
  RoleMark,
  Select,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { PersonFace, skillTitle, useSkillNames } from "./common";

type Level = SkillLevel | "none" | "owner" | "approves";
type Draft = SkillAccess & { responsibleUserId?: string | null };

const NOBODY = { userIds: [], roleIds: [] };
/** What an older server leaves out: everyone edits it, as before there were levels. */
const OPEN: SkillAccess = {
  everyone: "edit",
  editors: NOBODY,
  suggesters: NOBODY,
  users: NOBODY,
  agents: null,
  approverAgentId: null,
  approverRoleId: null,
};

export const Glyph = ({ icon }: { icon: IconName }) => (
  <span className="sk-glyph" aria-hidden="true">
    <Icon name={icon} size={16} />
  </span>
);

/** Who approves as one value of the select: `r:` or `a:` before the id, or "" for the person responsible. */
const approverValue = (by: SkillApprover) => (by ? `${by.kind === "role" ? "r" : "a"}:${by.id}` : "");
const approverFrom = (value: string): SkillApprover =>
  value ? { kind: value.startsWith("r:") ? "role" : "agent", id: value.slice(2) } : null;

const subjectOf = (id: string): SkillSubject => ({ kind: id.startsWith("r:") ? "role" : "person", id: id.slice(2) });

/**
 * "Acessos": who answers for a skill, what everyone, the agents that have it and each person or role added may do with
 * it, and who approves what waits. Whoever doesn't manage it reads the same list.
 */
export function SkillAccessDialog({
  skill: s,
  readOnly,
  onClose,
}: {
  skill: Pick<Skill, "id" | "name" | "title" | "access" | "responsibleUserId">;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const roles = useRoles(org.id);
  const names = useSkillNames();
  const toast = useToast();
  const settings = useSkillSettings(org.id, true);
  const save = useSetSkillAccess(org.id, s.id);
  // As it was opened: what someone else changes meanwhile is theirs, never sent back as a change of this one.
  const [was] = useState<Draft>(() => ({ ...(s.access ?? OPEN), responsibleUserId: s.responsibleUserId ?? null }));
  const [draft, setDraft] = useState(was);
  const owner = draft.responsibleUserId ?? null;
  const approver = skillApproverOf(draft);
  const cargos = sortRoles((roles.data?.roles ?? []).filter((r) => !isEveryone(r)));
  const approverRole = approver?.kind === "role" ? cargos.find((r) => r.id === approver.id) : undefined;
  const approves = approver?.kind === "agent" ? names.agent(approver.id) : approverRole?.name;
  const level = (value: Level): AccessLevel<Level> => ({ value, label: t(`skills.access.level.${value}`) });
  const said = (id: string) => `${names.person(id)}${id === names.me ? t("common.youSuffix") : ""}`;
  const levelOf = (x: AccessSubject): Level | undefined => {
    const l = skillLevelOf(draft, subjectOf(x.id));
    // To see it is one of a person's own levels only while it isn't everyone's to see.
    return l === "use" && draft.everyone !== "none" ? undefined : l;
  };
  const base: AccessBase<Level>[] = [
    {
      id: "owner",
      name: owner ? said(owner) : t("skills.access.managers"),
      lead: owner ? <PersonFace id={owner} /> : <Glyph icon="shield" />,
      level: "owner",
      levels: [level("owner")],
      onChange: () => {},
    },
    {
      id: "everyone",
      name: t("skills.access.everyone"),
      lead: <Glyph icon="members" />,
      level: draft.everyone,
      levels: (["edit", "suggest", "use", "none"] as const).map(level),
      onChange: (l) => setDraft((d) => ({ ...d, everyone: l as SkillAccess["everyone"] })),
    },
    {
      id: "agents",
      name: t("skills.access.agents"),
      lead: <Glyph icon="agent" />,
      level: agentsSkillLevel(draft, settings.data?.agentsImprove),
      levels: (["edit", "suggest", "use"] as const).map(level),
      onChange: (l) => setDraft((d) => ({ ...d, agents: l as SkillLevel })),
    },
    ...(readOnly && approver && approves
      ? [
          {
            id: "approver",
            name: approves,
            lead: approverRole ? (
              <RoleMark color={approverRole.color} icon={approverRole.icon} size={24} />
            ) : (
              <AgentAvatar agentId={approver.id} name={approves} size="sm" />
            ),
            level: "approves" as const,
            levels: [level("approves")],
            onChange: () => {},
          },
        ]
      : []),
  ];
  const subjects: AccessSubject[] = [
    ...dir.members
      .filter((m) => m.userId !== owner)
      .map((m) => ({
        id: `u:${m.userId}`,
        name: said(m.userId),
        detail: m.email,
        group: t("skills.access.people"),
        lead: <PersonFace id={m.userId} />,
      })),
    ...cargos.map((r) => ({
      id: `r:${r.id}`,
      name: r.name,
      detail: t("skills.access.roleDetail", { count: r.people }),
      group: t("skills.access.roles"),
      lead: <RoleMark color={r.color} icon={r.icon} size={24} />,
    })),
  ];
  /** Passed on: whoever answered for it still edits it. */
  const passTo = (userId: string) =>
    setDraft((d) => {
      const rest = withSkillLevel(d, { kind: "person", id: userId }, null);
      const kept = d.responsibleUserId
        ? withSkillLevel(rest, { kind: "person", id: d.responsibleUserId }, "edit")
        : rest;
      return { ...kept, responsibleUserId: userId };
    });
  const submit = () => {
    const patch = skillAccessPatch(was, draft);
    if (Object.keys(patch).length === 0) return onClose();
    save.mutate(patch, {
      onSuccess: () => {
        toast.show(
          patch.responsibleUserId
            ? t("skills.access.passed", { name: names.person(patch.responsibleUserId), skill: skillTitle(s) })
            : t("skills.access.saved"),
        );
        onClose();
      },
    });
  };
  const decides = approves || (owner && owner !== names.me ? names.person(owner) : null);
  return (
    <AccessDialog<Level>
      title={t("skills.access.dialogTitle", { name: skillTitle(s) })}
      description={
        draft.everyone === "none"
          ? t("skills.access.closed")
          : decides
            ? t("skills.access.edits", { name: decides })
            : t(owner ? "skills.access.editsYou" : "skills.access.editsAny")
      }
      base={base}
      subjects={subjects}
      levelOf={levelOf}
      levelsFor={(x) => [...(x.id.startsWith("u:") ? [level("owner")] : []), ...skillLevelsFor(draft).map(level)]}
      firstLevel={() => firstSkillLevel(draft)}
      onLevelChange={(x, l) =>
        l === "owner"
          ? passTo(x.id.slice(2))
          : setDraft((d) => withSkillLevel(d, subjectOf(x.id), l as SkillLevel | null))
      }
      labels={{
        add: t("skills.access.add"),
        addList: t("skills.access.add"),
        addSearch: t("skills.access.addSearch"),
        removeOf: (name) => t("common.removeName", { name }),
        levelOf: (name) => t("skills.access.levelOf", { name }),
        close: t("common.close"),
        cancel: t("common.cancel"),
        save: t("common.save"),
      }}
      afterList={
        !readOnly && (
          <Field
            label={t("skills.access.approver")}
            id="sk-approver"
            hint={{
              name: t("common.about", { label: t("skills.access.approver") }),
              text: t("skills.access.approverHint"),
            }}
          >
            <Select
              value={approverValue(approver)}
              onValueChange={(value) => setDraft((d) => withSkillApprover(d, approverFrom(value)))}
              options={[
                {
                  value: "",
                  label: owner ? said(owner) : t("skills.access.managers"),
                  leading: owner ? <PersonFace id={owner} size="xs" /> : undefined,
                },
                ...cargos.map((r) => ({
                  value: `r:${r.id}`,
                  label: r.name,
                  group: t("skills.access.roles"),
                  leading: <RoleMark color={r.color} icon={r.icon} size={16} />,
                })),
                ...dir.agents.map((a) => ({
                  value: `a:${a.id}`,
                  label: a.name,
                  group: t("shell.agents"),
                  leading: <AgentAvatar agentId={a.id} name={a.name} size="xs" />,
                })),
                // One that approves and is no longer listed still shows as the choice it is.
                ...(approver && ![...cargos, ...dir.agents].some((x) => x.id === approver.id)
                  ? [{ value: approverValue(approver), label: approves ?? t("channel.unknownPerson") }]
                  : []),
              ]}
            />
          </Field>
        )
      }
      readOnly={readOnly}
      saving={save.isPending}
      onSave={submit}
      onClose={onClose}
    />
  );
}
