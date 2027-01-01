import { useCatalog, useMembers } from "@agenteschat/client";
import { isServerUrl, sameServer } from "@agenteschat/client/lib/custom-tools";
import { errorCode } from "@agenteschat/client/lib/errors";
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
} from "@agenteschat/client/lib/request-headers";
import { connectorName } from "@agenteschat/client/lib/scopes";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOrg } from "@/providers/org";
import {
  Button,
  dockRoom,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedTextField,
  Locked,
  ProviderLogo,
  Segmented,
  Text,
  UnderGroup,
  useTheme,
} from "@/ui";
import { useBleed } from "@/ui/area";
import { DRAG_DISMISS } from "@/ui/auth/AuthScaffold";
import { BUTTON_SIZES } from "@/ui/Button";
import { PageFoot } from "@/ui/PageFoot";
import { SPACE } from "@/ui/rhythm";
import { SCROLL_BARS } from "@/ui/scroll-bars";
import { os } from "@/ui/Text";
import { codingAddress } from "../coding/logic";
import { NEXT_FIELD } from "../settings/parts";
import { useAskAdmin } from "../shared/AdminAsk";
import { useOrgId } from "../shared/hooks";
import { PaperBar, usePaper } from "../shared/PaperPage";
import { errorHaptic, goBack } from "../shared/parts";
import { BRAND_ART, BRAND_MARK, BrandHero } from "./BrandHero";
import { KeyField } from "./ConnectForm";
import { ConnectorIcon } from "./ConnectorIcon";
import { type ConnectEnd, type NeedsKey, useConnectActions } from "./connect";
import { MCP_MARK, needsKeyText, refusedApp } from "./logic";
import { OwnClient, OwnClientExtras } from "./OwnClient";
import { Problem } from "./Problem";
import { RequestHeaders } from "./RequestHeaders";

/** The plug's mark and its art's colors. */
const PLUG = { iconUrl: MCP_MARK, brandColor: null };

/** How the screen signs in: the server's page when it has one, a key, or the workspace's own OAuth app. */
type Way = "auto" | "key" | "own";

/** A server's host, its name until it says its own ("mcp.example.com"). */
const hostOf = (url: string) => url.replace(/^https?:\/\//i, "").split("/")[0] ?? "";

/**
 * "Conectar pelo endereço" (ADR 0016 addendum of 2026-12-10), as a service's page: the plug over its art, what it
 * does in a line, the address and "Conectar", which goes to the server's page when it has one. What is optional
 * waits under "Configurações avançadas": the name (the server's when left empty), for whom (who may choose), how to
 * sign in (the page, a key, or the workspace's own OAuth app for who manages connectors) with only that way's fields,
 * and the request headers sent with it (ADR 0186). A server that answers it needs a key turns the screen into its key:
 * its host as the title, saying so.
 */
export function AddressScreen({
  initialUrl,
  personal,
  codingApp,
}: {
  initialUrl: string;
  personal: boolean;
  codingApp?: string | undefined;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { colors: c } = useTheme();
  const insets = useSafeAreaInsets();
  const bleed = useBleed();
  const { paper, onScroll } = usePaper();
  const orgId = useOrgId();
  const members = useMembers(orgId).data?.length ?? 0;
  const actions = useConnectActions();
  const admin = can(org, "manage_connectors");
  const app = codingAddress(codingApp, initialUrl, admin && !personal);
  const [url, setUrl] = useState(initialUrl);
  const [label, setLabel] = useState("");
  const [mine, setMine] = useState(personal || !admin);
  const [way, setWay] = useState<Way>("auto");
  const [key, setKey] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [needs, setNeeds] = useState<NeedsKey | null>(null);
  const [headerRows, setHeaderRows] = useState<HeaderRow[]>([BLANK_HEADER]);
  const [headersOpen, setHeadersOpen] = useState(false);
  const [refused, setRefused] = useState<HeaderRefused | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What is wrong with the key, under its field until another is typed. */
  const [keyError, setKeyError] = useState<string | null>(null);
  /** Its vendor keeps services like agentes.chat out (`connector.closed_to_gateways`): no way to sign in to offer. */
  const [closed, setClosed] = useState(false);
  const address = url.trim();
  const host = hostOf(address);
  // Coding uses a team connection. The generic address form also offers a personal one.
  const forWhom = !app && admin && members > 1;
  const own = !app && (mine || !admin);
  // It lets in neither us nor the person's computer: an app of the workspace's own, or asking who can bring one.
  const refusal = refusedApp(needs);
  const asksAdmin = refusal && !admin;
  // Refused, they go only with a key: a sign-in, which is what the workspace's own app is, can't carry them.
  const canHeaders = !refusal || way === "key";
  const headers = canHeaders ? headersToSend(headerRows, false) : undefined;
  const sendsHeaders = (headers?.length ?? 0) > 0;
  /** A sign-in with the workspace's own app was closed: its page may have shown an error. */
  const [back, setBack] = useState(false);
  const known = useCatalog().data?.connectors.find((d) => sameServer(d.serverUrl, address)) ?? null;
  const service = known ? connectorName(t, known) : host;
  const ownApp = useOwnApp(
    orgId,
    address,
    admin && way === "own" && isServerUrl(address),
    service,
    known?.id === "meta-ads",
  );
  const askAdmin = useAskAdmin({ what: "connector", connector: known?.id ?? address });
  // Asked for a key, the server's page is no way in any more.
  const canKey = !(refusal && known) || known.auth.includes("api_key");
  const ways: Way[] = [
    ...(needs ? [] : (["auto"] as const)),
    ...(canKey ? (["key"] as const) : []),
    ...(admin ? (["own"] as const) : []),
  ];
  const busy = actions.busy;
  const asksKey = needs !== null && needs.reason !== "not_approved";
  // The steps of the workspace's own app stay in sight once they are the way in.
  const ownInSight = needs?.reason === "not_approved" && way === "own";
  // Its own app connects from its own form, and a closed service from nowhere.
  const acts = way !== "own" && !closed;
  const [foot, setFoot] = useState<number>(BUTTON_SIZES.md.height);

  const oops = (text: string) => {
    errorHaptic();
    setError(text);
  };
  const oopsKey = (text: string) => {
    errorHaptic();
    setKeyError(text);
  };
  const ended = (end: ConnectEnd) => {
    if (end.kind === "done") return goBack();
    if (end.kind === "closed") return setBack(end.ownApp === true);
    if (end.kind === "needsKey") {
      setNeeds(end.needs);
      const refused = refusedApp(end.needs);
      // Refused for want of approval, an admin's own app is the way in, and anyone else asks an admin.
      setWay(end.needs.reason === "not_approved" && admin ? "own" : refused ? "auto" : "key");
      if (refused) return;
      // "Check their values": the headers it sent are in sight.
      if (sendsHeaders) {
        setAdvanced(true);
        setHeadersOpen(true);
      }
      if (end.needs.reason === "not_approved") oops(needsKeyText(t, end.needs, host));
      return;
    }
    if (errorCode(end.error) === "connector.closed_to_gateways") {
      setClosed(true);
      setAdvanced(false);
      return oops(end.text);
    }
    const refusal = headerRefused(headerRows, headers, end.error);
    if (!refusal) {
      return way === "key" && connectProblemField(end.error) === "key" ? oopsKey(end.text) : oops(end.text);
    }
    errorHaptic();
    setAdvanced(true);
    setHeadersOpen(true);
    setRefused(refusal);
  };
  const submit = async () => {
    if (!isServerUrl(address)) return oops(t("mobile.connectors.addressInvalid"));
    setError(null);
    setKeyError(null);
    setRefused(null);
    const typed = way === "key" && !(connectsWithoutKey(headers, []) && key.trim() === "");
    if (typed && key.trim().length < 8) return oopsKey(t("mobile.connectors.keyShort"));
    const name = label.trim() || undefined;
    ended(
      await actions.byAddress({
        serverUrl: address,
        name: host,
        label: name,
        ...(typed ? { apiKey: key.trim() } : {}),
        headers,
        own,
      }),
    );
  };

  // Named after its server once there is an address.
  const keyLabel = host ? t("mobile.connectors.keyLabel", { name: host }) : t("connectorUse.how.key");
  const keyRows = (
    <>
      <GroupedHeader>{keyLabel}</GroupedHeader>
      <GroupedList>
        <KeyField
          value={key}
          onChange={(value) => {
            setKey(value);
            setKeyError(null);
          }}
          label={keyLabel}
          onSubmit={() => void submit()}
        />
      </GroupedList>
      {keyError ? <GroupedFooter wrong>{keyError}</GroupedFooter> : null}
    </>
  );

  const ownSteps = (
    <View style={styles.problem}>
      <OwnClient own={ownApp} service={known} busy={busy} onSaved={() => void submit()} />
    </View>
  );

  const title =
    asksKey && host
      ? host
      : app
        ? t("connectFlow.connectTitle", { name: app.label })
        : t("connectorUse.byAddress.title");
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <KeyboardAwareScrollView
        style={[styles.fill, bleed.out]}
        onScroll={onScroll}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={DRAG_DISMISS}
        showsVerticalScrollIndicator={SCROLL_BARS}
        bottomOffset={(acts ? foot : 0) + SPACE[6]}
        contentContainerStyle={[
          bleed.in,
          { paddingBottom: acts ? dockRoom(os, insets.bottom, foot) : insets.bottom + SPACE[8] },
        ]}
      >
        <BrandHero
          paper={paper}
          brand={PLUG}
          mark={
            app ? (
              <ProviderLogo id={app.id} size="hero" />
            ) : (
              <ConnectorIcon def={PLUG} label={host || "+"} size={BRAND_MARK} />
            )
          }
          lifted={!app}
          title={title}
        >
          <Text variant="small" tone="muted" style={styles.center} numberOfLines={app || refusal ? 0 : 3}>
            {asksKey
              ? t("connectorUse.asksKey", { host })
              : needs && refusal
                ? needsKeyText(t, needs, service, { ownApp: admin, back })
                : t(app?.setup ?? "connectorUse.byAddress.text")}
          </Text>
        </BrandHero>

        <Locked when={busy} style={styles.groups}>
          {error ? (
            <View style={styles.error}>
              <Problem key={error} text={error} />
            </View>
          ) : null}
          <GroupedList>
            <GroupedTextField
              label={t("mobile.connectors.addressLabel")}
              value={url}
              onChangeText={(v) => {
                setUrl(v);
                setError(null);
                // Another address is another server: what the last one answered no longer holds.
                setNeeds(null);
                setClosed(false);
                setBack(false);
                if ((way === "key" && !advanced) || needs) setWay("auto");
              }}
              placeholder="https://"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              // An address handed in (the search's, a card's) waits on Conectar, the keyboard down.
              autoFocus={!isServerUrl(initialUrl)}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={() => void submit()}
            />
          </GroupedList>
          {app ? <GroupedFooter>{t(app.access)}</GroupedFooter> : null}
          {ownInSight ? ownSteps : null}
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
          {/* Asked for a key (or refused its page to whoever can't bring the workspace's own app), the key is in
                sight at once, under the address. */}
          {needs && way === "key" && (!advanced || asksAdmin) ? keyRows : null}
          {closed || asksAdmin ? null : (
            <UnderGroup>
              <Button
                variant="text"
                size="sm"
                label={t("connectorUse.advanced")}
                expanded={advanced}
                onPress={() => setAdvanced(!advanced)}
              />
            </UnderGroup>
          )}
          {advanced && !asksAdmin ? (
            <>
              <GroupedHeader>{t("connectFlow.name")}</GroupedHeader>
              <GroupedList>
                <GroupedTextField
                  label={t("connectFlow.name")}
                  headed
                  value={label}
                  onChangeText={setLabel}
                  placeholder={host || undefined}
                  maxLength={80}
                  {...NEXT_FIELD}
                />
              </GroupedList>
              <GroupedFooter>{t("connectorUse.nameFromServer")}</GroupedFooter>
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
              {way === "key" ? keyRows : null}
              {way === "own" ? (
                isServerUrl(address) ? (
                  <>
                    {ownInSight ? null : ownSteps}
                    <OwnClientExtras own={ownApp} service={known} detail={needs?.detail} />
                  </>
                ) : (
                  <GroupedFooter>{t("mobile.connectors.addressInvalid")}</GroupedFooter>
                )
              ) : null}
              {canHeaders ? (
                <RequestHeaders
                  rows={headerRows}
                  saved={[]}
                  dropSaved={false}
                  open={headersOpen}
                  refused={refused}
                  unreadable={null}
                  onOpen={setHeadersOpen}
                  onChange={(rows) => {
                    setHeaderRows(rows);
                    setRefused(null);
                  }}
                />
              ) : null}
            </>
          ) : null}
        </Locked>
      </KeyboardAwareScrollView>
      {acts ? (
        <PageFoot height={foot} onHeight={setFoot}>
          {/* Off until there is an address to connect to, as every form's main action with nothing typed. */}
          {asksAdmin && way !== "key" ? (
            <Button variant="primary" wide icon="send" {...askAdmin} />
          ) : (
            <Button
              variant="primary"
              wide
              label={t("mobile.connectors.connect")}
              disabled={!address}
              loading={busy}
              onPress={() => void submit()}
            />
          )}
        </PageFoot>
      ) : null}
      <PaperBar paper={paper} title={title} cover={BRAND_ART} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { textAlign: "center" },
  // The grouped lists at the screen's sides, under the art.
  groups: { paddingHorizontal: 16 },
  // What isn't a grouped list (what went wrong, the own app's fields) keeps the lists' rhythm.
  problem: { paddingTop: 16 },
  error: { paddingVertical: 16 },
});
