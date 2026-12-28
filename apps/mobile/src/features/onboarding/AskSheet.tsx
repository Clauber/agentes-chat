import type { FirstAgents, FirstAgentsInput } from "@agenteschat/client";
import { useApps, useFirstAgents, useMe, usePasteFirstAgents } from "@agenteschat/client";
import type { AppClient, GuideStep } from "@agenteschat/client/lib/app-clients";
import { aiAppAsk, appMark } from "@agenteschat/client/lib/apps";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  APPS_POLL_MS,
  ASK_CLIENTS,
  type AskVariant,
  askPrompt,
  makerOf,
  PROPOSALS_POLL_MS,
  pastedProposal,
  STUCK_MS,
} from "@agenteschat/client/lib/first-ask";
import type { ImportCard } from "@agenteschat/client/lib/import/flow";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, StyleSheet, View } from "react-native";
import { PixelOrbit } from "@/agent/PixelOrbit";
import {
  Button,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Icon,
  ProviderLogo,
  ROW_ICON,
  SheetFoot,
  SheetTitle,
  Text,
  useTheme,
} from "@/ui";
import { AuthField } from "@/ui/auth/AuthField";
import { IMPORT_LOGO } from "../agents/import-logos";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";

/*
 * "Ask your AI" on the phone's work step (ADR 0264's addendum; the web's "Start from what you already use"): the
 * person's AI suggests the first agent (ADR 0119), or agents come from another app (the import, in the workspace).
 * One sheet, a page at a time: the list, then the AI picked, with connecting agentes.chat in it, the request to paste in
 * a new conversation with it, the wait for its proposal, and the way without a connector (its answer pasted back).
 */

/** The AIs the list names, the most used first; the rest are "Outra IA". */
const NAMED_AIS = ["claude", "chatgpt", "gemini", "grok"] as const;
/** The apps the list names (the import's cards, with the import's own names); the rest are "Outro app". */
export const NAMED_APPS = [
  { card: "openclaw", name: "OpenClaw" },
  { card: "hermes", name: "Hermes Agent" },
  { card: "grok-bot", name: "Grok Bot" },
  { card: "openmausbot", name: "OpenMausBot" },
] as const satisfies readonly { card: Exclude<ImportCard, "other" | "agenteschat">; name: string }[];

/** Where each AI's own app opens on the phone: its site's address, which its app takes when it is installed. */
const AI_OPENS: Record<string, string> = {
  chatgpt: "https://chatgpt.com/",
  gemini: "https://gemini.google.com/app",
  claude: "https://claude.ai/new",
  grok: "https://grok.com/",
  perplexity: "https://www.perplexity.ai/",
  le_chat: "https://chat.mistral.ai/chat",
};
export const aiOpens = (client: Pick<AppClient, "id">): string | null => AI_OPENS[client.id] ?? null;

const named = (id: string) => ASK_CLIENTS.find((c) => c.id === id);
export const namedAis = (): AppClient[] => NAMED_AIS.flatMap((id) => named(id) ?? []);
export const otherAis = (): AppClient[] => ASK_CLIENTS.filter((c) => !(NAMED_AIS as readonly string[]).includes(c.id));

/** An AI's mark, or the plug for one without. */
export function AiMark({
  client,
  size = "sm",
}: {
  client: Pick<AppClient, "mark">;
  size?: "xs" | "chip" | "sm" | "row";
}) {
  const { colors: c } = useTheme();
  return client.mark ? (
    <ProviderLogo id={client.mark} size={size} />
  ) : (
    <Icon
      name="plug"
      size={size === "row" ? ROW_ICON : size === "sm" ? 18 : 14}
      color={size === "row" ? c.ink2 : c.muted}
    />
  );
}

/** An import source's logo (its light or dark file). */
function AppLogo({ card, size = 30 }: { card: (typeof NAMED_APPS)[number]["card"]; size?: number }) {
  const { scheme } = useTheme();
  const logo = IMPORT_LOGO[card];
  return (
    <Image
      source={scheme === "dark" && logo.dark ? logo.dark : logo.light}
      style={{ width: size, height: size, borderRadius: size * 0.3 }}
      contentFit="contain"
    />
  );
}

/** The list (the first page): the AIs that suggest the first agent, then the apps whose agents come along. */
export function AskListView({
  onAi,
  onMoreAi,
  onApp,
}: {
  onAi: (client: AppClient) => void;
  onMoreAi: () => void;
  /** An app's agents, brought in the workspace's import (`null`: another app). */
  onApp: (card: ImportCard | null) => void;
}) {
  const { t } = useTranslation();
  const ais = namedAis();
  return (
    <>
      <SheetTitle title={t("onboarding.areas.startTitle")} />
      <View>
        <GroupedHeader>{t("onboarding.areas.startAi")}</GroupedHeader>
        <GroupedList>
          {ais.map((c) => (
            <GroupedRow
              key={c.id}
              logo={<AiMark client={c} size="row" />}
              label={c.name ?? ""}
              chevron
              onPress={() => onAi(c)}
            />
          ))}
          <GroupedRow icon="more" label={t("onboarding.areas.startMoreAi")} chevron onPress={onMoreAi} />
        </GroupedList>
      </View>
      <View>
        <GroupedHeader>{t("onboarding.areas.startApps")}</GroupedHeader>
        <GroupedList>
          {NAMED_APPS.map((a) => (
            <GroupedRow
              key={a.card}
              logo={<AppLogo card={a.card} size={ROW_ICON} />}
              label={a.name}
              chevron
              onPress={() => onApp(a.card)}
            />
          ))}
          <GroupedRow icon="more" label={t("onboarding.areas.startMoreApp")} chevron onPress={() => onApp(null)} />
        </GroupedList>
      </View>
    </>
  );
}

/** "Outra IA": every other assistant the ask knows. */
export function MoreAisView({ onAi }: { onAi: (client: AppClient) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <SheetTitle title={t("onboarding.areas.startMoreAi")} />
      <GroupedList>
        {otherAis().map((c) => (
          <GroupedRow
            key={c.id}
            logo={<AiMark client={c} size="row" />}
            label={c.name ?? t("apps.dialog.client.other")}
            chevron
            onPress={() => onAi(c)}
          />
        ))}
      </GroupedList>
    </>
  );
}

/** A tag of the markup the web draws (`<code>`, `</b>`). */
const TAG = /<\/?[a-z]+>/g;

/**
 * A guide step's words, plain: the markup the web draws left out, again until none is left, so no tag stays half-cut
 * by one pass (`<co<b>de>`).
 */
export const guideWords = (t: TFunction, step: GuideStep) => {
  let words: string = t(`apps.dialog.${step.text}`, { access: t("apps.consent.manage"), ...step.vars });
  let before: string;
  do {
    before = words;
    words = words.replace(TAG, "");
  } while (words !== before);
  return words;
};

/** What the AI page shows, read by `AskAi` or given by a preview. */
export interface AskAiState {
  client: AppClient;
  /** agentes.chat is connected in this AI already. */
  connected: boolean;
  /** This server's address for the AI to connect to; null where it can't (`note` says why). */
  url: string | null;
  note: string | null;
  prompt: string;
  /** Without a connector: the request asks for an answer to paste here. */
  byPaste: boolean;
  /** Nothing came after a while: what to check. */
  late: boolean;
}

/**
 * One AI picked (the second page): (1) connecting agentes.chat in it, done once the person has an app connected here,
 * its own guide otherwise; (2) the request to paste in a new conversation, copied in one tap; the wait for its proposal;
 * and at the foot the AI's own app and "Sem conector? Cole a resposta" (its answer, pasted back, then Ler).
 */
export function AskAiView({
  state,
  copied,
  onCopy,
  onCopyText,
  onOpen,
  onTogglePaste,
  answer,
}: {
  state: AskAiState;
  copied: boolean;
  onCopy: () => void;
  onCopyText: (text: string) => void;
  /** Opens the AI's own app, where it has one. */
  onOpen: (() => void) | null;
  onTogglePaste: (() => void) | null;
  answer: {
    text: string;
    onText: (v: string) => void;
    error: string | null;
    reading: boolean;
    onRead: () => void;
  } | null;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const { client, connected, url, note, prompt, byPaste, late } = state;
  const app = client.name ?? t("apps.dialog.client.other");
  const guide = url ? client.guide(url).steps.filter((s) => !s.install && !s.token) : [];
  const number = (n: number) => (
    <View style={[styles.number, { backgroundColor: c.sunken }]}>
      <Text variant="footnote" tone="ink2" style={styles.bold}>
        {String(n)}
      </Text>
    </View>
  );
  return (
    <>
      <SheetTitle
        {...(client.mark ? { leading: <ProviderLogo id={client.mark} size="head" /> } : {})}
        title={t("mobile.onb.askTitle", { app })}
      />
      <Text variant="body" tone="ink2">
        {t("onboarding.ask.lead")}
      </Text>
      <GroupedList>
        {byPaste ? null : (
          <GroupedRow
            leading={number(1)}
            label={t("onboarding.ask.connect")}
            {...(connected
              ? {
                  value: t("onboarding.ask.connected"),
                  valueTone: "ok" as const,
                  valueLeading: <Icon name="check" size={16} color={c.ok} />,
                }
              : {
                  below: (
                    <View style={styles.guide}>
                      {guide.map((s) => (
                        <View key={`${s.text}${s.code ?? ""}`} style={styles.guideStep}>
                          <Text variant="footnote" tone="muted">
                            {guideWords(t, s)}
                          </Text>
                          {s.open || s.address || s.code ? (
                            <View style={styles.guideActs}>
                              {s.open ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  label={t("mobile.onb.guideOpen")}
                                  onPress={() => void Linking.openURL(s.open ?? "")}
                                />
                              ) : null}
                              {s.address && url ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon="copy"
                                  label={t("common.copy")}
                                  onPress={() => onCopyText(url)}
                                />
                              ) : null}
                              {s.code ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon="copy"
                                  label={t("common.copy")}
                                  onPress={() => onCopyText(s.code ?? "")}
                                />
                              ) : null}
                            </View>
                          ) : null}
                        </View>
                      ))}
                      {note ? (
                        <Text variant="footnote" tone="faint">
                          {note}
                        </Text>
                      ) : null}
                    </View>
                  ),
                })}
          />
        )}
        <GroupedRow
          leading={number(byPaste ? 1 : 2)}
          label={t(byPaste ? "onboarding.ask.pasteJson" : "onboarding.ask.paste", { app })}
          below={
            <View style={styles.guide}>
              <View style={[styles.prompt, { backgroundColor: c.sunken }]}>
                <Text variant="footnote" tone="muted" numberOfLines={4} selectable>
                  {prompt}
                </Text>
              </View>
              <View style={styles.guideActs}>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={copied ? "check" : "copy"}
                  label={copied ? t("common.copied") : t("onboarding.ask.copy")}
                  onPress={onCopy}
                />
              </View>
            </View>
          }
        />
        {answer ? (
          <GroupedRow
            leading={number(2)}
            label={t("onboarding.ask.answer", { app })}
            below={
              <View style={styles.guide}>
                <AuthField
                  value={answer.text}
                  onChangeText={answer.onText}
                  placeholder={t("onboarding.ask.answerPlaceholder")}
                  accessibilityLabel={t("onboarding.ask.answer", { app })}
                  multiline
                  minHeight={96}
                  autoCorrect={false}
                  spellCheck={false}
                />
                {answer.error ? (
                  <Text variant="footnote" tone="danger" accessibilityLiveRegion="polite">
                    {answer.error}
                  </Text>
                ) : null}
              </View>
            }
          />
        ) : null}
      </GroupedList>
      {byPaste ? null : (
        <View style={styles.wait} accessibilityLiveRegion="polite">
          <PixelOrbit color="sky" size={14} />
          <Text variant="footnote" tone="muted" style={styles.grow}>
            {t("onboarding.ask.waiting", { app })}
          </Text>
        </View>
      )}
      {late && !byPaste ? (
        <Text variant="footnote" tone="faint">
          {t("onboarding.ask.stuck")}
        </Text>
      ) : null}
      <SheetFoot>
        {answer ? (
          <Button
            variant="primary"
            wide
            label={t("onboarding.ask.read")}
            disabled={!answer.text.trim()}
            loading={answer.reading}
            onPress={answer.onRead}
          />
        ) : onOpen && !byPaste ? (
          <Button variant="primary" wide label={t("mobile.onb.askOpen", { app })} onPress={onOpen} />
        ) : null}
        {onTogglePaste ? (
          <Button
            variant="secondary"
            wide
            label={t(byPaste ? "onboarding.ask.useConnector" : "onboarding.ask.noConnector")}
            onPress={onTogglePaste}
          />
        ) : null}
      </SheetFoot>
    </>
  );
}

/**
 * The AI page with its reads: the person's apps (connected or not, asked again while it shows), this server's address,
 * the proposals as they arrive (only one that came after it opened), and the answer pasted back. `onProposal`: what
 * the AI sent, to make the first agent from.
 */
export function AskAi({
  orgId,
  variant,
  org,
  client,
  onProposal,
}: {
  orgId: string;
  variant: AskVariant;
  org: string;
  client: AppClient;
  onProposal: (proposal: FirstAgents, client: AppClient) => void;
}) {
  const { t, i18n } = useTranslation();
  const apps = useApps(orgId, false, APPS_POLL_MS);
  const standing = useMe().data?.organizations.find((o) => o.id === orgId)?.standing;
  const mcp = aiAppAsk(t, apps.data, standing);
  const mine = apps.data?.apps ?? [];
  const connected = mine.some((a) => {
    const m = appMark(a);
    return m.kind !== "brand" || makerOf(m.id) === makerOf(client.mark);
  });
  const [pasting, setPasting] = useState(false);
  const unavailable = apps.isError || (mcp !== null && !mcp.available);
  const byPaste = pasting || unavailable;

  // A proposal that arrives after the page opened (the one there before is not this request's answer).
  const proposals = useFirstAgents(orgId, { poll: PROPOSALS_POLL_MS });
  const latest = proposals.data ?? null;
  const seen = useRef<string | null | undefined>(undefined);
  const arrived = useRef(onProposal);
  arrived.current = onProposal;
  useEffect(() => {
    if (proposals.data === undefined) return;
    const id = latest?.id ?? null;
    if (seen.current === undefined) {
      seen.current = id;
      return;
    }
    if (!latest || id === seen.current || latest.picked !== null || latest.options.length === 0) return;
    seen.current = id;
    arrived.current(latest, client);
  }, [proposals.data, latest, client]);

  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), STUCK_MS);
    return () => clearTimeout(timer);
  }, []);

  const [copied, setCopied] = useState(false);
  const copyText = (text: string) => {
    void Clipboard.setStringAsync(text).then(() => successHaptic());
  };
  const prompt = askPrompt(t, variant, org, byPaste);
  const paste = usePasteFirstAgents(orgId);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const read = () => {
    const body = pastedProposal(text);
    if (!body) return setBad(true);
    setBad(false);
    paste.mutate(body as FirstAgentsInput, { onSuccess: (p) => onProposal(p, client) });
  };
  const opens = aiOpens(client);
  return (
    <AskAiView
      state={{
        client,
        connected,
        url: mcp?.available ? mcp.url : null,
        note: mcp && !mcp.available ? mcp.note : null,
        prompt,
        byPaste,
        late,
      }}
      copied={copied}
      onCopy={() => {
        copyText(prompt);
        setCopied(true);
      }}
      onCopyText={copyText}
      onOpen={opens ? () => void Linking.openURL(opens) : null}
      onTogglePaste={unavailable ? null : () => setPasting(!pasting)}
      answer={
        byPaste
          ? {
              text,
              onText: (v) => {
                setText(v);
                setBad(false);
                paste.reset();
              },
              error: bad ? t("onboarding.ask.notJson") : paste.error ? errorText(t, paste.error, i18n.language) : null,
              reading: paste.isPending,
              onRead: read,
            }
          : null
      }
    />
  );
}

/**
 * Opens the ask's sheets over the work step: the list, an AI's page over it, "Outra IA"'s list. `onApp`: an app's
 * agents, brought in the workspace's import.
 */
export function useAskSheet({
  orgId,
  variant,
  org,
  onProposal,
  onApp,
}: {
  orgId: string;
  variant: AskVariant;
  org: string;
  onProposal: (proposal: FirstAgents, client: AppClient) => void;
  onApp: (card: ImportCard | null) => void;
}) {
  const sheet = useSheet();
  const ai = (client: AppClient) =>
    sheet.push(
      <AskAi
        orgId={orgId}
        variant={variant}
        org={org}
        client={client}
        onProposal={(p, c) => {
          sheet.close();
          onProposal(p, c);
        }}
      />,
    );
  return () =>
    sheet.open(
      <AskListView
        onAi={ai}
        onMoreAi={() => sheet.push(<MoreAisView onAi={ai} />)}
        onApp={(card) => sheet.close(() => onApp(card))}
      />,
    );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  bold: { fontWeight: "600" },
  number: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  guide: { gap: 8, paddingTop: 8 },
  guideStep: { gap: 8 },
  guideActs: { flexDirection: "row", gap: 8 },
  prompt: { borderRadius: 12, padding: 12 },
  wait: { flexDirection: "row", alignItems: "center", gap: 8 },
});
