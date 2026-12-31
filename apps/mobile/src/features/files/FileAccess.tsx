import {
  type AccessLevel,
  type ArtifactAccess,
  type ArtifactAccessRow,
  type ArtifactDetail,
  useArtifact,
  useRoles,
  useSetArtifactAccess,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { joinNames } from "@agenteschat/client/lib/format";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  GROUPED_ROW,
  GroupedFooter,
  Locked,
  RoleMark,
  SHEET_GAP,
  SheetFoot,
  SheetTitle,
  useSheetWay,
  useToast,
} from "@/ui";
import { useUnsavedGuard } from "../settings/parts";
import { AccessList, type AccessListRow } from "../shared/AccessList";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";

type Row = "view" | "edit";
type Group = "users" | "roles" | "agentRows";

/** A file from an older server: everyone where it lives edits it, nobody more sees it. */
const PLACE_ONLY: ArtifactAccess = {
  place: "edit",
  workspace: "none",
  users: [],
  roles: [],
  agents: "edit",
  agentRows: [],
  limited: false,
};

interface Draft {
  place: Row;
  workspace: AccessLevel;
  agents: AccessLevel;
  users: Record<string, Row>;
  roles: Record<string, Row>;
  agentRows: Record<string, Row>;
}

const recordOf = (rows: ArtifactAccessRow[]): Record<string, Row> =>
  Object.fromEntries(rows.map((r) => [r.id, r.level]));
const listOf = (rows: Record<string, Row>): ArtifactAccessRow[] =>
  Object.entries(rows).map(([id, level]) => ({ id, level }));

const draftOf = (access: ArtifactAccess): Draft => ({
  place: access.place,
  workspace: access.workspace,
  agents: access.agents,
  users: recordOf(access.users),
  roles: recordOf(access.roles),
  agentRows: recordOf(access.agentRows),
});

const sameRows = (a: Record<string, Row>, b: Record<string, Row>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, row]) => b[id] === row);

const sameDraft = (a: Draft, b: Draft) =>
  a.place === b.place &&
  a.workspace === b.workspace &&
  a.agents === b.agents &&
  sameRows(a.users, b.users) &&
  sameRows(a.roles, b.roles) &&
  sameRows(a.agentRows, b.agentRows);

/** Whoever may not change who sees a file reads the list as it is. */
export const readsAccessOnly = (a: ArtifactDetail) => !a.canShare || a.myAccess === "view";

/**
 * Who sees a file and what each may do with it (ADR 0157, 0202), a page of its share tray: the web's dialog on the
 * shared `AccessList`, as the wiki's. Who reads it where it lives (a file of the Drive itself: its maker, who always
 * edits), the whole workspace and the agents, then roles, people and agents, each a level picked from a list. Save, at
 * the foot, keeps it and goes back; leaving with a change asks first. Whoever may not change it sees the list as it is.
 */
export function FileAccessPage({ id }: { id: string }) {
  const a = useArtifact(useOrgId(), id).data;
  return a ? <Access artifact={a} /> : <SheetTitle />;
}

function Access({ artifact: a }: { artifact: ArtifactDetail }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const toast = useToast();
  const dir = useDirectory();
  const meId = useMeId();
  const roles = useRoles(orgId);
  const save = useSetArtifactAccess(orgId);
  const { back } = useSheetWay();
  const access = a.access ?? PLACE_ONLY;
  const [draft, setDraft] = useState<Draft>(() => draftOf(access));
  const leave = useUnsavedGuard(!sameDraft(draft, draftOf(access)));
  const aud = a.audience;
  const drive = aud.kind === "workspace";
  const publicChannel = aud.kind === "channel" && !aud.private;
  const maker = a.createdBy;
  const makerName = dir.nameOf(maker);
  const readOnly = readsAccessOnly(a);
  const levelName = (level: AccessLevel) => t(`share.level.${level}`);
  const where =
    aud.kind === "dm"
      ? aud.between
        ? t("share.whereDmBetween", { names: joinNames(aud.between.map(dir.nameOf), t) })
        : aud.with
          ? t("share.whereDm", { name: dir.nameOf(aud.with) })
          : t("share.whereDmGone")
      : aud.kind === "channel"
        ? t("share.whereChannel", { name: aud.name })
        : maker.type === "person" && maker.id === meId
          ? t("share.you", { name: makerName })
          : makerName;
  // Who may only look gets each row at its level alone: a tap changes nothing.
  const walk = (level: AccessLevel, levels: AccessLevel[]) => (readOnly ? [level] : levels);
  const baseRows: AccessListRow<AccessLevel>[] = [
    drive
      ? {
          key: "place",
          icon: "person",
          leading: <Face who={maker} size={GROUPED_ROW.lead} live={false} />,
          label: where,
          hint: t("share.madeIt"),
          level: "edit",
          levels: ["edit"],
          onChange: () => {},
        }
      : {
          key: "place",
          icon: aud.kind === "dm" ? "chat" : "hash",
          label: where,
          level: draft.place,
          levels: walk(draft.place, ["view", "edit"]),
          onChange: (v) => setDraft((d) => ({ ...d, place: v === "view" ? "view" : "edit" })),
        },
    ...(publicChannel
      ? []
      : [
          {
            key: "workspace",
            icon: "globe" as const,
            label: t(modeKey(org, "share.everyone")),
            level: draft.workspace,
            levels: walk(draft.workspace, ["none", "view", "edit"]),
            onChange: (workspace: AccessLevel) => setDraft((d) => ({ ...d, workspace })),
          },
        ]),
    {
      key: "agents",
      icon: "agent",
      label: drive ? t("share.agentsAll") : t("share.agentsHere"),
      level: draft.agents,
      levels: walk(draft.agents, ["none", "view", "edit"]),
      onChange: (agents) => setDraft((d) => ({ ...d, agents })),
    },
  ];
  const row = (group: Group, key: string, label: string, hint?: string): AccessListRow<AccessLevel> => {
    const base = group === "agentRows" ? draft.agents : draft.workspace;
    const baseKey = group === "agentRows" ? "agents" : "workspace";
    const level: AccessLevel = draft[group][key] ?? "none";
    const set = (next: AccessLevel) =>
      setDraft((d) => {
        const rows = { ...d[group] };
        if (next === "none") delete rows[key];
        else rows[key] = next === "view" ? "view" : "edit";
        return { ...d, [group]: rows };
      });
    // With everyone editing, a tap adds them, and adding someone means limiting it: "everyone" drops until Salvar.
    if (base === "edit") {
      return {
        key,
        icon: "person",
        label,
        ...(hint ? { hint } : {}),
        level: "none",
        levels: walk("none", ["none", "view"]),
        ...(readOnly ? {} : { action: t("share.addRow") }),
        onChange: (next) => {
          set(next);
          if (next !== "none") setDraft((d) => ({ ...d, [baseKey]: "none" }));
        },
      };
    }
    // With everyone viewing, a row is only "this one edits too".
    const shown: AccessLevel = base === "view" && level !== "edit" ? "view" : level;
    return {
      key,
      icon: "person",
      label,
      ...(hint ? { hint } : {}),
      level: shown,
      levels: walk(shown, base === "view" ? ["view", "edit"] : ["none", "view", "edit"]),
      onChange: set,
    };
  };
  // Who may only look sees who was given the file: a row with nothing of its own said "No access" of everyone, the
  // person looking too (who sees it where it lives).
  const shownRows = (rows: AccessListRow<AccessLevel>[]) => (readOnly ? rows.filter((r) => r.level !== "none") : rows);
  const roleList = sortRoles((roles.data?.roles ?? []).filter((r) => !isEveryone(r)));
  const people = [...dir.memberById.values()].filter(
    (m) => !(drive && maker.type === "person" && m.userId === maker.id),
  );
  const keep = () =>
    save.mutate(
      {
        id: a.id,
        access: {
          place: draft.place,
          workspace: draft.workspace,
          users: listOf(draft.users),
          roles: listOf(draft.roles),
          agents: draft.agents,
          agentRows: listOf(draft.agentRows),
        },
      },
      {
        onSuccess: () => {
          successHaptic();
          toast({ title: t("share.saved") });
          leave();
          back?.();
        },
        onError: (e) => toast({ title: errorText(t, e, i18n.language), icon: "x" }),
      },
    );
  return (
    <>
      <SheetTitle title={t("whoSees.label")} />
      <Locked when={save.isPending} style={styles.lists}>
        {readOnly ? <GroupedFooter>{t(drive ? "share.readOnlyDrive" : "share.readOnly")}</GroupedFooter> : null}
        <AccessList levelName={levelName} rows={baseRows} />
        <AccessList
          title={t("share.groupRoles")}
          levelName={levelName}
          rows={shownRows(
            roleList.map((r) => ({
              ...row("roles", r.id, r.name),
              leading: <RoleMark color={r.color} icon={r.icon} />,
            })),
          )}
        />
        {roles.isError && !roles.data ? <LoadFailed error={roles.error} onRetry={() => void roles.refetch()} /> : null}
        <AccessList
          title={t("share.groupPeople")}
          levelName={levelName}
          rows={shownRows(
            people.map((m) => ({
              ...row("users", m.userId, m.userId === meId ? t("share.you", { name: m.name }) : m.name, m.email),
              leading: <Face who={{ type: "person", id: m.userId }} size={GROUPED_ROW.lead} live={false} />,
            })),
          )}
        />
        <AccessList
          title={t("share.groupAgents")}
          levelName={levelName}
          rows={shownRows(
            dir.agents.map((ag) => ({
              ...row("agentRows", ag.id, ag.name),
              leading: <Face who={{ type: "agent", id: ag.id }} size={GROUPED_ROW.lead} live={false} />,
            })),
          )}
        />
      </Locked>
      {readOnly ? null : (
        <SheetFoot>
          <Button variant="primary" wide label={t("common.save")} loading={save.isPending} onPress={keep} />
        </SheetFoot>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  lists: { gap: SHEET_GAP },
});
