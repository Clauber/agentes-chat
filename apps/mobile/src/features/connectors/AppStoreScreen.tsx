import { composioOffText } from "@agenteschat/client/lib/composio";
import { connectionOf, isMcpItem, itemName } from "@agenteschat/client/lib/connected";
import { isServerUrl } from "@agenteschat/client/lib/custom-tools";
import { choiceOf, MAIL_BRANDS } from "@agenteschat/client/lib/mail";
import { can } from "@agenteschat/client/lib/permissions";
import { matchesWords } from "@agenteschat/ui/search";
import { type ReactNode, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import {
  CHROME_MAX_SCALE,
  CodeWords,
  DOCK,
  Dock,
  Locked,
  PAGE_X,
  SectionHeader,
  Shelf,
  Text,
  useFontScale,
} from "@/ui";
import { router } from "@/ui/navigation";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { RoomyPage } from "@/ui/RoomyPage";
import { SPACE } from "@/ui/rhythm";
import { LoadFailed, NoResults } from "../shared/FirstUse";
import { useGrowingList, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { Loaded } from "../shared/parts";
import { useSearchDock } from "../shared/SearchDock";
import { SheetHostProvider } from "../shared/SheetHost";
import { AddressRow, AppRow, type HeldApp, HeldRow } from "./AppRow";
import { APP_TILE, AppTile, TileBones } from "./AppTile";
import { openCategory, useGallery } from "./ConnectorsScreen";
import { openAddress as openAddressScreen, openConnection } from "./connect";
import {
  type AppState,
  catalogShelves,
  connectionBrand,
  galleryTiles,
  itemState,
  SUGGESTED,
  searchStore,
  shelfState,
  suggestionsOf,
  tilesAcross,
} from "./logic";
import { MailboxSheet } from "./MailboxSheet";
import { CONNECTORS } from "./nav";
import type { StoreDef } from "./plugins";
import { useAppSaid, useStoreWords } from "./store-words";

/** A shelf holds this many rows of apps, and the way to the rest of them. */
const SHELF_ROWS = 2;
/** The categories drawn as the store opens, under what is connected and what it suggests: past the end of a phone's screen. */
const FIRST_SHELVES = 2;

/**
 * The app store on the phone (ADR 0016 addendum of 2026-12-13, ADR 0339): apps as a phone's own screen has them, a mark
 * and a name. First what is connected, a pixel on each and what waits for the person in front, leading to where it is
 * cared for ("Aplicativos"); then what the store suggests, and each category with a way to the whole of it. The glass
 * at the foot looks for one, by its name or by what it does: what is connected here opens its connection, any other
 * its own page, whose Conectar goes straight to its sign-in, and a pasted address connects the server that is there, as
 * the bar's "+" does. What isn't open yet is left out rather than shown dead. `personal`: whose apps it adds (Apps'
 * tab), else the team's for who manages apps and one's own for everyone else, as the web's store. `fromApps`: the way
 * back leads to what is connected already.
 */
export function AppStoreScreen({ personal, fromApps = false }: { personal?: boolean | undefined; fromApps?: boolean }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Store personal={personal} fromApps={fromApps} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Store({ personal: asked, fromApps }: { personal: boolean | undefined; fromApps: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  // Whose apps it adds: Apps' tab, else the team's for who manages apps and one's own for everyone else.
  const side = (asked ?? !can(org, "manage_connectors")) ? "personal" : "team";
  const {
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
    open,
    pluginCatalog,
    installs,
    plugins,
    coding,
    computerApps,
    openComputerApp,
    devices,
    maestri,
    pair,
  } = useGallery(side);
  const pull = usePullRefresh(async () => {
    await Promise.all([
      catalog.refetch(),
      connections.refetch(),
      servers.refetch(),
      devices.refetch(),
      ...(pair ? [maestri.refetch()] : []),
      mailAccounts.refetch(),
      // A refetch asks even where the query is off: plugins only for who manages apps.
      ...(manages ? [pluginCatalog.refetch(), installs.refetch()] : []),
    ]);
  });
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const search = useSearchDock(t("mobile.connectors.ask"), () => page.current?.scrollTo({ y: 0 }));
  const q = search.q.trim();
  const words = useStoreWords();
  const said = useAppSaid();
  const { items, mailboxes } = tabs;
  // Adding: the team's for who manages apps, one's own for everyone.
  const mayAdd = !frozen && (manages || personal);

  // What can be connected here and isn't: what isn't open yet isn't listed, a dead tile teaches nothing.
  const offered: StoreDef[] = useMemo(
    () => [
      ...coding,
      ...galleryTiles(list, items)
        .filter((x) => x.opens && !x.connected)
        .map((x) => x.def),
      ...plugins,
    ],
    [list, items, plugins, coding],
  );
  const shelves = useMemo(() => catalogShelves(offered), [offered]);
  const width = useContentWidth() - 2 * (useReadableSide() + PAGE_X);
  const { across, room } = tilesAcross(width, APP_TILE, useFontScale() > CHROME_MAX_SCALE);
  const most = across * SHELF_ROWS;
  const suggested = useMemo(() => {
    const opens = new Set(offered.map((d) => d.id));
    return suggestionsOf(list, items, SUGGESTED.length, plugins)
      .filter((d) => opens.has(d.id))
      .slice(0, most);
  }, [offered, list, items, plugins, most]);

  // What is connected, by the name it has here: mailboxes, services, servers by address, then the computers' apps.
  const held: HeldApp[] = [
    ...mailboxes.map((a) => ({
      key: a.id,
      name: a.label,
      line: a.address,
      def: MAIL_BRANDS[choiceOf(a)] ?? null,
      state: a.status === "needs_reconnect" ? ("reconnect" as const) : ("on" as const),
      open: () => sheet.open(<MailboxSheet accountId={a.id} />),
    })),
    ...[...items.filter((i) => !isMcpItem(i)), ...items.filter(isMcpItem)].map((item) => ({
      key: item.id,
      name: itemName(t, item),
      line: item.account,
      def: connectionBrand(item),
      image: item.image ?? null,
      state: itemState(item),
      of: list.find((d) => connectionOf(d, [item]))?.id,
      open: () => openConnection(item.id),
    })),
    ...computerApps.flatMap((app) =>
      app.targets.map((device) => ({
        key: `${app.id}:${device.id}`,
        // On two computers, the mark says the app and the name which.
        name: app.targets.length > 1 ? device.name : app.label,
        line: app.targets.length > 1 ? app.label : device.name,
        def: app,
        state: "on" as const,
        of: app.id,
        open: () => openComputerApp(app.provider, device.id),
      })),
    ),
  ];
  // What waits for the person comes first: past two rows of them it would be out of sight.
  const shown = [...held.filter((x) => x.state !== "on"), ...held.filter((x) => x.state === "on")].slice(0, most);

  // A search reads what is connected, the services and the plugins, best first (the web's ranking).
  const found: { def: StoreDef; state: AppState | null }[] = useMemo(
    () =>
      q
        ? searchStore(
            t,
            (key) => i18n.exists(key),
            [
              ...galleryTiles(list, items).filter((x) => x.opens),
              ...[...coding, ...plugins].map((def) => ({ def, state: shelfState(def) })),
            ],
            q,
          )
        : [],
    [list, q, items, t, i18n, plugins, coding],
  );
  // What the store doesn't know by that name: a server by its address, a mailbox, an account somebody named.
  const named = q ? held.filter((x) => matchesWords(x.name, q) && !found.some((f) => f.def.id === x.of)) : [];
  // Connecting by an address: the one typed in the search when it is one.
  const address = mayAdd && isServerUrl(q) ? q : undefined;
  const openAddress = () => openAddressScreen({ url: address, personal });
  // Without Composio here, the services that connect only through it are left out: admins read why.
  const composioOff = manages && !frozen ? composioOffText(t, list, SUGGESTED) : null;

  const loading = [catalog, connections, servers, mailAccounts, devices, maestri, pluginCatalog, installs].some(
    (query) => query.isLoading,
  );
  const { rows, more } = useGrowingList(side, FIRST_SHELVES);
  const grows = !loading && !q && shelves.length > rows;
  const tile = (def: StoreDef) => {
    const state = shelfState(def);
    return (
      <AppTile
        key={def.id}
        name={words.name(def)}
        said={said(def, state)}
        def={def}
        state={state}
        room={room}
        onPress={() => open(def)}
      />
    );
  };

  return (
    <PaperScreen
      title={t("appStore.title")}
      // A server the store doesn't list connects by its address, in the bar as every list's "+".
      {...(mayAdd
        ? { actions: [{ icon: "plus", sf: "plus", label: t("connectors.otherConnect"), onPress: openAddress }] }
        : {})}
      pull={pull}
      scroll={page}
      {...(grows ? { grows: { of: `${side}|${rows}`, more } } : {})}
      // There is nothing to look for in a store that didn't come.
      {...(failed && !catalog.data ? {} : { dock: <Dock shape={search.shape} />, dockHeight: DOCK.height })}
    >
      {loading ? (
        <TileBones across={across} />
      ) : failed && !catalog.data ? (
        <LoadFailed error={failed.error} onRetry={failed.retry} size="panel" />
      ) : (
        <Loaded>
          {/* The store is all here: only what is already connected isn't known. */}
          {failed ? <LoadFailed error={failed.error} onRetry={failed.retry} /> : null}
          {q ? (
            <>
              {address ? <AddressRow url={address} onPress={openAddress} /> : null}
              {named.map((app) => (
                <HeldRow key={app.key} app={app} />
              ))}
              <Locked when={frozen} readable keepKeyboard>
                {found.map(({ def, state }) => (
                  <AppRow key={def.id} def={def} state={state} onPress={() => open(def)} />
                ))}
              </Locked>
              {address || named.length + found.length > 0 ? null : (
                <NoResults
                  title={t("common.noMatch", { q })}
                  label={mayAdd ? t("connectors.otherConnect") : t("filters.clearSearch")}
                  onPress={mayAdd ? openAddress : search.clear}
                />
              )}
            </>
          ) : (
            <>
              {fromApps || shown.length === 0 ? null : (
                <Apps
                  title={t("mobile.connectors.connected")}
                  across={across}
                  {...(failed ? {} : { count: held.length })}
                  onAll={() => router.push(CONNECTORS as never)}
                >
                  {shown.map((app) => (
                    <AppTile
                      key={app.key}
                      name={app.name}
                      def={app.def ?? null}
                      image={app.image ?? null}
                      state={app.state}
                      room={room}
                      onPress={app.open}
                    />
                  ))}
                </Apps>
              )}
              <Locked when={frozen} readable>
                {suggested.length > 0 ? (
                  <Apps title={t("connectors.store.suggestions")} across={across}>
                    {suggested.map(tile)}
                  </Apps>
                ) : null}
                {shelves.slice(0, rows).map(({ key, defs }) => (
                  <Apps
                    key={key}
                    title={t(`connectors.category.${key}`)}
                    across={across}
                    {...(defs.length > most ? { onAll: () => openCategory(key, personal) } : {})}
                  >
                    {defs.slice(0, most).map(tile)}
                  </Apps>
                ))}
              </Locked>
            </>
          )}
          {composioOff && !grows ? (
            <Text variant="footnote" tone="muted" style={styles.note}>
              <CodeWords text={composioOff} />
            </Text>
          ) : null}
        </Loaded>
      )}
    </PaperScreen>
  );
}

/** Some apps under their heading, which says how many there are where that matters and leads to all of them. */
function Apps({
  title,
  count,
  across,
  onAll,
  children,
}: {
  title: string;
  count?: number;
  across: number;
  onAll?: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      <SectionHeader
        title={title}
        {...(count === undefined ? {} : { count })}
        {...(onAll ? { action: { label: t("mobile.connectors.seeAll"), said: true, onPress: onAll } } : {})}
      />
      <View style={styles.shelf}>
        <Shelf tile={APP_TILE} gap={SPACE[4]} across={across}>
          {children}
        </Shelf>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  shelf: { paddingHorizontal: PAGE_X, paddingTop: SPACE[1] },
  note: { paddingHorizontal: PAGE_X, paddingTop: SPACE[6] },
});
