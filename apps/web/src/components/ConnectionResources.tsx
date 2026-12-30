import {
  type ConnectionResourceKind,
  type ConnectionResources,
  useConnectionResources,
  useSetConnectionResources,
} from "@agenteschat/client";
import type { ConnectedItem } from "@agenteschat/client/lib/connected";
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
import { Button, Checkbox, DialogBody, DialogSearchList } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./connectors.css";

/** The choice in words, on its row of the connection's dialog. */
export function ResourcesChoice({ item }: { item: ConnectedItem }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  return resourcesText(t, useConnectionResources(org.id, item.id).data);
}

/**
 * Which of the ad accounts and Pages a Meta Ads sign-in shared agents use (ADR 0170): a page of the connection's
 * dialog, which connecting opens by itself. Everything starts checked, and each check is saved at once, with Undo.
 * Who can't change the connection reads the checks.
 */
export function ResourcesPage({
  item,
  editable,
  onReconnect,
}: {
  item: ConnectedItem;
  editable: boolean;
  /** Signs in to Meta again, where what is shared is picked. */
  onReconnect?: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const resources = useConnectionResources(org.id, item.id);
  const save = useSetConnectionResources(org.id, item.id);
  const [query, setQuery] = useState("");
  const { data } = resources;
  if (!data)
    return (
      <DialogBody className="conn-page">
        {resources.isError ? (
          <ErrorState error={resources.error} onRetry={() => void resources.refetch()} />
        ) : (
          <LoadingList count={3} />
        )}
      </DialogBody>
    );
  const check = (kind: ConnectionResourceKind, ids: string[], on: boolean) => {
    const before = data[kind].chosen;
    const chosen = resourcesAfter(data[kind], ids, on);
    save.mutate(
      { [kind]: chosen },
      {
        onSuccess: () =>
          toast.show(
            t("connectorUse.resources.saved", { what: resourcesCount(t, kind, { ...data[kind], chosen }) }),
            "info",
            { label: t("agentPage.undo"), run: () => save.mutate({ [kind]: before }) },
          ),
      },
    );
  };
  const q = query.trim();
  const lead = resourcesLead(t, data, editable);
  const empty = RESOURCE_KINDS.findLast((kind) => data[kind].items?.length === 0);
  return (
    <DialogSearchList
      search={resourcesSearched(data)}
      query={query}
      onQueryChange={setQuery}
      searchLabel={t("connectorUse.resources.search")}
      searchPlaceholder={t("connectorUse.resources.search")}
      listLabel={t("connectorUse.resources.title")}
      isEmpty={q !== "" && RESOURCE_KINDS.every((kind) => resourcesFound(data[kind], q).length === 0)}
      emptyText={t("common.noMatch", { q })}
    >
      {lead && !q && <p className="conn-res__note small muted">{lead}</p>}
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
          onReconnect={kind === empty ? onReconnect : undefined}
        />
      ))}
    </DialogSearchList>
  );
}

/** One kind: how many are on over its rows, drawn as the repositories' picker draws an account's. */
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
  onReconnect?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [every, setEvery] = useState(false);
  const list = data[kind];
  const shown = resourcesFound(list, query);
  if (query && shown.length === 0) return null;
  const hidden = query || every ? 0 : resourcesHidden(shown.length);
  const on = shown.filter((r) => resourceOn(list, r.id)).length;
  const off = !editable || busy;
  const name = t(`connectorUse.resources.${kind}`);
  return (
    <section className="agp-repogroup" aria-label={name}>
      <p className="ac-eyebrow">{list.items?.length ? resourcesCount(t, kind, list) : name}</p>
      {!list.items ? (
        <ErrorState message={t("connectorUse.resources.failed")} onRetry={onRetry} />
      ) : list.items.length === 0 ? (
        <div className="conn-res__note ac-actline">
          <span className="small muted">
            {t(kind === "pages" ? "connectorUse.resources.nonePages" : "connectorUse.resources.noneAdAccounts")}
          </span>
          {onReconnect && (
            <Button size="sm" onClick={onReconnect}>
              {t("connectors.detail.reconnect")}
            </Button>
          )}
        </div>
      ) : null}
      {editable && shown.length > 1 && (
        <label htmlFor={`res-${kind}-all`} className={editable ? "scope-row" : "scope-row scope-row--fixed"}>
          <Checkbox
            id={`res-${kind}-all`}
            checked={on === shown.length ? true : on > 0 ? "indeterminate" : false}
            disabled={off}
            onCheckedChange={(all) =>
              onCheck(
                shown.map((r) => r.id),
                all,
              )
            }
          />
          <span className="scope-row__text">{t("connectorUse.resources.all")}</span>
        </label>
      )}
      {shown.slice(0, shown.length - hidden).map((r) => (
        <label key={r.id} htmlFor={`res-${r.id}`} className={editable ? "scope-row" : "scope-row scope-row--fixed"}>
          <Checkbox
            id={`res-${r.id}`}
            checked={resourceOn(list, r.id)}
            disabled={off}
            onCheckedChange={(next) => onCheck([r.id], next)}
          />
          <span className="scope-row__text">
            <b>{r.name}</b>
            <span className="small muted">{resourceLine(t, r)}</span>
          </span>
        </label>
      ))}
      {hidden > 0 && (
        <div className="ac-acts conn-res__more">
          <Button variant="ghost" size="sm" onClick={() => setEvery(true)}>
            {t("onboarding.import.more", { count: hidden })}
          </Button>
        </div>
      )}
    </section>
  );
}
