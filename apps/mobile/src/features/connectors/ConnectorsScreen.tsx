import {
  type MailAccount,
  useCatalog,
  useComposioUsage,
  useConnections,
  useCustomServerAction,
  useCustomServers,
  useDisconnect,
  useGitHubApp,
  useMailAccounts,
  useMailAction,
  useMembers,
  usePluginCatalog,
  usePlugins,
  useTakeConnectionOffAgent,
} from "@agenteschat/client";
import { closedAudienceText } from "@agenteschat/client/lib/app-audience";
import { computerAppOpeners } from "@agenteschat/client/lib/coding-store";
import { composioUsageText, nearComposioLimit } from "@agenteschat/client/lib/composio";
import {
  type ConnectedItem,
  connectedItems,
  isMcpItem,
  itemName,
  personalAllowed,
  personalOfText,
  personalServesAgents,
} from "@agenteschat/client/lib/connected";
import { settingsFrozen } from "@agenteschat/client/lib/deletion";
import { serverAppToSetUp } from "@agenteschat/client/lib/github-app";
import { useMaestri } from "@agenteschat/client/lib/maestri";
import { choiceOf, MAIL_BRANDS, mailboxName } from "@agenteschat/client/lib/mail";
import { can } from "@agenteschat/client/lib/permissions";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  confirmAction,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  SCREEN_X,
  Segmented,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import type { HeaderAction } from "@/ui/headerActions";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { openComputer } from "../devices/DevicesScreen";
import { useDevices } from "../devices/queries";
import { chooseAction } from "../settings/parts";
import { FirstUse, LoadFailed } from "../shared/FirstUse";
import { useDirectory, useErrorToast, useMeId, useOrgId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { useAudiences } from "./AppAudience";
import { ConnectorIcon } from "./ConnectorIcon";
import { openAddress as openAddressScreen, openConnection, useConnectNow } from "./connect";
import { ServerAppStep } from "./GitHubApp";
import {
  type ConnectionTab,
  codingTiles,
  connectionBrand,
  connectionTabs,
  galleryTiles,
  itemState,
  shownMailboxes,
} from "./logic";
import { MaestriSheet } from "./MaestriSheet";
import { MailboxSheet } from "./MailboxSheet";
import { connectorsHref } from "./nav";
import { InstalledPlugins } from "./PluginRows";
import { isPluginTile, type PluginTile, pluginTiles, type StoreDef } from "./plugins";
import { needsText } from "./store-words";

/** A service's own page (`ServicePage`), from Pessoal (`personal`) or the team's. */
export const openService = (id: string, personal: boolean) =>
  router.push(connectorsHref(`/service/${encodeURIComponent(id)}`, { personal: personal ? "1" : undefined }) as never);

/** A category's every service, from its shelf's "See all". */
export const openCategory = (category: string, personal: boolean) =>
  router.push(connectorsHref("/category", { c: category, personal: personal ? "1" : undefined }) as never);

/**
 * The app store (`AppStoreScreen`): `personal` adds one's own apps (Apps' Pessoal tab) or the team's, else the store
 * picks; `fromApps` when Apps opens it, whose back leads there.
 */
export const openStore = (personal?: boolean, fromApps = false) =>
  router.push(
    connectorsHref("/store", {
      personal: personal === undefined ? undefined : personal ? "1" : "0",
      from: fromApps ? "apps" : undefined,
    }) as never,
  );

/** A plugin's own page (`PluginPage`, ADR 0280), by its id. */
export const openPlugin = (id: string) => router.push(connectorsHref(`/plugin/${encodeURIComponent(id)}`) as never);

/**
 * Apps ("Aplicativos", ADR 0016 addendum of 2026-12-13) on the phone, Settings' page of what is connected, with "+" in
 * the bar (the app store): "Equipe | Pessoal" where the workspace splits them, the way to the app store with how many
 * apps wait to be connected, then what is connected as a list (its mark, its name, its account or how many tools; what
 * waits on the person said in its place, a tap going where it is decided). With nothing connected yet, what connecting
 * gives and the store as its one button. A connection opens its own screen; a mailbox, of any kind, opens a sheet of who
 * uses it. Finding and connecting a new app is the app store's (`AppStoreScreen`).
 */
export function ConnectorsScreen() {
  return (
    <SheetHostProvider>
      <Apps />
    </SheetHostProvider>
  );
}

/**
 * What the gallery, a category's screen and a service's page read: the catalog, what is connected (the team's and
 * one's own, others' for who manages connectors), and what a service's row does when tapped: its page, pushed
 * (connected or not; the page says which and leads to the connection).
 */
export function useGallery(picked: ConnectionTab | null) {
  const orgId = useOrgId();
  const { org } = useOrg();
  const sheet = useSheet();
  const catalog = useCatalog();
  const me = useMeId() ?? "";
  const members = useMembers(orgId).data?.length ?? 0;
  // The team's connections are for who manages connectors; every member connects their own (Pessoal). Being deleted,
  // nothing connects, as on the web: what is connected still opens.
  const frozen = settingsFrozen(org, "connectors");
  const manages = can(org, "manage_connectors");
  // Who manages connectors also gets other people's personal ones, as bare rows.
  const others = { others: manages };
  const connections = useConnections(orgId, true, others);
  // Servers connected by address (a vendor's own, like Sentry's) come from their own list, as on the web.
  const servers = useCustomServers(orgId, true, others);
  // Mailboxes (ADR 0038): rows of what is connected; they connect on the web.
  const mailAccounts = useMailAccounts(orgId, true, others);
  const everything = useMemo(
    () => connectedItems(connections.data ?? [], servers.data ?? [], catalog.data?.connectors ?? []),
    [connections.data, servers.data, catalog.data],
  );
  const tabs = connectionTabs({
    items: everything,
    mailboxes: shownMailboxes(mailAccounts.data ?? []),
    me,
    members,
    manages,
    picked,
  });
  const personal = tabs.tab === "personal";
  // What connects for the team alone isn't offered on Pessoal.
  const list = useMemo(
    () => (catalog.data?.connectors ?? []).filter((d) => !personal || personalAllowed(d.id)),
    [catalog.data, personal],
  );
  // Plugins (ADR 0280): who manages connectors installs them on the team's agents, on the team's side.
  const pluginCatalog = usePluginCatalog(orgId, manages);
  const installs = usePlugins(orgId, manages);
  const plugins: PluginTile[] = useMemo(
    () => (manages && !personal && !frozen ? pluginTiles(pluginCatalog.data?.plugins ?? [], installs.data ?? []) : []),
    [manages, personal, frozen, pluginCatalog.data, installs.data],
  );
  const devices = useDevices();
  const pair = can(org, "pair_computers") && !settingsFrozen(org, "devices");
  const maestri = useMaestri(orgId, pair);
  const coding = useMemo(
    () =>
      codingTiles({
        team: manages && !personal,
        pair,
        servers: servers.data ?? [],
        devices: devices.data?.devices ?? [],
        pairings: { maestri: maestri.data?.links ?? [] },
      }),
    [manages, personal, pair, servers.data, devices.data, maestri.data],
  );
  // Any of these unread is not "nothing connected".
  const unread = [catalog, connections, servers].filter((q) => q.isError && !q.data);
  const failed = unread[0] ? { error: unread[0].error, retry: () => unread.forEach((q) => void q.refetch()) } : null;
  const open = (def: StoreDef) => (isPluginTile(def) ? openPlugin(def.recipe.id) : openService(def.id, personal));
  return {
    org,
    sheet,
    catalog,
    failed,
    connections,
    servers,
    mailAccounts,
    tabs,
    personal,
    list,
    frozen,
    manages,
    members,
    open,
    pluginCatalog,
    installs,
    plugins,
    coding,
    computerApps: personal ? [] : coding.filter((app) => app.target === "computer"),
    openComputerApp: computerAppOpeners(openComputer, {
      maestri: (id) => sheet.open(<MaestriSheet linkId={id} />),
    }),
    pair,
    devices,
    maestri,
  };
}

function Apps() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const composio = useComposioUsage(orgId);
  const serverApp = useGitHubApp(orgId);
  const [picked, setPicked] = useState<ConnectionTab | null>(null);
  const {
    org,
    sheet,
    catalog,
    failed,
    connections,
    servers,
    mailAccounts,
    tabs,
    personal,
    list,
    frozen,
    manages,
    pluginCatalog,
    installs,
    plugins,
    coding,
    computerApps,
    openComputerApp,
    devices,
    maestri,
    pair,
  } = useGallery(picked);
  const pull = usePullRefresh(async () => {
    await Promise.all([
      catalog.refetch(),
      connections.refetch(),
      servers.refetch(),
      devices.refetch(),
      ...(pair ? [maestri.refetch()] : []),
      mailAccounts.refetch(),
      serverApp.refetch(),
      // A refetch asks even where the query is off: plugins only for who manages apps.
      ...(manages ? [pluginCatalog.refetch(), installs.refetch()] : []),
    ]);
  });
  const { items, mailboxes } = tabs;
  // Adding: the team's for who manages apps, one's own for everyone.
  const mayAdd = !frozen && (manages || personal);
  const apps = items.filter((i) => !isMcpItem(i));
  const mcps = items.filter(isMcpItem);
  const rowMail = personal ? [] : mailboxes;
  // The team's installed plugins are a group of their own, as the web's Settings › Apps has them.
  const installed = !personal && manages ? (installs.data ?? []) : [];
  const connectedCount =
    items.length + rowMail.length + computerApps.reduce((count, app) => count + app.targets.length, 0);
  // What the store offers on this side, said on the way to it: what isn't connected yet and opens here, and plugins.
  const offered = useMemo(
    () =>
      galleryTiles(list, items).filter((x) => x.opens && !x.connected).length +
      plugins.length +
      coding.filter((app) => !app.connected).length,
    [list, items, plugins, coding],
  );
  const toStore = () => openStore(personal, true);
  // A connection opens its own screen (a server connected by an address we don't know included).
  const openItem = (item: ConnectedItem) => openConnection(item.id);
  const mailRow = (a: (typeof mailboxes)[number]) => (
    <GroupedRow
      key={a.id}
      logo={<ConnectorIcon def={MAIL_BRANDS[choiceOf(a)] ?? null} label={a.label} size="row" />}
      label={a.label}
      {...(a.status === "needs_reconnect"
        ? { sub: t("connectors.composio.needsReconnect"), subTone: "amber" as const }
        : a.address
          ? { sub: a.address }
          : {})}
      chevron
      onPress={() => sheet.open(<MailboxSheet accountId={a.id} />)}
    />
  );
  // From an agent's card in the chat (`?connect=<catalog id>` or `?mcp=<address>`, `?mcp=` alone: any address): what
  // its "Conectar" does here, once the catalog is in: straight to the service's page, or the address screen.
  const { connect, mcp } = useLocalSearchParams<{ connect?: string; mcp?: string }>();
  const connectNow = useConnectNow();
  const offeredOnce = useRef(false);
  useEffect(() => {
    if (offeredOnce.current || (connect === undefined && mcp === undefined) || !catalog.data || frozen) return;
    // Who may not add the team's connects it as their own, on Pessoal; GitHub stays with who manages apps.
    if (!manages && !personalServesAgents(connect)) return;
    offeredOnce.current = true;
    const def = connect ? catalog.data.connectors.find((d) => d.id === connect) : undefined;
    const theirs = !manages || personal;
    if (!manages) setPicked("personal");
    if (def) void connectNow.run({ def, personal: theirs });
    else openAddressScreen({ url: mcp || undefined, personal: theirs });
  });
  const audiences = useAudiences();
  /** That a connection isn't everyone's. */
  const closedTo = (id: string) => {
    const app = audiences.apps.find((a) => a.id === id);
    return app ? closedAudienceText(t, app.audience, audiences.roles, audiences.people) : null;
  };
  const loading =
    catalog.isLoading ||
    connections.isLoading ||
    servers.isLoading ||
    audiences.loading ||
    (!personal && maestri.isLoading);
  const empty = connectedCount === 0 && installed.length === 0 && !(personal && mailboxes.length > 0);
  const bar: HeaderAction[] = mayAdd
    ? [{ icon: "plus", sf: "plus", label: t("connectors.add"), onPress: toStore }]
    : [];

  return (
    <PaperScreen
      title={t("mobile.connectors.title")}
      // Adding an app lives in the bar, as every list's "+": the app store.
      {...(bar.length > 0 ? { actions: bar } : {})}
      pull={pull}
    >
      {composio.data && nearComposioLimit(composio.data) ? (
        <Text variant="small" tone="muted" style={styles.usage}>
          {composioUsageText(t, i18n.language, composio.data)}
        </Text>
      ) : null}
      {/* A list that didn't load leaves nothing to switch between: only what happened and its retry. */}
      {tabs.shown && connections.isSuccess && servers.isSuccess && !failed ? (
        <View style={styles.tabs}>
          <Segmented
            wide
            size="page"
            items={[
              { key: "team", label: t(modeKey(org, "vault.tab.team")) },
              { key: "personal", label: t("vault.tab.personal") },
            ]}
            value={tabs.tab}
            onChange={(k) => setPicked(k as ConnectionTab)}
          />
        </View>
      ) : null}
      {loading ? (
        // Loading: the rows' own shape, never a spinner.
        <SkeletonList rows={4} />
      ) : failed && (!catalog.data || connectedCount === 0) ? (
        <LoadFailed error={failed.error} onRetry={failed.retry} size="panel" />
      ) : (
        <>
          {/* The way to the app store, with how many apps wait there, as the web's band over what is connected. */}
          {mayAdd && !empty ? (
            <View style={styles.group}>
              <GroupedList>
                <GroupedRow
                  icon="apps"
                  label={t("connectors.store.browse")}
                  {...(offered > 0 && !failed ? { sub: t("connectors.store.bandTitle", { count: offered }) } : {})}
                  chevron
                  onPress={toStore}
                />
              </GroupedList>
            </View>
          ) : null}
          {/* On Personal a person's mailboxes are a group of their own: they keep their own rule (ADR 0038), said
              under them as the group's footer, in the header's column. */}
          {personal && mailboxes.length > 0 ? (
            <View style={styles.group}>
              <GroupedHeader note={String(mailboxes.length)}>{t("connectors.personal.mailTitle")}</GroupedHeader>
              <GroupedList>{mailboxes.map(mailRow)}</GroupedList>
              <GroupedFooter>{t("connectors.personal.mailNote")}</GroupedFooter>
            </View>
          ) : null}
          {/* The server's owner: its GitHub app, until it exists and is installed here, as the web's "To set up". */}
          {!personal && serverAppToSetUp(serverApp.data) ? (
            <View style={styles.group}>
              <ServerAppStep def={catalog.data?.connectors.find((d) => d.id === "github") ?? null} />
            </View>
          ) : null}
          {connectedCount > 0 ? (
            <View style={styles.group}>
              {/* Personal's rule behind the header's ⓘ: the list itself is what the person came for. */}
              <GroupedHeader
                note={failed ? undefined : String(connectedCount)}
                {...(personal
                  ? {
                      hint: {
                        name: t("common.about", { label: t("mobile.connectors.connected") }),
                        text: t("connectors.personal.note"),
                      },
                    }
                  : {})}
              >
                {t("mobile.connectors.connected")}
              </GroupedHeader>
              <GroupedList>
                {/* Mailboxes first, as on the web, by their name ("Suporte"). */}
                {rowMail.map(mailRow)}
                {/* Services, then servers connected by address (oldest first, as on the web). */}
                {[...apps, ...mcps].map((item) => (
                  <ConnectedRow key={item.id} item={item} closed={closedTo(item.id)} onPress={() => openItem(item)} />
                ))}
                {computerApps.flatMap((computerApp) =>
                  computerApp.targets.map((device) => (
                    <GroupedRow
                      key={`${computerApp.id}:${device.id}`}
                      logo={<ConnectorIcon def={computerApp} label={computerApp.label} size="row" />}
                      label={computerApp.label}
                      sub={device.name}
                      chevron
                      onPress={() => openComputerApp(computerApp.provider, device.id)}
                    />
                  )),
                )}
              </GroupedList>
            </View>
          ) : installed.length > 0 ? null : (
            // Nothing connected yet: what connecting gives, as every empty place says it, its words starting where the
            // groups' headers and footers do, and the app store as its one button (who can't connect is told who does).
            <View style={styles.group}>
              <FirstUse
                place="connectors"
                acts={mayAdd}
                size="inline"
                align="start"
                label={t("connectors.store.browse")}
                onPress={toStore}
                {...(personal ? { copy: PERSONAL_EMPTY } : {})}
              />
            </View>
          )}
          {failed ? <LoadFailed error={failed.error} onRetry={failed.retry} /> : null}
          {installed.length > 0 ? (
            <View style={styles.group}>
              <InstalledPlugins installs={installed} recipes={pluginCatalog.data?.plugins ?? []} />
            </View>
          ) : null}
          {tabs.others.length + tabs.othersMail.length > 0 ? (
            <OthersPersonal items={tabs.others} mailboxes={tabs.othersMail} />
          ) : null}
        </>
      )}
    </PaperScreen>
  );
}

/** The Pessoal side's own empty words. */
const PERSONAL_EMPTY = { title: "connectors.personal.emptyTitle", text: "connectors.personal.emptyText" };

/**
 * Other people's personal connections and mailboxes, for who manages connectors, in a quiet group under the team's:
 * the service, its name and whose it is, the agents that hold it. Never its account, tools or settings. A tap offers
 * only "Tirar de um agente" (a connection some agent holds) and "Remover".
 */
function OthersPersonal({
  items,
  mailboxes,
}: {
  items: ConnectedItem[];
  mailboxes: Pick<MailAccount, "id" | "label" | "provider" | "preset" | "ownerUserId" | "agents">[];
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useErrorToast();
  const takeOff = useTakeConnectionOffAgent(orgId);
  const { disconnect: removeMail } = useMailAction(orgId);
  const { disconnect: removeServer } = useCustomServerAction(orgId);
  const removeConnection = useDisconnect(orgId);
  const busy = takeOff.isPending || removeMail.isPending || removeServer.isPending || removeConnection.isPending;
  const ownerOf = (id: string | null | undefined) =>
    personalOfText(t, (id && dir.memberById.get(id)?.name) || t("channel.unknownPerson"));
  const holders = (ids: string[]) =>
    ids.map((id) => dir.agentById.get(id)).filter((a): a is NonNullable<typeof a> => Boolean(a));
  const remove = (name: string, run: (done: { onSuccess: () => void; onError: (e: unknown) => void }) => void) =>
    confirmAction({
      title: t("connectors.personal.removeTitle", { name }),
      action: t("connectors.personal.remove"),
      onConfirm: () =>
        run({
          onSuccess: () => toast({ title: t("mobile.connectors.disconnected", { name }), icon: "check" }),
          onError: failed,
        }),
    });
  const offAgent = (item: ConnectedItem, name: string) =>
    chooseAction(
      t("connectors.personal.takeOffTitle", { name }),
      holders(item.agentIds).map((a) => ({
        label: a.name,
        onPress: () =>
          takeOff.mutate(
            { connectionId: item.id, agentId: a.id },
            {
              onSuccess: () =>
                toast({ title: t("connectors.personal.takenOff", { name, agent: a.name }), icon: "check" }),
              onError: failed,
            },
          ),
      })),
      t("common.cancel"),
      { question: true },
    );
  const actions = (item: ConnectedItem) => {
    const name = itemName(t, item);
    chooseAction(
      name,
      [
        ...(item.agentIds.length > 0
          ? [{ label: t("connectors.personal.takeOff"), onPress: () => offAgent(item, name) }]
          : []),
        {
          label: t("connectors.personal.remove"),
          destructive: true,
          onPress: () =>
            remove(name, (done) =>
              item.custom ? removeServer.mutate(item.id, done) : removeConnection.mutate(item.id, done),
            ),
        },
      ],
      t("common.cancel"),
    );
  };
  const usedBy = (ids: string[]) =>
    holders(ids)
      .map((a) => a.name)
      .join(", ");
  return (
    <>
      <GroupedHeader note={String(items.length + mailboxes.length)}>{t("connectors.personal.others")}</GroupedHeader>
      <View style={styles.others}>
        <GroupedList>
          {mailboxes.map((m) => {
            const name = mailboxName(t, m);
            return (
              <GroupedRow
                key={`mail-${m.id}`}
                icon="mail"
                label={name}
                sub={ownerOf(m.ownerUserId)}
                labelLines={0}
                subLines={0}
                {...(m.agents.length > 0 ? { below: <UsedBy names={usedBy(m.agents.map((a) => a.agentId))} /> } : {})}
                more
                disabled={busy}
                // The same choice a connection's row opens, with only Remover: a mailbox has no take-off here.
                onPress={() =>
                  chooseAction(
                    name,
                    [
                      {
                        label: t("connectors.personal.remove"),
                        destructive: true,
                        onPress: () => remove(name, (done) => removeMail.mutate(m.id, done)),
                      },
                    ],
                    t("common.cancel"),
                  )
                }
              />
            );
          })}
          {items.map((item) => (
            <GroupedRow
              key={item.id}
              logo={<ConnectorIcon def={item.def} image={item.image} label={itemName(t, item)} size="row" />}
              label={itemName(t, item)}
              sub={ownerOf(item.ownerUserId)}
              labelLines={0}
              subLines={0}
              {...(item.agentIds.length > 0 ? { below: <UsedBy names={usedBy(item.agentIds)} /> } : {})}
              more
              disabled={busy}
              onPress={() => actions(item)}
            />
          ))}
        </GroupedList>
      </View>
    </>
  );
}

/** The agents that hold someone else's connection, wrapping as the row needs. */
function UsedBy({ names }: { names: string }) {
  return (
    <Text variant="footnote" tone="faint">
      {names}
    </Text>
  );
}

/**
 * A connection in the grouped list: its mark, its name, and under it its account (or how many tools it gives) and that
 * its access is restricted (`closed`); when it waits on the person (its sign-in stopped working, or its tools couldn't be
 * read), that, in amber, in their place. A tap opens it.
 */
function ConnectedRow({ item, closed, onPress }: { item: ConnectedItem; closed: string | null; onPress: () => void }) {
  const { t } = useTranslation();
  const name = itemName(t, item);
  const why = needsText(t, itemState(item));
  const about = item.account ?? (item.tools > 0 ? t("connectors.toolsCount", { count: item.tools }) : null);
  const fact = [about, closed].filter(Boolean).join(" · ");
  return (
    <GroupedRow
      logo={<ConnectorIcon def={connectionBrand(item)} image={item.image} label={name} size="row" />}
      label={name}
      {...(why ? { sub: why, subTone: "amber" as const } : fact ? { sub: fact } : {})}
      chevron
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  tabs: { paddingHorizontal: SCREEN_X, paddingBottom: SPACE[3] },
  group: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4] },
  others: { paddingHorizontal: SCREEN_X },
  usage: { paddingHorizontal: SCREEN_X, paddingBottom: SPACE[2] },
});
