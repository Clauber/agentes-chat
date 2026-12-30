import {
  type ConnectorDef,
  useCatalog,
  useConnections,
  useCustomServers,
  useGitHubApp,
  useMembers,
} from "@agenteschat/client";
import { brandLook } from "@agenteschat/client/lib/brand-look";
import { composioConnectText } from "@agenteschat/client/lib/composio";
import {
  accountUnchecked,
  connectedItems,
  connectionReplaced,
  itemName,
  personalAllowed,
  replacesText,
} from "@agenteschat/client/lib/connected";
import { MCP_ICON, signInUnreachable } from "@agenteschat/client/lib/connector-use";
import {
  isGitHostAddress,
  KEY_GUIDES,
  type KeyGuideId,
  keyGuideOf,
  keyPageOf,
  ownServerUrl,
  sameServer,
} from "@agenteschat/client/lib/custom-tools";
import { useHeldWhile } from "@agenteschat/client/lib/hold";
import { useOwnApp } from "@agenteschat/client/lib/own-app";
import { can } from "@agenteschat/client/lib/permissions";
import {
  BLANK_HEADER,
  connectProblemField,
  connectsWithoutKey,
  type HeaderRefused,
  type HeaderRow,
  headerRefused,
  headersToSend,
  savedHeadersUnreadable,
} from "@agenteschat/client/lib/request-headers";
import { connectorBrand, connectorName } from "@agenteschat/client/lib/scopes";
import { siteHost } from "@agenteschat/client/lib/secret-requests";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  CARD_PAD,
  CODE_INPUT,
  CodeWords,
  EmptyState,
  FacePile,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  GroupedTextField,
  Segmented,
  SkeletonList,
  Text,
  UnderGroup,
  useTheme,
} from "@/ui";
import { router } from "@/ui/navigation";
import { Gap, NEXT_FIELD, SettingsPage } from "../settings/parts";
import { useAskAdmin } from "../shared/AdminAsk";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { errorHaptic, goBack } from "../shared/parts";
import { BrandArt } from "./BrandArt";
import { ConnectorIcon, MARK_SHADOW } from "./ConnectorIcon";
import { type ConnectEnd, type NeedsKey, NOBODY, useConnectActions } from "./connect";
import {
  type ConnectTarget,
  connectHow,
  connectsAsOwn,
  connectsByAddress,
  connectsViaComposio,
  isHttpsUrl,
  needsKeyText,
  refusedApp,
} from "./logic";
import { connectorsHref } from "./nav";
import { OwnClient, OwnClientExtras } from "./OwnClient";
import { Problem } from "./Problem";
import { RequestHeaders } from "./RequestHeaders";

/** The route's params: what to connect (`def`, or the account `id` with its `mode`) and what to say first. */
export interface ConnectFormParams {
  def?: string;
  initialAgentIds?: string;
  /** The agents picked before connecting, or `NOBODY`. */
  giveTo?: string;
  packagePath?: string;
  mcpUrl?: string;
  id?: string;
  mode?: string;
  account?: string;
  personal?: string;
  /** A server answered it needs a key: `not_approved` (only apps it approved), or `key`. */
  why?: string;
  detail?: string;
  /** "unreachable": the server would let in this server's CIMD document, but `PUBLIC_URL` isn't public https. */
  cimd?: string;
  problem?: string;
  /** "1": opened for its advanced settings. */
  advanced?: string;
}

/**
 * What connecting can't assume, on a screen of its own pushed over where "Conectar" was (ADR 0016 addendum of
 * 2026-12-10): a key, for a service with no sign-in page here, an account that signed in with one, or a server that
 * answered it needs one; X's consent before agents post for the person; the workspace's own OAuth app for a server
 * that lets in only apps it approved. Its fields only, the rest assumed as everywhere else and changed under
 * "Configurações avançadas" (for whom, how to sign in, the request headers), which the service's page opens it on;
 * GitHub's app or an account where this server has the app. "Conectar" docked under it.
 */
export function ConnectFormScreen({ params }: { params: ConnectFormParams }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const catalog = useCatalog();
  const connections = useConnections(orgId);
  const servers = useCustomServers(orgId);
  const directory = useDirectory();
  const userId = useMeId();
  const initialAgentIds = params.initialAgentIds?.split(",");
  const items = connectedItems(connections.data ?? [], servers.data ?? [], catalog.data?.connectors ?? []);
  const item = params.id ? items.find((i) => i.id === params.id) : undefined;
  const def = params.def ? (catalog.data?.connectors.find((d) => d.id === params.def) ?? null) : (item?.def ?? null);
  const lists = connections.isPending || servers.isPending;
  const waiting = catalog.isPending || (params.id !== undefined && !item && lists);
  const failed = catalog.isError || connections.isError || servers.isError;
  const invalidPackage =
    initialAgentIds &&
    (params.id ||
      params.mode ||
      !userId ||
      initialAgentIds.length > 20 ||
      (def ? def.kind !== "remote_mcp" || !def.available : !params.mcpUrl || !isHttpsUrl(params.mcpUrl)) ||
      initialAgentIds.some((id) => directory.agentById.get(id)?.ownerUserId !== userId));
  const missing = invalidPackage || (params.id ? !item : params.def ? !def : false);
  if (waiting || missing) {
    return (
      <SettingsPage title={t("mobile.connectors.connect")}>
        {waiting ? (
          <SkeletonList rows={2} />
        ) : failed ? (
          <LoadFailed onRetry={() => void Promise.all([catalog.refetch(), connections.refetch(), servers.refetch()])} />
        ) : (
          <EmptyState size="inline" title={t("common.gone")} />
        )}
      </SettingsPage>
    );
  }
  const mode = params.mode === "add" || params.mode === "reconnect" ? params.mode : undefined;
  const needs: NeedsKey | null = params.why
    ? {
        status: "needs_key",
        ...(params.why === "not_approved" ? { reason: "not_approved" as const } : {}),
        ...(params.detail ? { detail: params.detail } : {}),
        ...(params.cimd === "unreachable" ? { cimdUnreachable: true as const } : {}),
      }
    : null;
  return (
    <Form
      target={{
        def,
        item,
        mode,
        account: params.account === "1",
        personal: !!initialAgentIds || params.personal === "1",
        initialAgentIds,
        giveTo: params.giveTo?.split(",").filter((id) => id !== NOBODY),
        packagePath: initialAgentIds ? params.packagePath : undefined,
        mcpUrl: initialAgentIds && !def ? params.mcpUrl : undefined,
      }}
      needs={needs}
      problem={params.problem ?? null}
      opened={params.advanced === "1"}
      catalog={catalog.data?.connectors ?? []}
    />
  );
}

/** How the form signs in: the service's page, a key, or the workspace's own OAuth app. */
type Way = "auto" | "key" | "own";

function Form({
  target,
  needs: given,
  problem,
  opened,
  catalog,
}: {
  target: ConnectTarget;
  needs: NeedsKey | null;
  problem: string | null;
  /** Opened for its advanced settings ("Configurações avançadas" on the service's page). */
  opened: boolean;
  catalog: ConnectorDef[];
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const c = useColors();
  const orgId = useOrgId();
  const actions = useConnectActions();
  const { def, item, mode, initialAgentIds } = target;
  const { scheme } = useTheme();
  const directory = useDirectory();
  const userId = useMeId();
  const admin = can(org, "manage_connectors");
  const members = useMembers(orgId).data?.length ?? 0;
  // For whom: only who may add the team's chooses, and only a new connection (an account keeps its owner).
  const forWhom = !initialAgentIds && !mode && admin && members > 1 && personalAllowed(def?.id ?? item?.def?.id);
  const [mine, setMine] = useState(Boolean(target.personal) || !admin);
  const own = connectsAsOwn({ ...target, personal: mine }, admin);
  const byAddress = connectsByAddress(target);
  const composio = connectsViaComposio(target);
  // GitHub where this server has the agentes.chat app: the app (the team's) or an account's sign-in.
  const githubApp = useGitHubApp(orgId, def?.id === "github");
  const appOffered =
    def?.id === "github" && !composio && !mode && !target.account && !own && githubApp.data?.installable === true;
  const [how, setHow] = useState<"app" | "account">("app");
  const viaApp = appOffered && how === "app";
  // An account of a server by address: its own address, whatever the catalog says.
  const fixed = item?.server?.serverUrl ?? target.mcpUrl ?? null;
  const [address, setAddress] = useState("");
  // A one-click server that also runs at an address of one's own (a self-hosted copy): typed under advanced settings.
  const ownAddressOffered = fixed === null && def?.kind === "remote_mcp" && def.address !== undefined && !composio;
  const ownAddress = ownAddressOffered ? address.trim() : "";
  const ownUrl = ownAddress && def ? ownServerUrl(def.serverUrl, ownAddress) : null;
  const serverUrl = fixed ?? ownUrl ?? def?.serverUrl ?? "";
  // The connection keeps the one-click server it is, so its tools are classed as that server's there too.
  const preset = ownUrl ? def?.id : item?.server?.preset;
  // Until the screen leaves: what it connected reaches the list first, and is no sign-in it replaces.
  const [sent, setSent] = useState(false);
  const busy = actions.busy || sent;
  // The sign-in a new one takes the place of: the account's own again, or the one a catalog service keeps.
  const connections = useConnections(orgId);
  const replaced = useHeldWhile(
    mode === "reconnect" && item?.server
      ? item.server
      : byAddress
        ? null
        : connectionReplaced(connections.data, def?.id, own ? userId : null),
    busy,
  );
  const listed =
    fixed === null ? def : (catalog.find((d) => d.kind === "remote_mcp" && sameServer(d.serverUrl, fixed)) ?? null);
  const name = def ? connectorName(t, def) : item ? itemName(t, item) : (serverUrl.split("/")[2] ?? serverUrl);
  const [needs, setNeeds] = useState(given);
  const signsIn = byAddress || (def !== null && connectHow(def) !== "key");
  // Nothing connects it here: only the line saying why shows, with no field and no button.
  const unreachable = signInUnreachable(needs, listed);
  // It lets in neither us nor the person's computer: an app of the workspace's own, or asking who can bring one.
  const refusal = refusedApp(needs);
  const canKey =
    !unreachable &&
    !composio &&
    (listed === null || listed.auth.includes("api_key") || (needs !== null && needs.reason !== "not_approved"));
  // The workspace's own OAuth app, for a server that lets in only apps it approved: who manages connectors sets it.
  const ownOffered = !unreachable && admin && byAddress && !composio;
  const ways: Way[] = [
    ...(signsIn && !needs ? (["auto"] as const) : []),
    ...(canKey ? (["key"] as const) : []),
    ...(ownOffered ? (["own"] as const) : []),
  ];
  // The service's page unless a key is what it takes: no page here, an account that signed in with one, or a server
  // that answered it needs one (refused for want of approval, an admin's own app).
  const wayAfter = (answer: NeedsKey): Way =>
    answer.reason === "not_approved" && ownOffered ? "own" : refusedApp(answer) ? "auto" : "key";
  const [way, setWay] = useState<Way>(() =>
    needs?.reason === "not_approved" && !signInUnreachable(needs, listed)
      ? wayAfter(needs)
      : (needs || (mode && item?.withKey) || !signsIn) && canKey
        ? "key"
        : "auto",
  );
  const askAdmin = useAskAdmin({ what: "connector", connector: listed?.id ?? serverUrl });
  // Who can't bring the workspace's app asks who can; a key, where one may work, is the quiet way beside it.
  const asksAdmin = refusal && !ownOffered;
  /** A sign-in with the workspace's own app was closed: its page may have shown an error. */
  const [back, setBack] = useState(false);
  const ownApp = useOwnApp(orgId, serverUrl, ownOffered && way === "own", name, listed?.id === "meta-ads");
  // Reconectar: the headers the account has, by name. They stay unless new ones are typed or "Remover" drops them.
  const savedHeaders = (mode === "reconnect" && item?.server?.headerNames) || [];
  // Refused, they go only with a key: a sign-in, which is what the workspace's own app is, can't carry them.
  const canHeaders =
    byAddress && !composio && (!refusal || way === "key") && (listed === null || savedHeaders.length > 0);
  const [headerRows, setHeaderRows] = useState<HeaderRow[]>(savedHeaders.length > 0 ? [] : [BLANK_HEADER]);
  const [dropSaved, setDropSaved] = useState(false);
  const [headersOpen, setHeadersOpen] = useState(savedHeaders.length > 0 || problem !== null);
  const [refused, setRefused] = useState<HeaderRefused | null>(null);
  // The saved headers couldn't be read: kept until the screen closes, so nothing brings "they stay" back.
  const [unreadable, setUnreadable] = useState<HeaderRefused | null>(null);
  const headers = canHeaders ? headersToSend(headerRows, dropSaved) : undefined;
  const sendsHeaders = canHeaders && (headers ? headers.length > 0 : savedHeaders.length > 0);
  // What is assumed, under "Configurações avançadas": for whom, how to sign in, the request headers.
  const hasAdvanced =
    !viaApp && !asksAdmin && (refusal || forWhom || ways.length > 1 || canHeaders || ownAddressOffered);
  const [advanced, setAdvanced] = useState(opened || problem !== null);
  // The steps of an app of one's own, once they are the way in, stay on top.
  const wayInAdvanced = hasAdvanced && advanced && ways.length > 1 && !(refusal && way === "own");
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(problem);
  /** What is wrong with the key, under its field until another is typed. */
  const [keyError, setKeyError] = useState<string | null>(null);
  // A Telegram bot connects with the token @BotFather gives, a Clarity project with its Data Export token: not an API
  // key, and each says where to get its own.
  const ownToken = def?.id === "telegram" || def?.id === "clarity" ? def.id : null;
  // A git host (GitLab, Bitbucket, a git server) connects with an access token, and may run at its own address.
  const gitHost = def?.id === "gitlab" || def?.id === "bitbucket" || def?.id === "git" ? def.id : null;
  const keyGuide = keyGuideOf(def?.kind === "remote_mcp" ? def.id : null);
  // A git host's address goes with its key; a one-click server's own address is its `serverUrl`.
  const gitAddress = def?.kind === "catalog" ? def.address : undefined;
  const typedAddress = gitAddress ? address.trim() : "";
  const keyPage = keyPageOf(def?.id, typedAddress);
  const keyLabel = ownToken
    ? t(`connectFlow.${ownToken}.token`)
    : gitHost
      ? t("connectFlow.git.token")
      : t("mobile.connectors.keyLabel", { name });
  const keyHelp = ownToken
    ? t(`connectFlow.${ownToken}.steps`)
    : gitHost
      ? t(`connectFlow.git.tokenHelp.${gitHost}`)
      : null;
  const connectionId = mode === "reconnect" && item?.custom ? item.id : undefined;
  const label = def ? def.label : item?.label;
  // What it is asked for, said under the title: the server's answer, or X's consent.
  const lead = needs
    ? needs.reason === "not_approved"
      ? needsKeyText(t, needs, name, { sentHeaders: sendsHeaders, ownApp: ownOffered, back })
      : t(sendsHeaders ? "connectFlow.headers.refused" : "connectorUse.asksKey", { host: name })
    : def?.id === "x"
      ? t("connectFlow.x.consent")
      : undefined;
  const title =
    mode === "reconnect"
      ? t("connectFlow.reconnectTitle", { name })
      : mode === "add"
        ? t("connectorUse.addAccountOf", { name })
        : name;

  const oops = (text: string) => {
    errorHaptic();
    setError(text);
  };
  const oopsKey = (text: string) => {
    errorHaptic();
    setKeyError(text);
  };
  const typeKey = (value: string) => {
    setKey(value);
    setKeyError(null);
  };
  /** Where a connect landed: a new sign-in that came back as another connection takes its screen's place. */
  let moved = false;
  const landing = {
    item,
    fromPackage: !!initialAgentIds,
    giveTo: target.giveTo,
    packagePath: target.packagePath,
    onMoved: (id: string) => {
      moved = true;
      router.dismissTo(connectorsHref(`/${encodeURIComponent(id)}`) as never);
    },
  };
  const ended = async (going: Promise<ConnectEnd>) => {
    setSent(true);
    const end = await going;
    if (end.kind === "done") {
      if (!moved) goBack();
      return;
    }
    setSent(false);
    if (end.kind === "closed") return setBack(end.ownApp === true);
    if (end.kind === "needsKey") {
      setNeeds(end.needs);
      if (signInUnreachable(end.needs, listed)) return setWay("auto");
      setWay(wayAfter(end.needs));
      // "Check their values": the headers it sent are in sight.
      if (sendsHeaders) {
        setAdvanced(true);
        setHeadersOpen(true);
      }
      return;
    }
    const refusal = headerRefused(headerRows, headers, end.error);
    if (!refusal) {
      return way === "key" && connectProblemField(end.error) === "key" ? oopsKey(end.text) : oops(end.text);
    }
    errorHaptic();
    setAdvanced(true);
    setHeadersOpen(true);
    // Its words stand where the saved names were said to stay. Nothing is removed for the person: connecting again
    // is refused again until they type the headers or choose Remover.
    if (savedHeadersUnreadable(end.error) && savedHeaders.length > 0) setUnreadable(refusal);
    else setRefused(refusal);
  };
  /** The service's page, or a server's: its headers go with it, the key is never asked here. */
  const signIn = async () => {
    setError(null);
    setRefused(null);
    if (viaApp) return ended(actions.installApp());
    if (ownAddress && !ownUrl) return oops(t("connectors.serverUrlInvalid"));
    if (byAddress) {
      return ended(
        actions.byAddress({ serverUrl, name, label, connectionId, headers, own, initialAgentIds, preset }, landing),
      );
    }
    if (def) return ended(actions.signIn(def, own, landing));
  };
  const submitKey = async () => {
    // Headers alone connect, and an account's saved ones are removed with no key: with none typed there is none to
    // check or to send.
    if (canHeaders && connectsWithoutKey(headers, savedHeaders) && key.trim() === "") return signIn();
    setError(null);
    setKeyError(null);
    setRefused(null);
    if (ownAddress && !ownUrl) return oops(t("connectors.serverUrlInvalid"));
    if (gitAddress && (typedAddress ? !isGitHostAddress(typedAddress) : gitAddress === "required")) {
      return oops(t("connectFlow.git.addressInvalid"));
    }
    if (key.trim().length < 8) return oopsKey(t("mobile.connectors.keyShort"));
    if (byAddress) {
      return ended(
        actions.byAddress(
          { serverUrl, name, label, apiKey: key.trim(), connectionId, headers, own, initialAgentIds, preset },
          landing,
        ),
      );
    }
    if (!def) return;
    return ended(
      actions.signInWithKey(
        { def, apiKey: key.trim(), serverUrl: typedAddress, own, again: mode === "reconnect" },
        landing,
      ),
    );
  };
  // The chosen way's fields: under "Como entrar" while the advanced settings show, else in sight on their own.
  const wayFields = viaApp ? null : way === "key" ? (
    <>
      {keyGuide ? <KeyGuide id={keyGuide} name={label ?? name} /> : null}
      <GroupedHeader>{keyLabel}</GroupedHeader>
      <GroupedList>
        {def?.address && gitHost ? (
          <GroupedTextField
            label={t("connectFlow.git.address")}
            hint={{
              name: t("common.about", { label: t("connectFlow.git.address") }),
              text: t(`connectFlow.git.addressHelp.${gitHost === "git" ? "git" : "gitlab"}`),
            }}
            value={address}
            onChangeText={setAddress}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={def.address === "optional" ? "https://gitlab.com" : "https://"}
            {...NEXT_FIELD}
          />
        ) : null}
        <KeyField value={key} onChange={typeKey} label={keyLabel} onSubmit={() => void submitKey()} />
      </GroupedList>
      {keyError ? <GroupedFooter wrong>{keyError}</GroupedFooter> : null}
      {keyPage ? (
        <UnderGroup>
          <Button
            variant="text"
            size="card"
            label={t("secret.items.help", { host: siteHost(keyPage) })}
            onPress={() => void WebBrowser.openBrowserAsync(keyPage)}
          />
        </UnderGroup>
      ) : null}
      {keyHelp ? <GroupedFooter>{keyHelp}</GroupedFooter> : null}
    </>
  ) : way === "own" ? (
    <View style={styles.block}>
      <OwnClient own={ownApp} service={listed} busy={busy} onSaved={() => void signIn()} />
    </View>
  ) : null;

  const mark = def ?? MCP_ICON;
  const guidance =
    !initialAgentIds || lead || way !== "auto"
      ? null
      : !def
        ? t("connectorUse.byAddress.text")
        : composio
          ? composioConnectText(t, def)
          : t("connectFlow.oauthHelp", { name: connectorBrand(def) });
  return (
    <SettingsPage
      title={initialAgentIds ? t("agentPackage.apps") : title}
      {...(lead ? { subtitle: lead } : {})}
      locked={busy}
      {...((way === "own" && !viaApp) || unreachable
        ? {}
        : {
            bottom:
              asksAdmin && way !== "key" ? (
                <Button variant="primary" wide icon="send" {...askAdmin} />
              ) : (
                <Button
                  variant="primary"
                  wide
                  label={viaApp ? t("githubApp.install") : t("mobile.connectors.connect")}
                  loading={busy}
                  // Off until a key is typed, as the vault's Connect is.
                  disabled={way === "key" && !viaApp && !key.trim()}
                  onPress={() => void (way === "key" && !viaApp ? submitKey() : signIn())}
                />
              ),
          })}
    >
      {initialAgentIds ? (
        <View style={styles.access}>
          <View style={[styles.cover, { backgroundColor: c.raised }]}>
            <View style={styles.pattern}>
              <BrandArt
                look={brandLook(mark.iconUrl, mark.brandColor)}
                template="pattern"
                surface={c.raised}
                dark={scheme === "dark"}
                words="down"
              />
            </View>
            <View style={styles.mark}>
              <ConnectorIcon def={mark} label={name} size={72} />
            </View>
            <Text variant="title2" style={styles.center}>
              {t("connectFlow.connectTitle", { name })}
            </Text>
            {!composio && (
              <Text selectable variant="footnote" tone="muted" style={styles.center}>
                {serverUrl}
              </Text>
            )}
            {guidance && <Text style={styles.center}>{guidance}</Text>}
          </View>
          <View style={styles.recipients}>
            <FacePile size={28} ground={c.bg}>
              {initialAgentIds.slice(0, 3).map((id) => (
                <AgentFace key={id} agentId={id} size={28} live={false} />
              ))}
            </FacePile>
            <Text variant="subhead">
              {t("agentPackage.grant", {
                agents: initialAgentIds.map((id) => `@${directory.agentById.get(id)?.handle}`).join(" · "),
              })}
            </Text>
          </View>
        </View>
      ) : null}
      {error ? (
        <View style={styles.block}>
          <Problem key={error} text={error} />
        </View>
      ) : null}
      {appOffered ? (
        <>
          <GroupedHeader>{t("connectFlow.github.how")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              label={t("connectFlow.github.app")}
              sub={t("connectFlow.github.appText")}
              subLines={3}
              checked={how === "app"}
              onPress={() => setHow("app")}
            />
            <GroupedRow
              label={t("connectFlow.github.account")}
              sub={t("connectFlow.github.accountText")}
              subLines={3}
              checked={how === "account"}
              onPress={() => setHow("account")}
            />
          </GroupedList>
          {viaApp ? <GroupedFooter>{t("connectFlow.github.appNote")}</GroupedFooter> : null}
        </>
      ) : null}
      {asksAdmin && canKey ? (
        <UnderGroup>
          <Button
            variant="text"
            size="sm"
            label={t("connectFlow.withKey")}
            expanded={way === "key"}
            onPress={() => setWay(way === "key" ? "auto" : "key")}
          />
        </UnderGroup>
      ) : null}
      {wayInAdvanced ? null : wayFields}
      {replaced ? (
        <GroupedFooter>
          {byAddress && accountUnchecked([item?.server])
            ? t("connectFlow.replaceUnchecked")
            : replacesText(t, replaced.accountLabel)}
        </GroupedFooter>
      ) : null}
      {hasAdvanced ? (
        <UnderGroup>
          <Button
            variant="text"
            size="sm"
            label={t("connectorUse.advanced")}
            expanded={advanced}
            onPress={() => setAdvanced(!advanced)}
          />
        </UnderGroup>
      ) : null}
      {hasAdvanced && advanced ? (
        <>
          {forWhom ? (
            <>
              <GroupedHeader>{t("connectors.personal.forWhom")}</GroupedHeader>
              <Segmented
                wide
                items={[
                  { key: "team", label: t(modeKey(org, "vault.tab.team")) },
                  { key: "me", label: t("vault.tab.personal") },
                ]}
                value={mine ? "me" : "team"}
                onChange={(k) => setMine(k === "me")}
              />
            </>
          ) : null}
          {ways.length > 1 ? (
            <>
              <GroupedHeader>{t("connectorUse.howIn")}</GroupedHeader>
              <Segmented
                wide
                items={ways.map((w) => ({ key: w, label: t(`connectorUse.how.${w}`) }))}
                value={way}
                onChange={(k) => {
                  setError(null);
                  setWay(k as Way);
                }}
              />
            </>
          ) : null}
          {ownAddressOffered ? (
            <>
              <Gap />
              <GroupedList>
                <GroupedTextField
                  label={t("connectFlow.ownAddress.label")}
                  hint={{
                    name: t("common.about", { label: t("connectFlow.ownAddress.label") }),
                    text: t("connectFlow.ownAddress.help", { name }),
                  }}
                  value={address}
                  onChangeText={setAddress}
                  keyboardType="url"
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={def?.serverUrl}
                />
              </GroupedList>
            </>
          ) : null}
          {wayInAdvanced ? wayFields : null}
          {way === "own" ? <OwnClientExtras own={ownApp} service={listed} detail={needs?.detail} /> : null}
          {canHeaders ? (
            <RequestHeaders
              rows={headerRows}
              saved={savedHeaders}
              dropSaved={dropSaved}
              open={headersOpen}
              refused={refused}
              unreadable={unreadable}
              onOpen={setHeadersOpen}
              onChange={(rows, drop) => {
                setHeaderRows(rows);
                setDropSaved(drop);
                setRefused(null);
              }}
            />
          ) : null}
        </>
      ) : null}
    </SettingsPage>
  );
}

/** The key's row: the field as a secret, "Colar" beside it while it is empty. */
export function KeyField({
  value,
  onChange,
  label,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  /** What its header says. */
  label: string;
  onSubmit: () => void;
}) {
  return (
    <GroupedTextField
      headed
      label={label}
      value={value}
      onChangeText={onChange}
      secureTextEntry
      textContentType="none"
      {...CODE_INPUT}
      returnKeyType="done"
      onSubmitEditing={onSubmit}
      end={value ? null : <PasteKey onPaste={onChange} />}
    />
  );
}

/** What the clipboard holds, into the field it stands in. */
export function PasteKey({ onPaste }: { onPaste: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    // A button keeps to its row's top (`alignSelf: flex-start`): its box holds it on the field's middle.
    <View>
      <Button
        variant="secondary"
        size="sm"
        label={t("mobile.connectors.paste")}
        onPress={() => void Clipboard.getStringAsync().then((v) => onPaste(v.trim()))}
      />
    </View>
  );
}

/** How to make the key at the vendor, step by step, and a button to where the steps start. */
function KeyGuide({ id, name }: { id: KeyGuideId; name: string }) {
  const { t } = useTranslation();
  return (
    <>
      <GroupedHeader>{t("connectFlow.keyGuide.title")}</GroupedHeader>
      <View style={styles.guide}>
        {(["1", "2", "3", "4"] as const).map((n) => (
          <Text key={n} variant="small" tone="muted">
            {`${n}. `}
            <CodeWords text={t(`connectFlow.keyGuide.${id}.${n}`)} />
          </Text>
        ))}
        <Button
          variant="secondary"
          label={t("connectFlow.keyGuide.open", { name })}
          onPress={() => void WebBrowser.openBrowserAsync(KEY_GUIDES[id])}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  access: { gap: 16, paddingTop: 16 },
  cover: {
    alignItems: "center",
    gap: 8,
    paddingHorizontal: CARD_PAD,
    paddingVertical: 24,
    borderRadius: 20,
    overflow: "hidden",
  },
  pattern: { position: "absolute", top: 0, left: 0, right: 0, height: 152 },
  mark: { borderRadius: 22, marginBottom: 4, boxShadow: MARK_SHADOW },
  center: { textAlign: "center" },
  recipients: { gap: 8, paddingHorizontal: 4 },
  // What isn't a grouped list (the own app's fields, what went wrong) keeps the lists' rhythm.
  block: { paddingTop: 16 },
  guide: { gap: 8, paddingHorizontal: 4 },
});
