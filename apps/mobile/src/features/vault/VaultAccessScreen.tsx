import {
  useRoles,
  useUpdateVaultConnection,
  useUpdateVaultItem,
  useVault,
  useVaultBulk,
  useVaultItem,
  type VaultAccess,
  type VaultScope,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatInt } from "@agenteschat/client/lib/format";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { Redirect } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  GROUPED_ROW,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  RoleMark,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { Note } from "../ai/parts";
import { closeOptionPick, openOptionPick, type PickChoice } from "../dashboards/option-pick";
import { SettingsPage, useUnsavedGuard } from "../settings/parts";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { goBack, successHaptic } from "../shared/parts";
import { accessProblem, forScope, sameAccess, vaultHref } from "./logic";
import { AgentRows } from "./parts";

/**
 * The access of what has no page of its own: many items chosen on the list (their ids, starting from the first one's),
 * or one not saved yet, whose form takes the choice (`apply`).
 */
type DraftAccess = { scope: VaultScope; access: VaultAccess } & (
  | { ids: string[]; apply?: undefined }
  | { apply: (access: VaultAccess) => void; ids?: undefined }
);

// It reaches the form here, never in the link: a link carries neither a thousand ids nor a callback.
let accessDraft: DraftAccess | null = null;

/** Opens the access form on a draft. */
export function openDraftAccess(draft: DraftAccess) {
  accessDraft = draft;
  router.push(vaultHref.bulkAccess as never);
}

/** One access for the items chosen, or for one not saved yet; back to the list when there is none (a stale link). */
export function VaultBulkAccessScreen() {
  const [draft] = useState(() => accessDraft);
  if (!draft) return <Redirect href={vaultHref.list as never} />;
  return (
    <AccessForm
      scope={draft.scope}
      initial={draft.access}
      {...(draft.apply ? { onChoose: draft.apply } : { bulkIds: draft.ids })}
    />
  );
}

/**
 * Who has access to an item (`?id=`) or, by default, to a connection's items (`?connection=`), ADR 0144 §2: for the
 * team's, everyone in the workspace or the roles and people chosen; for both, the agents that may use it. Each list is
 * chosen on a screen of its own, with a search.
 */
export function VaultAccessScreen({ itemId, connectionId }: { itemId?: string; connectionId?: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const item = useVaultItem(orgId, itemId ?? null);
  const vault = useVault(orgId, Boolean(connectionId));
  const connection = connectionId ? vault.data?.connections.find((x) => x.id === connectionId) : undefined;
  const target = itemId ? item.data : connection;
  const failed = itemId ? item.isError : vault.isError;
  // The connection is gone (disconnected meanwhile): nothing to ask again for.
  const gone = !itemId && vault.isSuccess && !connection;
  if (!target) {
    return (
      <SettingsPage title={t("mobile.vault.access.title")}>
        {gone ? (
          <View style={styles.note}>
            <Note icon="x">{t("mobile.vault.connection.gone")}</Note>
          </View>
        ) : failed ? (
          <LoadFailed onRetry={() => void (itemId ? item.refetch() : vault.refetch())} />
        ) : (
          <SkeletonList rows={4} />
        )}
      </SettingsPage>
    );
  }
  return (
    <AccessForm
      key={target.id}
      scope={target.scope}
      initial={target.access}
      {...(itemId ? { itemId } : {})}
      {...(connectionId ? { connectionId } : {})}
    />
  );
}

function AccessForm({
  scope,
  initial,
  itemId,
  connectionId,
  bulkIds,
  onChoose,
}: {
  scope: VaultScope;
  initial: VaultAccess;
  itemId?: string;
  connectionId?: string;
  bulkIds?: string[];
  onChoose?: (access: VaultAccess) => void;
}) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const dir = useDirectory();
  const roles = useRoles(orgId);
  const updateItem = useUpdateVaultItem(orgId);
  const updateConnection = useUpdateVaultConnection(orgId);
  const bulk = useVaultBulk(orgId);
  const [draft, setDraft] = useState<VaultAccess>(initial);
  const changed = !sameAccess(forScope(draft, scope), forScope(initial, scope));
  // Many items may each have had their own access: the one shown saves to all of them, changed or not.
  const savable = changed || Boolean(bulkIds);
  const busy = updateItem.isPending || updateConnection.isPending || bulk.isPending;
  // Back with access changed and not saved asks first, as every form here does.
  const leave = useUnsavedGuard(changed);

  const save = () => {
    const access = forScope(draft, scope);
    const problem = accessProblem(access);
    if (problem) return toast({ title: t(problem), icon: "x" });
    if (onChoose) {
      onChoose(access);
      leave();
      return goBack();
    }
    const finish = (title: string) => {
      successHaptic();
      toast({ title });
      leave();
      goBack();
    };
    const done = {
      onSuccess: () => finish(t("mobile.vault.access.saved")),
      onError: (err: unknown) => toast({ title: errorText(t, err, i18n.language), icon: "x" }),
    };
    if (itemId) updateItem.mutate({ itemId, access }, done);
    else if (connectionId) updateConnection.mutate({ connectionId, access }, done);
    else if (bulkIds)
      bulk.mutate(
        { type: "access", ids: bulkIds, access },
        { ...done, onSuccess: (r) => finish(t("vault.bulk.accessDone", { count: r.count })) },
      );
  };

  const roleList = sortRoles((roles.data?.roles ?? []).filter((r) => !isEveryone(r)));
  useEffect(() => () => closeOptionPick(), []);
  const choose = (list: "roleIds" | "userIds", title: string, options: PickChoice[]) => {
    openOptionPick({
      many: true,
      title,
      options,
      values: draft[list],
      apply: (ids) => setDraft((d) => ({ ...d, [list]: ids })),
    });
    router.push("/option-pick");
  };
  const chooseRoles = () =>
    choose(
      "roleIds",
      t("mobile.vault.access.roles"),
      roleList.map((r) => ({
        key: r.id,
        label: r.name,
        sub: t("channel.memberCount", { count: r.people }),
        leading: <RoleMark color={r.color} icon={r.icon} />,
      })),
    );
  const choosePeople = () =>
    choose(
      "userIds",
      t("mobile.vault.access.persons"),
      [...dir.memberById.values()].map((m) => ({
        key: m.userId,
        label: m.name,
        sub: m.email,
        leading: <Face who={{ type: "person", id: m.userId }} size={GROUPED_ROW.lead} live={false} />,
      })),
    );
  const count = (ids: readonly string[]) => (ids.length ? { value: formatInt(i18n.language, ids.length) } : {});

  return (
    <SettingsPage
      title={
        bulkIds
          ? t("vault.bulk.accessTitle", { count: bulkIds.length })
          : connectionId
            ? t("mobile.vault.access.defaultTitle")
            : t("mobile.vault.access.title")
      }
      locked={busy}
      action={{ label: t("common.save"), onPress: save, disabled: !savable || busy }}
    >
      {scope === "team" ? (
        <>
          <GroupedHeader>{t("mobile.vault.access.people")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              icon="members"
              label={t("mobile.vault.access.everyone")}
              toggle={draft.everyone}
              onPress={() => setDraft((d) => ({ ...d, everyone: !d.everyone }))}
            />
            {draft.everyone || (roles.isError && !roles.data) ? null : (
              <GroupedRow
                icon="shield"
                label={t("mobile.vault.access.roles")}
                {...count(draft.roleIds)}
                chevron
                disabled={!roles.data}
                onPress={chooseRoles}
              />
            )}
            {draft.everyone ? null : (
              <GroupedRow
                icon="person"
                label={t("mobile.vault.access.persons")}
                {...count(draft.userIds)}
                chevron
                onPress={choosePeople}
              />
            )}
          </GroupedList>
          {!draft.everyone && roles.isError && !roles.data ? (
            <LoadFailed error={roles.error} onRetry={() => void roles.refetch()} />
          ) : null}
          {draft.everyone ? null : <GroupedFooter>{t("mobile.vault.access.managersHelp")}</GroupedFooter>}
        </>
      ) : null}
      <AgentRows scope={scope} access={draft} onChange={setDraft} disabled={busy} />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: 4, paddingTop: 10 },
});
