import type { SkillAccess, SkillDetail, SkillLevel } from "@agenteschat/client";
import { useRoles, useSetSkillAccess, useSkillSettings } from "@agenteschat/client";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import {
  agentsSkillLevel,
  firstSkillLevel,
  type SkillSubject,
  skillAccessPatch,
  skillApproverOf,
  skillLevelOf,
  skillLevelsFor,
  withSkillApprover,
  withSkillLevel,
} from "@agenteschat/client/lib/skill-changes";
import { skillTitle } from "@agenteschat/client/lib/skills";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  GROUPED_ROW,
  GroupedList,
  GroupedRow,
  Locked,
  RoleMark,
  SheetFoot,
  SheetTitle,
  Text,
  useSheetWay,
  useToast,
} from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { AccessList, type AccessListRow } from "../shared/AccessList";
import { Face } from "../shared/Face";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useOrgId } from "../shared/hooks";
import { type PickOption, pickOne, pickSeveral } from "../shared/PickerSheet";
import { successHaptic, Tile } from "../shared/parts";
import { agentOptions, inGroup, NOBODY, personOptions } from "../shared/pick-options";
import { useSkillNames } from "./useSkillNames";

type Level = SkillLevel | "none" | "owner" | "approves" | "remove";
type Draft = SkillAccess & { responsibleUserId?: string | null };

/** A person or a role as one key: `u:` and `r:` before the id. */
const keyOf = (s: SkillSubject) => `${s.kind === "role" ? "r" : "u"}:${s.id}`;
const subjectOf = (key: string): SkillSubject => ({ kind: key.startsWith("r:") ? "role" : "person", id: key.slice(2) });

/**
 * "Acessos", the web's dialog on the shared `AccessList` (ADR 0348): who answers for a skill, what everyone, the agents
 * that have it and each person or role added may do with it, and who approves what waits. Saved together. Whoever
 * doesn't manage it reads the same list.
 */
export function SkillAccessTray({ s, readOnly }: { s: SkillDetail & { access: SkillAccess }; readOnly: boolean }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { close } = useSheetWay();
  const toast = useToast();
  const failed = useFailed();
  const dir = useDirectory();
  const names = useSkillNames();
  const roles = sortRoles((useRoles(orgId).data?.roles ?? []).filter((r) => !isEveryone(r)));
  const improves = useSkillSettings(orgId, true).data?.agentsImprove;
  const save = useSetSkillAccess(orgId, s.id);
  const [was] = useState<Draft>(() => ({ ...s.access, responsibleUserId: s.responsibleUserId ?? null }));
  const [draft, setDraft] = useState(was);
  const patch = skillAccessPatch(was, draft);
  const dirty = Object.keys(patch).length > 0;
  const leave = useUnsavedGuard(dirty);
  const saved = useHoldWhileBusy(save.isPending);
  const owner = draft.responsibleUserId ?? null;
  const approver = skillApproverOf(draft);
  const approverRole = approver?.kind === "role" ? roles.find((r) => r.id === approver.id) : undefined;
  const approves = approver?.kind === "agent" ? names.agent(approver.id) : approverRole?.name;
  const said = (id: string) => `${names.person(id)}${id === names.me ? t("common.youSuffix") : ""}`;
  const who = (id: string) => <Face who={{ type: "person", id }} size={GROUPED_ROW.lead} live={false} />;
  /** What one was given by name. To see it is a level of one's own only while it isn't everyone's to see. */
  const levelOf = (subject: SkillSubject) => {
    const level = skillLevelOf(draft, subject);
    return level === "use" && draft.everyone !== "none" ? undefined : level;
  };
  /** Passed on: whoever answered for it still edits it. */
  const passTo = (userId: string) =>
    setDraft((d) => {
      const rest = withSkillLevel(d, { kind: "person", id: userId }, null);
      const kept = d.responsibleUserId
        ? withSkillLevel(rest, { kind: "person", id: d.responsibleUserId }, "edit")
        : rest;
      return { ...kept, responsibleUserId: userId };
    });
  const row = (
    key: string,
    leading: AccessListRow<Level>["leading"],
    label: string,
    level: Level,
    levels: Level[],
    onChange: (level: Level) => void = () => {},
  ): AccessListRow<Level> => ({
    key,
    icon: "person",
    leading,
    label,
    level,
    levels: readOnly ? [level] : levels,
    onChange,
  });
  const base = [
    row(
      "owner",
      owner ? who(owner) : <Tile icon="shield" size={GROUPED_ROW.lead} />,
      owner ? said(owner) : t("skills.access.managers"),
      "owner",
      ["owner"],
    ),
    row(
      "everyone",
      <Tile icon="members" size={GROUPED_ROW.lead} />,
      t("skills.access.everyone"),
      draft.everyone,
      ["edit", "suggest", "use", "none"],
      (l) => setDraft((d) => ({ ...d, everyone: l as SkillAccess["everyone"] })),
    ),
    row(
      "agents",
      <Tile icon="agent" size={GROUPED_ROW.lead} />,
      t("skills.access.agents"),
      agentsSkillLevel(draft, improves),
      ["edit", "suggest", "use"],
      (l) => setDraft((d) => ({ ...d, agents: l as SkillLevel })),
    ),
    ...(readOnly && approver && approves
      ? [
          row(
            "approver",
            approverRole ? (
              <RoleMark color={approverRole.color} icon={approverRole.icon} />
            ) : (
              <Face who={{ type: "agent", id: approver.id }} size={GROUPED_ROW.lead} live={false} />
            ),
            approves,
            "approves",
            ["approves"],
          ),
        ]
      : []),
  ];
  const given = (subject: SkillSubject, leading: AccessListRow<Level>["leading"], label: string) => {
    const level = levelOf(subject);
    if (!level) return [];
    const levels = [...(subject.kind === "person" ? (["owner"] as const) : []), ...skillLevelsFor(draft)];
    return [
      row(keyOf(subject), leading, label, level, [...levels, "remove"], (l) =>
        l === "owner"
          ? passTo(subject.id)
          : setDraft((d) => withSkillLevel(d, subject, l === "remove" ? null : (l as SkillLevel))),
      ),
    ];
  };
  const others = [...dir.memberById.values()].filter((m) => m.userId !== owner);
  const people = others.flatMap((m) => given({ kind: "person", id: m.userId }, who(m.userId), said(m.userId)));
  const cargos = roles.flatMap((r) =>
    given({ kind: "role", id: r.id }, <RoleMark color={r.color} icon={r.icon} />, r.name),
  );
  const keyed = (kind: SkillSubject["kind"], options: PickOption[]) =>
    options.map((o) => ({ ...o, key: keyOf({ kind, id: o.key }) }));
  const roleOptions = inGroup(
    t("skills.access.roles"),
    roles.map((r) => ({
      key: keyOf({ kind: "role", id: r.id }),
      label: r.name,
      sub: t("skills.access.roleDetail", { count: r.people }),
      leading: { kind: "node", node: <RoleMark color={r.color} icon={r.icon} /> },
    })),
  );
  const add = () =>
    void pickSeveral({
      title: t("skills.access.add"),
      values: [...people, ...cargos].map((r) => r.key),
      options: [
        ...inGroup(
          t("skills.access.people"),
          keyed(
            "person",
            personOptions(others, (m) => m.email),
          ),
        ),
        ...roleOptions,
      ],
      apply: (keys, before) =>
        setDraft((d) => {
          const out = before.filter((k) => !keys.includes(k));
          const came = keys.filter((k) => !before.includes(k));
          const without = out.reduce((a, k) => withSkillLevel(a, subjectOf(k), null), d);
          return came.reduce((a, k) => withSkillLevel(a, subjectOf(k), firstSkillLevel(a)), without);
        }),
    });
  const chooseApprover = () =>
    void pickOne({
      title: t("skills.access.approver"),
      value: approver ? (approver.kind === "role" ? keyOf(approver as SkillSubject) : approver.id) : NOBODY,
      options: [
        {
          key: NOBODY,
          label: owner ? said(owner) : t("skills.access.managers"),
          leading: owner ? { kind: "person", userId: owner } : { kind: "icon", name: "shield" },
        },
        ...roleOptions,
        ...inGroup(t("shell.agents"), agentOptions(dir.agents)),
      ],
    }).then((key) => {
      if (key === null) return;
      const by = subjectOf(key);
      setDraft((d) =>
        withSkillApprover(
          d,
          key === NOBODY ? null : by.kind === "role" ? { kind: "role", id: by.id } : { kind: "agent", id: key },
        ),
      );
    });
  const submit = () =>
    void save.mutateAsync(patch).then(() => {
      successHaptic();
      toast({
        title: patch.responsibleUserId
          ? t("skills.access.passed", { name: names.person(patch.responsibleUserId), skill: skillTitle(s) })
          : t("skills.access.saved"),
        icon: "check",
      });
      leave();
      saved(close);
    }, failed);
  const decides = approves || (owner && owner !== names.me ? names.person(owner) : null);
  const levelName = (l: Level) => (l === "remove" ? t("skills.remove") : t(`skills.access.level.${l}`));
  return (
    <>
      <SheetTitle title={t("skills.access.title")} subtitle={skillTitle(s)} />
      <Locked when={save.isPending}>
        <Text variant="small" tone="muted">
          {draft.everyone === "none"
            ? t("skills.access.closed")
            : decides
              ? t("skills.access.edits", { name: decides })
              : t(owner ? "skills.access.editsYou" : "skills.access.editsAny")}
        </Text>
        <AccessList levelName={levelName} rows={base} />
        <AccessList title={t("skills.access.people")} levelName={levelName} rows={people} />
        <AccessList title={t("skills.access.roles")} levelName={levelName} rows={cargos} />
        {readOnly ? null : (
          <GroupedList>
            <GroupedRow icon="plus" label={t("skills.access.add")} onPress={add} />
            <GroupedRow
              icon="shield"
              label={t("skills.access.approver")}
              labelLines={0}
              hint={{
                name: t("common.about", { label: t("skills.access.approver") }),
                text: t("skills.access.approverHint"),
              }}
              value={approves || (owner ? said(owner) : t("skills.access.managers"))}
              menu
              onPress={chooseApprover}
            />
          </GroupedList>
        )}
      </Locked>
      {readOnly ? null : (
        <SheetFoot>
          <Button
            variant="primary"
            wide
            label={t("common.save")}
            loading={save.isPending}
            disabled={!save.isPending && !dirty}
            onPress={submit}
          />
        </SheetFoot>
      )}
    </>
  );
}
