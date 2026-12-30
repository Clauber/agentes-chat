import {
  type ConnectionResourceKind,
  type ConnectionResources,
  useConnectionResources,
  useSetConnectionResources,
} from "@agenteschat/client";
import { type ConnectedItem, connectionActs, itemName } from "@agenteschat/client/lib/connected";
import {
  RESOURCE_KINDS,
  resourceLine,
  resourceOn,
  resourcesAfter,
  resourcesCount,
  resourcesFound,
  resourcesHidden,
  resourcesLead,
  resourcesSearched,
  resourcesText,
} from "@agenteschat/client/lib/connection-resources";
import { can } from "@agenteschat/client/lib/permissions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  RowBones,
  SearchField,
  useRevealCount,
  useToast,
} from "@/ui";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed, NoMatch } from "../shared/FirstUse";
import { useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { useConnectionItem } from "./Access";
import { openResources, useConnectNow } from "./connect";
import { accountActions } from "./logic";

/** Its row on the connection's screen: the choice in words. */
export function ResourcesRow({ item }: { item: ConnectedItem }) {
  const { t } = useTranslation();
  const { data } = useConnectionResources(useOrgId(), item.id);
  const value = resourcesText(t, data);
  return (
    <GroupedRow
      label={t("connectorUse.resources.title")}
      {...(value ? { value } : {})}
      chevron
      onPress={() => openResources(item.id)}
    />
  );
}

/**
 * Which of the ad accounts and Pages a Meta Ads sign-in shared agents use, as the web's (ADR 0170): everything starts
 * checked, a tap is saved at once, with Undo. Who can't change the connection reads the checks. Connecting opens it by itself (`fresh`): "Done" leaves it.
 */
export function ResourcesScreen({ connectionId, fresh = false }: { connectionId: string; fresh?: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const me = useMeId() ?? "";
  const { item, loading, failed, retry, error } = useConnectionItem(connectionId);
  const connect = useConnectNow();
  const editable = connectionActs(item ?? {}, me, can(org, "manage_connectors")).change;
  return (
    <SettingsPage
      title={t("connectorUse.resources.title")}
      {...(item ? { subtitle: itemName(t, item) } : {})}
      {...(fresh && Platform.OS !== "android"
        ? { action: { label: t("mobile.common.done"), onPress: () => goBack("/connectors") } }
        : {})}
    >
      {item ? (
        <Resources
          connectionId={connectionId}
          editable={editable}
          {...(editable && accountActions(item).includes("reconnect")
            ? { onReconnect: () => void connect.run({ def: item.def, item, mode: "reconnect" }) }
            : {})}
        />
      ) : loading ? (
        <Bones />
      ) : failed ? (
        <LoadFailed error={error} onRetry={retry} />
      ) : (
        <EmptyState size="inline" title={t("common.gone")} />
      )}
    </SettingsPage>
  );
}

const Bones = () => (
  <>
    <Gap />
    <GroupedList>
      <RowBones />
      <RowBones name={56} />
      <RowBones name={34} />
    </GroupedList>
  </>
);

function Resources({
  connectionId,
  editable,
  onReconnect,
}: {
  connectionId: string;
  editable: boolean;
  /** Signs in to Meta again, where what is shared is picked. */
  onReconnect?: () => void;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const resources = useConnectionResources(orgId, connectionId);
  const save = useSetConnectionResources(orgId, connectionId);
  const [query, setQuery] = useState("");
  const { data } = resources;
  if (!data)
    return resources.isError ? (
      <LoadFailed error={resources.error} onRetry={() => void resources.refetch()} />
    ) : (
      <Bones />
    );
  const check = (kind: ConnectionResourceKind, ids: string[], on: boolean) => {
    const before = data[kind].chosen;
    const chosen = resourcesAfter(data[kind], ids, on);
    save.mutate(
      { [kind]: chosen },
      {
        onSuccess: () =>
          toast({
            title: t("connectorUse.resources.saved", {
              what: resourcesCount(t, kind, { ...data[kind], chosen }),
            }),
            action: {
              label: t("agentPage.undo"),
              onPress: () => save.mutate({ [kind]: before }, { onError: failed }),
            },
          }),
        onError: failed,
      },
    );
  };
  const q = query.trim();
  const lead = resourcesLead(t, data, editable);
  const empty = RESOURCE_KINDS.findLast((kind) => data[kind].items?.length === 0);
  return (
    <>
      {resourcesSearched(data) ? (
        <View style={styles.search}>
          <SearchField
            value={query}
            onChangeText={setQuery}
            placeholder={t("connectorUse.resources.search")}
            accessibilityLabel={t("connectorUse.resources.search")}
            autoCorrect={false}
            autoCapitalize="none"
          />
        </View>
      ) : null}
      {lead && !q ? <GroupedFooter>{lead}</GroupedFooter> : null}
      {RESOURCE_KINDS.map((kind) => (
        <ResourceGroup
          key={kind}
          kind={kind}
          data={data}
          query={q}
          editable={editable}
          busy={save.isPending}
          onCheck={(ids, on) => check(kind, ids, on)}
          onRetry={() => void resources.refetch()}
          {...(kind === empty && onReconnect ? { onReconnect } : {})}
        />
      ))}
      {q && RESOURCE_KINDS.every((kind) => resourcesFound(data[kind], q).length === 0) ? (
        <NoMatch q={q} onClear={() => setQuery("")} />
      ) : null}
    </>
  );
}

/** One kind: how many are on over its rows, a check each and one for all of them. */
function ResourceGroup({
  kind,
  data,
  query,
  editable,
  busy,
  onCheck,
  onRetry,
  onReconnect,
}: {
  kind: ConnectionResourceKind;
  data: ConnectionResources;
  query: string;
  editable: boolean;
  busy: boolean;
  onCheck: (ids: string[], on: boolean) => void;
  onRetry: () => void;
  onReconnect?: () => void;
}) {
  const { t } = useTranslation();
  const reveal = useRevealCount();
  const [every, setEvery] = useState(false);
  const list = data[kind];
  const shown = resourcesFound(list, query);
  if (query && shown.length === 0) return null;
  const hidden = query || every ? 0 : resourcesHidden(shown.length);
  const on = shown.filter((r) => resourceOn(list, r.id)).length;
  const allOn = on === shown.length;
  const off = !editable || busy;
  return (
    <>
      <GroupedHeader>
        {list.items?.length ? resourcesCount(t, kind, list) : t(`connectorUse.resources.${kind}`)}
      </GroupedHeader>
      {!list.items ? (
        <GroupedList>
          <GroupedRow label={t("connectorUse.resources.failed")} icon="x" />
          <GroupedRow label={t("common.retry")} icon="replay" onPress={onRetry} />
        </GroupedList>
      ) : list.items.length === 0 ? (
        <>
          <GroupedFooter>
            {t(kind === "pages" ? "connectorUse.resources.nonePages" : "connectorUse.resources.noneAdAccounts")}
          </GroupedFooter>
          {onReconnect ? (
            <View style={styles.act}>
              <GroupedList>
                <GroupedRow label={t("connectors.detail.reconnect")} icon="replay" onPress={onReconnect} />
              </GroupedList>
            </View>
          ) : null}
        </>
      ) : (
        <GroupedList>
          {editable && shown.length > 1 ? (
            <GroupedRow
              label={t("connectorUse.resources.all")}
              checked={allOn || (on > 0 && "mixed")}
              many
              disabled={off}
              onPress={() =>
                onCheck(
                  shown.map((r) => r.id),
                  !allOn,
                )
              }
            />
          ) : null}
          {shown.slice(0, Math.min(reveal, shown.length - hidden)).map((r) => {
            const on = resourceOn(list, r.id);
            return (
              <GroupedRow
                key={r.id}
                label={r.name}
                labelLines={0}
                sub={resourceLine(t, r)}
                subLines={0}
                checked={on}
                many
                disabled={off}
                onPress={() => onCheck([r.id], !on)}
              />
            );
          })}
          {hidden > 0 ? (
            <GroupedRow label={t("onboarding.import.more", { count: hidden })} onPress={() => setEvery(true)} />
          ) : null}
        </GroupedList>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  search: { paddingTop: 12, paddingBottom: 12 },
  // Under the words that send there.
  act: { marginTop: 12 },
});
