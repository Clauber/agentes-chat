import {
  type AccessLevel,
  type BoardShare,
  boardAudienceOf,
  boardShareOf,
  type Dashboard,
  roleShareLevel,
  useRoles,
  useShareDashboard,
  withRoleShare,
} from "@agenteschat/client";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, GROUPED_ROW, GroupedFooter, Locked, RoleMark, SHEET_GAP, SheetFoot, SheetTitle, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { AccessList, type AccessListRow } from "../shared/AccessList";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useMeId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { useCustomRoles } from "./hooks";
import { roleNamesOf } from "./logic";

/**
 * Who sees a board and who changes it (ADR 0135), as a file's: its owner, who always changes it, the whole workspace,
 * and each role, a level at the end of each row.
 */
export function BoardShareTray({ board }: { board: Dashboard }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const roles = useCustomRoles();
  const known = useRoles(orgId);
  const share = useShareDashboard(orgId);
  const [draft, setDraft] = useState<BoardShare>(() => boardShareOf(board));
  const [changed, setChanged] = useState(false);
  const change = (next: BoardShare) => {
    setChanged(true);
    setDraft(next);
  };
  const leave = useUnsavedGuard(changed);
  const saved = useHoldWhileBusy(share.isPending);
  const save = () =>
    void share
      .mutateAsync({
        dashboardId: board.id,
        ...boardAudienceOf(draft, known.isSuccess ? roles.map((r) => r.id) : undefined),
      })
      .then(({ title, audience, roleIds }) => {
        successHaptic();
        toast({
          title:
            audience === "workspace"
              ? t("dashboards.share.nowWorkspace", { title })
              : audience === "private"
                ? t("dashboards.share.nowPrivate", { title })
                : t("dashboards.share.nowRoles", { title, roles: roleNamesOf(roleIds, roles).join(", ") }),
          icon: "check",
        });
        leave();
        saved(sheet.close);
      }, failed);
  const levelName = (level: AccessLevel) => t(`share.level.${level}`);
  const owner = board.owner;
  const everyone: AccessListRow<AccessLevel>[] = [
    ...(owner
      ? [
          {
            key: "owner",
            icon: "person" as const,
            leading: <Face who={{ type: owner.kind, id: owner.id }} size={GROUPED_ROW.lead} live={false} />,
            label: owner.kind === "person" && owner.id === meId ? t("share.you", { name: owner.name }) : owner.name,
            level: "edit" as const,
            levels: ["edit" as const],
            onChange: () => {},
          },
        ]
      : []),
    {
      key: "workspace",
      icon: "globe",
      label: t(modeKey(org, "share.everyone")),
      level: draft.everyone,
      levels: ["none", "view", "edit"],
      onChange: (level) => change({ ...draft, everyone: level }),
    },
  ];
  const byRole = roles.map((r): AccessListRow<AccessLevel> => {
    const level = roleShareLevel(draft, r.id);
    const seen = draft.everyone === "view";
    return {
      key: r.id,
      icon: "members",
      leading: <RoleMark color={r.color} icon={r.icon} />,
      label: r.name,
      hint: t("dashboards.audience.people", { count: r.people }),
      level: level ?? (seen ? "view" : "none"),
      levels: seen ? ["view", "edit"] : ["none", "view", "edit"],
      ...(draft.everyone === "edit" ? { action: t("share.addRow") } : {}),
      onChange: (next) => change(withRoleShare(draft, r.id, seen && next === "view" ? "none" : next)),
    };
  });
  return (
    <>
      <SheetTitle title={t("dashboards.share.action")} subtitle={board.title} />
      <Locked when={share.isPending} style={styles.lists}>
        <AccessList levelName={levelName} rows={everyone} />
        <GroupedFooter>{t("widgets.exposure")}</GroupedFooter>
        <AccessList title={t("share.groupRoles")} levelName={levelName} rows={byRole} />
        {known.isError && !known.data ? <LoadFailed error={known.error} onRetry={() => void known.refetch()} /> : null}
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("dashboards.share.save")}
          loading={share.isPending}
          disabled={!share.isPending && !changed}
          onPress={save}
        />
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({
  lists: { gap: SHEET_GAP },
});
