import type { AppAudience, ConnectionAudience, OrgRole, Person } from "@agenteschat/client";
import { useAppAudiences, usePeople, useRoles, useSetAppAudience } from "@agenteschat/client";
import {
  type AudienceSubject,
  audienceText,
  inAudience,
  sameAudience,
  withEveryone,
  withInAudience,
} from "@agenteschat/client/lib/app-audience";
import { can } from "@agenteschat/client/lib/permissions";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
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
import { useMeId, useOrgId } from "../shared/hooks";
import { pickSeveral } from "../shared/PickerSheet";
import { successHaptic, Tile } from "../shared/parts";
import { inGroup } from "../shared/pick-options";
import { useSheet } from "../shared/SheetHost";

/**
 * Who each team app is for (ADR 0350), with the names it is read by. Only who manages connectors reads it; `apps` stays
 * empty for anyone else, and with a server that has no lists.
 */
export function useAudiences() {
  const orgId = useOrgId();
  const apps = useAppAudiences(orgId, can(useOrg().org, "manage_connectors"));
  const roles = useRoles(orgId);
  const people = usePeople(orgId);
  const loading = apps.isLoading || roles.isLoading || people.isLoading;
  return { loading, apps: apps.data ?? [], roles: roles.data?.roles ?? [], people: people.data ?? [] };
}

/**
 * "Pessoas com acesso", a row of an app's screen and of connecting's last step: everyone, or some cargos and people. Its
 * tray opens over the screen (`SheetHostProvider`).
 */
export function AudienceRow({ id }: { id: string }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const { loading, apps, roles, people } = useAudiences();
  const app = apps.find((a) => a.id === id);
  if (loading || !app) return null;
  return (
    <GroupedRow
      label={t("connectors.audience.people")}
      value={audienceText(t, app.audience, roles, people)}
      chevron
      onPress={() => sheet.open(<AppAudienceTray app={app} roles={roles} people={people} />)}
    />
  );
}

type Level = "all" | "some" | "remove";

const keyOf = (s: AudienceSubject) => `${s.kind === "role" ? "r" : "u"}:${s.id}`;
const subjectOf = (key: string): AudienceSubject => ({
  kind: key.startsWith("r:") ? "role" : "person",
  id: key.slice(2),
});

/** "Quem pode usar {{app}}": everyone, or the cargos and the people on the list. Saved together. */
function AppAudienceTray({ app, roles, people }: { app: AppAudience; roles: OrgRole[]; people: Person[] }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const me = useMeId();
  const { close } = useSheetWay();
  const toast = useToast();
  const failed = useFailed();
  const save = useSetAppAudience(orgId);
  const cargos = sortRoles(roles.filter((r) => !isEveryone(r)));
  // A cargo deleted or a person gone since is no longer on the list, and saving takes them out for good.
  const [was] = useState<ConnectionAudience>(() => ({
    everyone: app.audience.everyone,
    roleIds: app.audience.roleIds.filter((id) => cargos.some((r) => r.id === id)),
    userIds: app.audience.userIds.filter((id) => people.some((p) => p.userId === id)),
  }));
  const [draft, setDraft] = useState(was);
  const dirty = !sameAudience(was, draft);
  const leave = useUnsavedGuard(dirty);
  const saved = useHoldWhileBusy(save.isPending);
  const said = (p: Person) => `${p.name}${p.userId === me ? t("common.youSuffix") : ""}`;
  const face = (p: Person) => <Face who={{ type: "person", id: p.userId }} size={GROUPED_ROW.lead} live={false} />;
  const subjects = [
    ...cargos.map((r) => ({
      key: keyOf({ kind: "role", id: r.id }),
      label: r.name,
      sub: t("skills.access.roleDetail", { count: r.people }),
      leading: <RoleMark color={r.color} icon={r.icon} />,
    })),
    ...people.map((p) => ({
      key: keyOf({ kind: "person", id: p.userId }),
      label: said(p),
      sub: p.email,
      leading: face(p),
    })),
  ];
  const listed = subjects.filter((s) => inAudience(draft, subjectOf(s.key)));
  const base: AccessListRow<Level> = {
    key: "everyone",
    icon: "members",
    leading: <Tile icon="members" size={GROUPED_ROW.lead} />,
    label: t("connectors.audience.people"),
    level: draft.everyone ? "all" : "some",
    levels: ["all", "some"],
    onChange: (l) => setDraft((d) => withEveryone(d, l === "all", me)),
  };
  const rows = listed.map(
    (s): AccessListRow<Level> => ({
      key: s.key,
      icon: "person",
      leading: s.leading,
      label: s.label,
      level: "some",
      levels: ["some", "remove"],
      action: t("rolesPage.remove"),
      onChange: () => setDraft((d) => withInAudience(d, subjectOf(s.key), false)),
    }),
  );
  const options = (kind: AudienceSubject["kind"]) =>
    subjects
      .filter((s) => subjectOf(s.key).kind === kind)
      .map(({ leading, ...s }) => ({ ...s, leading: { kind: "node" as const, node: leading } }));
  const add = () =>
    void pickSeveral({
      title: t("skills.access.add"),
      values: listed.map((s) => s.key),
      options: [
        ...inGroup(t("skills.access.roles"), options("role")),
        ...inGroup(t("skills.access.people"), options("person")),
      ],
      apply: (keys) =>
        setDraft((d) => subjects.reduce((a, s) => withInAudience(a, subjectOf(s.key), keys.includes(s.key)), d)),
    });
  const submit = () =>
    void save.mutateAsync({ id: app.id, audience: draft }).then(() => {
      successHaptic();
      toast({ title: t("connectors.audience.saved", { name: app.label }), icon: "check" });
      leave();
      saved(close);
    }, failed);
  const levelName = (l: Level) => (l === "remove" ? t("rolesPage.remove") : t(`connectors.audience.${l}`));
  return (
    <>
      <SheetTitle title={t("connectors.audience.dialogTitle", { name: app.label })} />
      <Locked when={save.isPending}>
        <Text variant="small" tone="muted">
          {t(draft.everyone ? "connectors.audience.open" : "connectors.audience.closed")}
        </Text>
        <AccessList levelName={levelName} rows={[base]} />
        {draft.everyone ? null : (
          <>
            <AccessList title={t("connectors.audience.listed")} levelName={levelName} rows={rows} />
            <GroupedList>
              <GroupedRow icon="plus" label={t("skills.access.add")} onPress={add} />
            </GroupedList>
          </>
        )}
      </Locked>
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
    </>
  );
}
