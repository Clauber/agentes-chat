import type { Agent, MailAccount, MailConnectError, MailPolicy, MailProviders } from "@agenteschat/client";
import {
  keys,
  useAgentMail,
  useAgents,
  useMailAccounts,
  useMailAction,
  useMailProviders,
  useMailSuggestedAddresses,
  useRoutines,
  useWorkspaceApprovalsLevel,
} from "@agenteschat/client";
import { LEVELS, type Level } from "@agenteschat/client/lib/access-levels";
import { asksLine, sensitiveAsks } from "@agenteschat/client/lib/approvals-level";
import { canTalk, managesAgent } from "@agenteschat/client/lib/audience";
import { connectRoutineAgents } from "@agenteschat/client/lib/connect-routines";
import { errorText, knownErrorText } from "@agenteschat/client/lib/errors";
import {
  CUSTOM_PRESET,
  choiceOf,
  defaultPolicy,
  fromMailLevel,
  isAddress,
  MAIL_ACTIONS,
  MAIL_BRANDS,
  type MailChoice,
  mailAccessOf,
  mailActionsChanged,
  mailActionsFrom,
  mailboxName,
  mailChoiceName,
  mailErrorOf,
  mailReviewTools,
  normalizePolicy,
  notIcloudMail,
  onlyForOwner,
  setMailLevel,
  splitEmails,
} from "@agenteschat/client/lib/mail";
import { othersUseThrough } from "@agenteschat/client/lib/which-agent";
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Disclosure,
  Field,
  HintLine,
  Icon,
  InfoHint,
  Input,
  Locked,
  Segmented,
  Select,
  SettingNote,
  useUnsavedInDialog,
} from "@agenteschat/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { AddressList } from "@/components/AddressList";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useFlowAfter } from "@/components/app-store-context";
import { ConnectorIcon } from "@/components/ConnectorIcon";
import {
  offerTaken,
  type RoutineOffer,
  RoutineOfferRow,
  useRoutineOffer,
  useStartRoutine,
} from "@/components/ConnectRoutine";
import { useConnectHere } from "@/components/connect-here";
import { FlowTitle } from "@/components/FlowTitle";
import { ErrorState, LoadingList, useStepText } from "@/components/Loading";
import { MailRulesPanel } from "@/components/MailRules";
import { useOrg } from "@/components/org-context";
import { SocialMark } from "@/components/SocialButtons";
import { ToolLevelsView, ToolReview, type ToolReviewState } from "@/components/ToolReview";
import { type AgentPick, useConnectedNotice, WhichAgent } from "@/components/WhichAgent";
import { useDirectory } from "@/hooks/useDirectory";
import { useEdited } from "@/hooks/useEdited";
import { takesConnectorReturn } from "@/lib/desktop";
import { navigateAway } from "@/lib/navigate";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";

/**
 * People's mailboxes for agents (ADR 0038), in the connectors' own shapes:
 * catalog cards (Gmail, Outlook, iCloud, Outro email), one question as it
 * connects (which agent uses it), a connected row and "Reconectar".
 * Gmail/Outlook sign in on the provider's page; iCloud and the rest take an
 * app password. What it does, who uses it, each agent's rules and its other
 * addresses open from the row; the first three from "Ajustar" too.
 */

export { mailChoiceName };

/**
 * Gmail by app password: its own card on a server without Composio whose IMAP presets offer Gmail
 * (ADR 0038 addendum of 2026-11-20). With Composio, Gmail is the OAuth card.
 */
export const gmailByAppPassword = (providers: MailProviders | undefined) =>
  !!providers && !providers.composio && providers.imap && providers.presets.some((p) => p.id === "gmail");

/** The catalog cards this server can connect (Gmail/Outlook by OAuth need Composio; the rest IMAP). */
export function mailChoices(providers: MailProviders | undefined): MailChoice[] {
  if (!providers) return [];
  return [
    ...(providers.composio || gmailByAppPassword(providers) ? (["gmail"] as const) : []),
    ...(providers.composio ? (["outlook"] as const) : []),
    ...(providers.imap && providers.presets.some((p) => p.id === "icloud") ? (["icloud"] as const) : []),
    ...(providers.imap ? (["other"] as const) : []),
  ];
}

export function MailIcon({ choice, size = "md" }: { choice: MailChoice; size?: "sm" | "md" | "lg" | "line" }) {
  const { t } = useTranslation();
  if (choice === "other" && size === "line") return <Icon name="mail" size={14} />;
  if (choice === "other") {
    return (
      <span
        className={`connector-icon${size === "md" ? "" : ` connector-icon--${size}`} connector-icon--mono`}
        aria-hidden="true"
      >
        <Icon name="mail" />
      </span>
    );
  }
  return <ConnectorIcon def={MAIL_BRANDS[choice] ?? null} label={mailChoiceName(t, choice)} size={size} />;
}

/** How a mailbox connects, for the card's one tag: Gmail by app password, where there is no Composio, says so. */
export const mailAuthKind = (choice: MailChoice, providers?: MailProviders) =>
  choice === "outlook" || (choice === "gmail" && !gmailByAppPassword(providers)) ? "oneClick" : "appPassword";

export type MailFlowState =
  | { step: 0; choice: MailChoice }
  /** Connected: which agent uses it, or, back from a new sign-in of one agents have, that it is back. */
  | { step: "done"; account: MailAccount }
  /**
   * A connected one's: what it does, who uses it, each one's rules. `routineOff`: its routine was switched off as it
   * connected, so "Quem usa" offers it off.
   */
  | { step: 1 | 2; account: MailAccount; routineOff?: boolean }
  | { step: 3; account: MailAccount; agentIds: string[]; routineOff?: boolean };

/** The connect flow for a mailbox: the same dialog, steps and footer as the other connectors. */
export function MailConnectFlow({
  flow,
  onChange,
  onClose,
}: {
  flow: MailFlowState | null;
  onChange: (flow: MailFlowState) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const notice = useConnectedNotice();
  const after = useFlowAfter("mailFlow", onChange);
  const leave = useRef(() => {});
  const done = flow?.step === "done" ? flow.account : null;
  const accounts = useMailAccounts(org.id, done !== null);
  const has = useMemo(
    () =>
      accounts.data || accounts.isError
        ? new Set(
            (accounts.data ?? [])
              .filter((a) => a.ownerUserId === me.user.id)
              .flatMap((a) => a.agents.map((x) => x.agentId)),
          )
        : undefined,
    [accounts.data, accounts.isError, me.user.id],
  );
  // Only who connected a mailbox gives it, to agents that talk to them (`mailAccessOf`).
  const mayGive = useCallback(
    (a: Agent) =>
      done !== null &&
      mailAccessOf(done, { userId: me.user.id, talks: canTalk(a), managesAgent: managesAgent(a) }).gives,
    [done, me.user.id],
  );
  // Gmail opens its app password form on a server without Composio, and Google's sign-in elsewhere.
  const providers = useMailProviders(org.id, flow?.step === 0 && flow.choice === "gmail");
  if (!flow) return null;
  if (done && done.agents.length > 0) return <CameBack address={done.address} onClose={onClose} />;
  const choice = flow.step === 0 ? flow.choice : choiceOf(flow.account);
  const gmailPassword = choice === "gmail" && providers.data !== undefined && !providers.data.composio;
  const name = flow.step === 0 ? mailChoiceName(t, choice) : flow.account.address;
  const title =
    flow.step === 0
      ? t("connectFlow.connectTitle", { name })
      : flow.step === "done"
        ? t("connectFlow.done.which")
        : flow.step === 1
          ? t("connectFlow.toolsTitle", { name })
          : flow.step === 2
            ? t("connectFlow.whoTitle", { name })
            : t("mail.rulesTitle", { name });
  /**
   * The addresses its sent folder shows are its own: kept without a question, so a reply goes out from the one the
   * email arrived at. "Endereços" on its row changes them, and a change made there while they are looked for stays.
   */
  const keepAddresses = async (account: MailAccount) => {
    const found = await api.mail.suggestedAddresses(org.id, account.id);
    const aliases = [...new Set([...account.aliases, ...found])];
    if (aliases.length === account.aliases.length) return;
    await api.mail.update(org.id, account.id, { aliases, aliasesWere: account.aliases });
    await qc.invalidateQueries({ queryKey: keys.mail(org.id) });
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && (done ? leave.current() : onClose())}
      // A mailbox's address in the title breaks after its "@" and dots, never inside a word.
      title={<FlowTitle tile={<MailIcon choice={choice} size="lg" />}>{softBreaks(title, "@.")}</FlowTitle>}
      description={done ? softBreaks(t("connectFlow.done.title", { name }), "@.") : undefined}
      closeLabel={t("common.close")}
      className={done ? "cflow conn-pick" : "cflow"}
    >
      {done && (
        <MailWhichAgent
          key={done.id}
          account={done}
          mayGive={mayGive}
          has={has}
          leave={leave}
          onEnd={(picks, total, routineOff) => {
            const agents = picks.map((p) => ({
              agentId: p.agent.id,
              level: p.level === "write" ? ("read_write" as const) : ("read" as const),
              canDelete: false,
            }));
            notice(
              done.address,
              picks,
              total,
              after(() => ({ step: 2, account: { ...done, agents }, routineOff })),
            );
            onClose();
          }}
        />
      )}
      {flow.step === 0 &&
        (choice === "gmail" && providers.data === undefined ? (
          <DialogBody className="cflow__body">
            {providers.isError ? (
              <ErrorState error={providers.error} onRetry={() => void providers.refetch()} />
            ) : (
              <LoadingList />
            )}
          </DialogBody>
        ) : (choice === "gmail" && !gmailPassword) || choice === "outlook" ? (
          <OAuthStep provider={choice === "outlook" ? "outlook" : "gmail"} onClose={onClose} />
        ) : (
          <ImapStep
            choice={choice}
            onConnected={(account) => {
              void keepAddresses(account).catch(() => undefined);
              onChange({ step: "done", account });
            }}
            onClose={onClose}
          />
        ))}
      {flow.step === 1 && (
        <ActionsStep account={flow.account} onNext={() => onChange({ ...flow, step: 2 })} onClose={onClose} />
      )}
      {flow.step === 2 && (
        <WhoStep
          key={flow.account.id}
          account={flow.account}
          routineOn={!flow.routineOff}
          onBack={() => onChange({ ...flow, step: 1 })}
          onRules={(agentIds) => onChange({ ...flow, step: 3, agentIds })}
          onClose={onClose}
        />
      )}
      {flow.step === 3 && (
        <RulesStep
          account={flow.account}
          agentIds={flow.agentIds}
          onBack={() => onChange({ step: 2, account: flow.account, routineOff: flow.routineOff })}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

/** Back from a new sign-in of a mailbox agents already use: a notice, nothing to ask. */
function CameBack({ address, onClose }: { address: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const said = useRef(false);
  useEffect(() => {
    if (said.current) return;
    said.current = true;
    toast.show(t("mail.reconnected", { address }));
    onClose();
  });
  return null;
}

/** The mailbox's routine under the list, for the agents picked there; `offer`: what it offers now, for "Pronto". */
function MailRoutine({ picked, offer }: { picked: Agent[]; offer: RefObject<RoutineOffer | null> }) {
  const o = useRoutineOffer("mailbox", picked);
  offer.current = o;
  return (
    o.routine && (
      <div className="conn-who__under">
        <RoutineOfferRow offer={o} waitsForAccess brief />
      </div>
    )
  );
}

/**
 * Which agent uses the mailbox just connected (`WhichAgent`), its access saved as "Quem usa" does. The mailbox's routine
 * (ADR 0242) shows under the list, on: "Pronto" starts it with an agent picked there, and its notice has Undo. Where
 * other people talk to an agent listed, a line says they use the mailbox through it.
 */
function MailWhichAgent({
  account,
  mayGive,
  has,
  leave,
  onEnd,
}: {
  account: MailAccount;
  mayGive: (agent: Agent) => boolean;
  has: ReadonlySet<string> | undefined;
  leave: RefObject<() => void>;
  /** `routineOff`: the person switched its routine off. */
  onEnd: (picks: AgentPick[], total: number, routineOff: boolean) => void;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const members = useDirectory(org.id).members.length;
  const api = useApi();
  const qc = useQueryClient();
  const offer = useRef<RoutineOffer>(null);
  const routines = useRoutines(org.id);
  const startRoutine = useStartRoutine();
  return (
    <WhichAgent
      mayGive={mayGive}
      has={has}
      personal
      levels={LEVELS}
      waits={routines.isPending}
      under={(picked, list) => (
        <>
          {members > 1 && list.some((a) => othersUseThrough(a, me.user.id)) && (
            <div className="small muted conn-who__under">{t("mail.whoReaches")}</div>
          )}
          {connectRoutineAgents(list).length > 0 && <MailRoutine picked={picked} offer={offer} />}
        </>
      )}
      give={(agentId, level) => setMailLevel(api, org.id, agentId, account.id, level)}
      leave={leave}
      onEnd={(picks, total) => {
        void qc.invalidateQueries({ queryKey: keys.mail(org.id) });
        const o = offer.current;
        onEnd(picks, total, o?.on === false);
        if (o && offerTaken(o) && picks.some((p) => p.agent.id === o.agent?.id)) void startRoutine(o, account.address);
      }}
    />
  );
}

/** Step 1, Gmail/Outlook: one sentence and "Conectar com Google"; the provider sends the person back. */
function OAuthStep({ provider, onClose }: { provider: "gmail" | "outlook"; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { connectComposio } = useMailAction(org.id);
  const back = useConnectHere().mailBack;
  const company = t(`mail.company.${provider}`);
  return (
    <>
      <DialogBody className="cflow__body">
        <p className="muted cflow__text">
          {t(`mail.choice.${provider}.text`)} {t("mail.oauthText", { company })}
        </p>
        <MailForWhom />
      </DialogBody>
      <DialogFooter bar>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          className="mail-continue"
          disabled={connectComposio.isPending}
          loading={connectComposio.isPending}
          onClick={() =>
            connectComposio.mutate(
              { provider, desktop: takesConnectorReturn(), ...(back ? { back } : {}) },
              { onSuccess: (started) => navigateAway(started.redirectUrl) },
            )
          }
        >
          {/* Google's own mark leads a sign-in with Google, as on the sign-in page. */}
          {provider === "gmail" && <SocialMark provider="google" />}
          <span className="ac-btn__label">{t("mail.continueWith", { company })}</span>
        </Button>
      </DialogFooter>
    </>
  );
}

/** Whose a mailbox is, where the workspace has more than one person: always the one's who connects it. */
function MailForWhom() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const members = useDirectory(org.id).members.length;
  if (members <= 1) return null;
  return <SettingNote icon="lock">{t("connectors.personal.mailLocked")}</SettingNote>;
}

/**
 * "O que é uma senha de app?", folded: what it is, three steps and the provider's page.
 * Gmail's 2-Step Verification note sits above the fold, so it is read before the link to Google's page.
 */
export function AppPasswordHelp({ url, name, presetId }: { url: string | null; name: string; presetId?: string }) {
  const { t } = useTranslation();
  return (
    <>
      {presetId === "gmail" && <span className="small muted">{t("mail.gmailAppPasswordNote")}</span>}
      <Disclosure summary={t("mail.whatIs")} className="cflow__more">
        <div className="mail-howto">
          <span className="small muted">{t("mail.whatIsText")}</span>
          <ol className="mail-howto__steps small">
            {(["1", "2", "3"] as const).map((n) => (
              <li key={n}>{t(`mail.step.${n}`)}</li>
            ))}
          </ol>
          {url && /^https:\/\//.test(url) && (
            <a className="ac-link small mail-howto__link" href={url} target="_blank" rel="noreferrer noopener">
              <Icon name="external" size={14} />
              {t("mail.openPage", { name })}
            </a>
          )}
        </div>
      </Disclosure>
    </>
  );
}

/**
 * Step 1, iCloud and "Outro email": the address and an app password (with
 * what that is and where to make one), then "Conectar" tests the login and
 * both servers. Hosts only under "Avançado" (and only for "Outro servidor").
 */
export function ImapStep({
  choice,
  onConnected,
  onClose,
}: {
  choice: "icloud" | "other" | "gmail";
  onConnected: (account: MailAccount) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const providers = useMailProviders(org.id);
  const { connectImap } = useMailAction(org.id);
  const presets = providers.data?.presets ?? [];
  // Gmail has its own card, so "Outro email" never lists it.
  const others = presets.filter((p) => p.id !== "icloud" && p.id !== "gmail");
  const [picked, setPicked] = useState<string | null>(null);
  const preset = choice === "icloud" || choice === "gmail" ? choice : (picked ?? others[0]?.id ?? CUSTOM_PRESET);
  const current = presets.find((p) => p.id === preset) ?? null;
  const custom = preset === CUSTOM_PRESET;
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState("993");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("587");
  const [advanced, setAdvanced] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<MailConnectError | null>(null);
  useUnsavedInDialog(useEdited(true, [address, password, username, imapHost, imapPort, smtpHost, smtpPort]));
  const testing = useStepText(connectImap.isPending, [
    t("mail.testing.login"),
    t("mail.testing.send"),
    t("mail.testing.almost"),
  ]);
  const addressError = touched && !isAddress(address) ? t("mail.addressInvalid") : undefined;
  const webmail = choice === "icloud" ? notIcloudMail(address) : null;
  const passwordError = touched && !password.trim() ? t("mail.passwordInvalid") : undefined;
  const hostsMissing = custom && (!imapHost.trim() || !smtpHost.trim());
  const port = (v: string, fallback: number) => {
    const n = Number.parseInt(v, 10);
    return Number.isFinite(n) && n > 0 && n < 65536 ? n : fallback;
  };

  const submit = () => {
    setTouched(true);
    setError(null);
    if (hostsMissing) setAdvanced(true);
    if (!isAddress(address) || !password.trim() || hostsMissing) return;
    connectImap.mutate(
      {
        preset,
        address: address.trim(),
        password: password.trim(),
        ...(username.trim() ? { username: username.trim() } : {}),
        ...(custom
          ? {
              imapHost: imapHost.trim(),
              imapPort: port(imapPort, 993),
              smtpHost: smtpHost.trim(),
              smtpPort: port(smtpPort, 587),
            }
          : {}),
      },
      {
        onSuccess: onConnected,
        onError: (e) => setError(mailErrorOf(e)),
      },
    );
  };

  return (
    <form
      style={{ display: "contents" }}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Locked when={connectImap.isPending}>
        <DialogBody className="cflow__body">
          <p className="muted cflow__text">{t(`mail.imapText.${choice}`)}</p>
          {choice === "other" && (
            <Field label={t("mail.provider")} id="mail-preset">
              <Select
                value={preset}
                onValueChange={(v) => {
                  setPicked(v);
                  setError(null);
                }}
                options={[
                  ...others.map((p) => ({ value: p.id, label: p.label })),
                  { value: CUSTOM_PRESET, label: t("mail.providerCustom") },
                ]}
              />
            </Field>
          )}
          <Field
            label={t("mail.address")}
            id="mail-address"
            hint={
              webmail
                ? {
                    name: t("common.about", { label: t("mail.address") }),
                    text: t("mail.icloudHint", { name: webmail }),
                  }
                : undefined
            }
            error={addressError}
          >
            <Input
              type="email"
              autoComplete="email"
              inputMode="email"
              value={address}
              placeholder={t("mail.addressPlaceholder")}
              onChange={(e) => setAddress(e.target.value)}
            />
          </Field>
          <Field label={t("mail.password")} id="mail-password" error={passwordError}>
            <Input
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
            />
          </Field>
          <AppPasswordHelp
            url={current?.appPasswordUrl ?? null}
            name={current?.label ?? mailChoiceName(t, choice)}
            presetId={current?.id}
          />
          {choice === "other" && (
            <Disclosure
              summary={t("mail.advanced")}
              className="cflow__more"
              open={advanced || custom}
              onOpenChange={setAdvanced}
            >
              <div className="cflow__key">
                <Field
                  label={t("mail.username")}
                  id="mail-username"
                  hint={{ name: t("common.about", { label: t("mail.username") }), text: t("mail.usernameHelp") }}
                >
                  <Input autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
                </Field>
                {custom && (
                  <>
                    <div className="mail-host">
                      <Field label={t("mail.imapHost")} id="mail-imap-host">
                        <Input value={imapHost} onChange={(e) => setImapHost(e.target.value)} />
                      </Field>
                      <Field label={t("mail.port")} id="mail-imap-port">
                        <Input inputMode="numeric" value={imapPort} onChange={(e) => setImapPort(e.target.value)} />
                      </Field>
                    </div>
                    <div className="mail-host">
                      <Field label={t("mail.smtpHost")} id="mail-smtp-host">
                        <Input value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} />
                      </Field>
                      <Field label={t("mail.port")} id="mail-smtp-port">
                        <Input inputMode="numeric" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} />
                      </Field>
                    </div>
                    {touched && hostsMissing && <Alert>{t("mail.hostsRequired")}</Alert>}
                  </>
                )}
              </div>
            </Disclosure>
          )}
          <MailForWhom />
          {error && (
            <Alert>
              {t(error === "auth" && choice === "icloud" ? "mail.error.auth_icloud" : `mail.error.${error}`)}
            </Alert>
          )}
        </DialogBody>
      </Locked>
      <DialogFooter bar busyNote={testing}>
        <Button type="button" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" variant="primary" disabled={connectImap.isPending} loading={connectImap.isPending}>
          {t("mail.connect")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * The mailbox's other addresses and the one new emails go out from, as a
 * draft: starts from what is saved plus the addresses its sent folder shows
 * (pre-filled until the person edits the list).
 */
function useAddressesDraft(account: MailAccount) {
  const { org } = useOrg();
  const suggested = useMailSuggestedAddresses(org.id, account.id);
  const [edited, setEdited] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const sentAs = (suggested.data ?? []).filter((a) => a !== account.address);
  const aliases = edited ?? [...new Set([...account.aliases, ...sentAs])];
  const addresses = [account.address, ...aliases];
  const chosen = picked ?? account.defaultFrom ?? account.address;
  const defaultFrom = addresses.includes(chosen) ? chosen : account.address;
  const savedFrom = account.defaultFrom ?? account.address;
  const same = aliases.length === account.aliases.length && aliases.every((a) => account.aliases.includes(a));
  return {
    searching: suggested.isLoading,
    // Also the ones kept as the mailbox connected, which nobody was asked about.
    found: edited === null && sentAs.length > 0,
    aliases,
    addresses,
    defaultFrom,
    setAliases: (list: string[]) => setEdited(list.filter((a) => a !== account.address)),
    setDefaultFrom: setPicked,
    changed: !same || defaultFrom !== savedFrom,
    input: { aliases, defaultFrom: defaultFrom === account.address ? null : defaultFrom },
  };
}

/** "Outros endereços desta caixa" and "Emails novos saem de". */
function AddressesFields({ account, draft }: { account: MailAccount; draft: ReturnType<typeof useAddressesDraft> }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="small muted">{t("mail.addresses.main", { address: account.address })}</p>
      <AddressList
        id={`mail-aliases-${account.id}`}
        label={t("mail.addresses.others")}
        example={
          draft.searching
            ? t("mail.addresses.searching")
            : draft.found
              ? t("mail.addresses.found")
              : t("mail.addresses.othersHelp")
        }
        values={draft.aliases}
        onChange={draft.setAliases}
        split={splitEmails}
        placeholder={t("mail.addresses.placeholder")}
        invalidText={t("mail.addresses.invalid")}
      />
      {draft.addresses.length > 1 && (
        <Field
          label={t("mail.addresses.newFrom")}
          id={`mail-new-from-${account.id}`}
          hint={{
            name: t("common.about", { label: t("mail.addresses.newFrom") }),
            text: t("mail.addresses.newFromHelp"),
          }}
        >
          <Select
            value={draft.defaultFrom}
            onValueChange={draft.setDefaultFrom}
            options={draft.addresses.map((a) => ({ value: a, label: a }))}
          />
        </Field>
      )}
    </>
  );
}

/** "Endereços" on a connected mailbox: its other addresses and the one new emails go out from. */
export function MailAddressesDialog({ account, onClose }: { account: MailAccount | null; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={account !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t("mail.addresses.title", { address: account?.address ?? "" })}
      description={t("mail.addresses.short")}
      descriptionAside={
        <InfoHint name={t("common.about", { label: t("mail.addresses.button") })}>{t("mail.addresses.lead")}</InfoHint>
      }
      closeLabel={t("common.close")}
    >
      {account && <AddressesDialogBody key={account.id} account={account} onClose={onClose} />}
    </Dialog>
  );
}

function AddressesDialogBody({ account, onClose }: { account: MailAccount; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { update } = useMailAction(org.id);
  const draft = useAddressesDraft(account);
  const save = () =>
    update.mutate(
      { accountId: account.id, ...draft.input },
      {
        onSuccess: () => {
          toast.show(t("mail.addresses.saved", { address: account.address }));
          onClose();
        },
      },
    );
  return (
    <>
      <Locked when={update.isPending}>
        <DialogBody className="cflow__body">
          <AddressesFields account={account} draft={draft} />
          {update.isError && <Alert>{knownErrorText(t, update.error) ?? t("mail.actionsError")}</Alert>}
        </DialogBody>
      </Locked>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          disabled={!draft.changed || update.isPending}
          loading={update.isPending}
          onClick={save}
        >
          {t("common.save")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** "Só Ana pode dar acesso…" for anyone but who connected the mailbox; nothing for them. */
function OwnerOnlyNote({ account }: { account: MailAccount }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  if (account.ownerUserId === me.user.id) return null;
  const owner = dir.memberById.get(account.ownerUserId ?? "")?.name;
  return (
    <p className="small muted cflow__text">
      {owner ? t("mail.agent.ownerOnly", { name: owner }) : t("mail.agent.ownerOnlyUnknown")}
    </p>
  );
}

/**
 * What agents may do in this mailbox, in the standard tool review (Consulta · Muda · Aprovação · Desligada).
 * Only who connected it loosens these, so anyone else sees them read-only.
 */
function ActionsStep({ account, onNext, onClose }: { account: MailAccount; onNext: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const mine = account.ownerUserId === me.user.id;
  const { update } = useMailAction(org.id);
  const tools = mailReviewTools(t, account);
  const [state, setState] = useState<ToolReviewState>({ levels: {}, decided: new Set() });
  const next = () => {
    const chosen = mailActionsFrom(tools, state.levels);
    if (!mailActionsChanged(account, chosen)) return onNext();
    update.mutate({ accountId: account.id, ...chosen }, { onSuccess: onNext });
  };
  return (
    <>
      <Locked when={update.isPending}>
        <DialogBody className="cflow__body tr-body">
          <p className="muted cflow__text">
            <HintLine
              name={t("common.about", { label: account.address })}
              hint={t("mail.toolsLead", { name: account.address })}
            >
              {t("mail.toolsShort")}
            </HintLine>
          </p>
          {mine ? (
            <ToolReview name={account.address} tools={tools} state={state} onChange={setState} />
          ) : (
            <>
              <OwnerOnlyNote account={account} />
              <ToolLevelsView tools={tools} />
            </>
          )}
          {update.isError && <Alert>{knownErrorText(t, update.error) ?? t("mail.actionsError")}</Alert>}
        </DialogBody>
      </Locked>
      <DialogFooter bar note={mine ? t("toolReview.later") : undefined}>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={update.isPending} loading={update.isPending} onClick={mine ? next : onNext}>
          {t("connectFlow.next")}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Who uses it: one level per agent; each saves that agent's access to this mailbox (rules kept). Then the rules. Only who
 * connected the mailbox gives access (to agents that talk to them); anyone else here may only lower it.
 */
function WhoStep({
  account,
  routineOn,
  onBack,
  onRules,
  onClose,
}: {
  account: MailAccount;
  /** Whether the mailbox's routine is offered switched on. */
  routineOn: boolean;
  onBack: () => void;
  /** Some agent has access: go on to its rules. */
  onRules: (agentIds: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const agents = useAgents(org.id);
  const approvals = useWorkspaceApprovalsLevel(org.id);
  const list = agents.data ?? [];
  const current = (agentId: string) => fromMailLevel(account.agents.find((a) => a.agentId === agentId)?.level);
  const levelsFor = (a: Agent): Level[] => {
    const may = mailAccessOf(account, {
      userId: me.user.id,
      talks: canTalk(a),
      managesAgent: managesAgent(a) || a.ownerUserId === me.user.id,
    });
    if (may.gives) return LEVELS;
    return may.removes ? LEVELS.slice(0, LEVELS.indexOf(current(a.id)) + 1) : [current(a.id)];
  };
  const [who, setWho] = useState<Record<string, Level>>({});
  const levelOf = (agentId: string) => who[agentId] ?? current(agentId);
  const levelLabel = (l: Level) => t(`access.level.${l}`);
  const granted = list.filter((a) => levelOf(a.id) !== "none");
  // The mailbox's routine (ADR 0242): one of the agents that may read it runs it; none yet, the line says so.
  const offer = useRoutineOffer("mailbox", granted, false, routineOn);
  const offersRoutine = connectRoutineAgents(list).length > 0;
  const startRoutine = useStartRoutine();

  const grant = useMutation({
    mutationFn: async () => {
      const changed = list.filter((a) => levelOf(a.id) !== current(a.id));
      for (const a of changed) await setMailLevel(api, org.id, a.id, account.id, levelOf(a.id));
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.mail(org.id) });
      toast.show(t("connectFlow.saved", { count: granted.length, name: account.address }));
      if (offerTaken(offer)) void startRoutine(offer, account.address);
      // The rules are only for who connected the mailbox to set (anyone else's are ignored).
      if (granted.length > 0 && account.ownerUserId === me.user.id) onRules(granted.map((a) => a.id));
      else onClose();
    },
  });

  return (
    <>
      <Locked when={grant.isPending}>
        <DialogBody className="cflow__body">
          {agents.isLoading ? (
            <LoadingList count={3} />
          ) : agents.isError && !agents.data ? (
            <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
          ) : list.length === 0 ? (
            <p className="muted">{t("connectFlow.noAgents")}</p>
          ) : (
            <>
              <div className="cflow__all">
                <span className="small muted">{t("connectFlow.all")}</span>
                {LEVELS.map((l) => (
                  <Button
                    key={l}
                    size="sm"
                    variant="ghost"
                    aria-label={t("connectFlow.allLevel", { level: levelLabel(l) })}
                    onClick={() =>
                      setWho(Object.fromEntries(list.filter((a) => levelsFor(a).includes(l)).map((a) => [a.id, l])))
                    }
                  >
                    {levelLabel(l)}
                  </Button>
                ))}
              </div>
              <ul className="cflow-agents">
                {list.map((a) => (
                  <li key={a.id} className="cflow-agent">
                    <AgentAvatar agentId={a.id} name={a.name} size="sm" />
                    <span className="cflow-agent__name">
                      <span className="ac-hintline">
                        <span>{a.name}</span>
                        {onlyForOwner(account, a, me.user.id) && (
                          <InfoHint name={t("common.about", { label: a.name })}>
                            {t("mail.agent.onlyYou", { name: a.name })}
                          </InfoHint>
                        )}
                      </span>
                      {a.role && <span className="small muted">{a.role}</span>}
                    </span>
                    <Segmented
                      size="sm"
                      label={t("connectFlow.levelOf", { name: a.name })}
                      value={levelOf(a.id)}
                      onValueChange={(l) => setWho((w) => ({ ...w, [a.id]: l }))}
                      options={levelsFor(a).map((l) => ({ value: l, label: levelLabel(l) }))}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="small muted cflow__asks ac-iconline">
            {sensitiveAsks(approvals) && <Icon name="lock" />}
            {asksLine(t, t("connectFlow.asksCount", { count: MAIL_ACTIONS.approval.length }), approvals)}
          </p>
          <p className="small muted cflow__text">{t("mail.whoLead")}</p>
          {offersRoutine && <RoutineOfferRow offer={offer} waitsForAccess />}
          <OwnerOnlyNote account={account} />
          {grant.isError && <Alert>{errorText(t, grant.error)}</Alert>}
        </DialogBody>
      </Locked>
      <DialogFooter bar>
        <Button disabled={grant.isPending} onClick={onBack}>
          {t("connectFlow.back")}
        </Button>
        <Button
          variant="primary"
          disabled={!agents.isSuccess || grant.isPending || (offersRoutine && offer.loading)}
          loading={grant.isPending || (offersRoutine && offer.loading)}
          onClick={() => grant.mutate()}
        >
          {granted.length > 0 ? t("connectFlow.next") : t("connectFlow.grant")}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * The rules of each agent with access (which folders it reads, from
 * whom, to whom it sends), one agent at a time. Optional: without rules an
 * agent sees every folder and every send asks.
 */
function RulesStep({
  account,
  agentIds,
  onBack,
  onClose,
}: {
  account: MailAccount;
  agentIds: string[];
  onBack: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const agents = (useAgents(org.id).data ?? []).filter((a) => agentIds.includes(a.id));
  const [agentId, setAgentId] = useState(agentIds[0] ?? "");
  const [edits, setEdits] = useState<Record<string, MailPolicy>>({});
  const save = useMutation({
    mutationFn: async () => {
      for (const [id, policy] of Object.entries(edits)) {
        const saved = (await api.mail.agent(org.id, id)).find((m) => m.accountId === account.id);
        if (!saved || saved.level === "none") continue;
        await api.mail.setAgent(org.id, id, account.id, {
          level: saved.level,
          canDelete: saved.canDelete,
          policy: normalizePolicy(policy),
        });
      }
    },
    onSuccess: () => {
      for (const id of Object.keys(edits)) void qc.invalidateQueries({ queryKey: keys.agentMail(org.id, id) });
      if (Object.keys(edits).length > 0) toast.show(t("mail.rulesSaved"));
      onClose();
    },
  });
  const agent = agents.find((a) => a.id === agentId);
  return (
    <>
      <Locked when={save.isPending}>
        <DialogBody className="cflow__body">
          <p className="muted cflow__text">{t("mail.rulesLead", { name: account.address })}</p>
          {/* Which agent's rules show: a switch, not a form's choice, so a wrapper keeps the body from filling it. */}
          {agents.length > 1 && (
            <div>
              <Segmented
                size="sm"
                label={t("mail.rulesAgent")}
                value={agentId}
                onValueChange={setAgentId}
                options={agents.map((a) => ({ value: a.id, label: a.name }))}
              />
            </div>
          )}
          {agent && (
            <AgentRules
              key={agent.id}
              agentId={agent.id}
              name={agent.name}
              account={account}
              policy={edits[agent.id]}
              onChange={(policy) => setEdits((e) => ({ ...e, [agent.id]: policy }))}
            />
          )}
          {save.isError && <Alert>{t("mail.agent.saveError.unknown")}</Alert>}
        </DialogBody>
      </Locked>
      <DialogFooter bar note={t("mail.rulesLater")}>
        <Button disabled={save.isPending} onClick={onBack}>
          {t("connectFlow.back")}
        </Button>
        <Button variant="primary" disabled={save.isPending} loading={save.isPending} onClick={() => save.mutate()}>
          {Object.keys(edits).length > 0 ? t("mail.rulesSave") : t("mail.rulesSkip")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** One agent's rules in that step, starting from what it has. */
function AgentRules({
  agentId,
  name,
  account,
  policy,
  onChange,
}: {
  agentId: string;
  name: string;
  account: MailAccount;
  policy: MailPolicy | undefined;
  onChange: (policy: MailPolicy) => void;
}) {
  const { org } = useOrg();
  const saved = useAgentMail(org.id, agentId);
  if (saved.isLoading) return <LoadingList count={2} />;
  // Never the default rules in place of its own: saved from there, they would replace them.
  if (saved.isError && !saved.data) return <ErrorState error={saved.error} onRetry={() => void saved.refetch()} />;
  const mine = saved.data?.find((m) => m.accountId === account.id);
  const shown = policy ?? (mine ? { ...defaultPolicy(), ...mine.policy } : defaultPolicy());
  return (
    <div className="mail-rules-step">
      <span className="mail-rules-step__who">
        <AgentAvatar agentId={agentId} name={name} size="sm" />
        <b>{name}</b>
      </span>
      <MailRulesPanel account={account} policy={shown} onChange={onChange} />
    </div>
  );
}

/**
 * "Reconectar" for an IMAP mailbox (a new app password). Gmail and Outlook sign in again instead.
 */
export function MailReconnectDialog({ account, onClose }: { account: MailAccount | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const providers = useMailProviders(org.id, account !== null);
  const { update } = useMailAction(org.id);
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const preset = providers.data?.presets.find((p) => p.id === account?.preset) ?? null;
  const close = () => {
    setPassword("");
    setTouched(false);
    setError(null);
    onClose();
  };
  const submit = () => {
    setTouched(true);
    setError(null);
    if (!account || !password.trim()) return;
    update.mutate(
      { accountId: account.id, password: password.trim() },
      {
        onSuccess: (saved) => {
          toast.show(t("mail.reconnected", { address: saved.address }));
          close();
        },
        onError: setError,
      },
    );
  };
  return (
    <Dialog
      open={account !== null}
      onOpenChange={(o) => !o && close()}
      title={t("mail.reconnectTitle", { address: account?.address ?? "" })}
      description={t("mail.reconnectText")}
      closeLabel={t("common.close")}
      size="sm"
    >
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Locked when={update.isPending}>
          <DialogBody className="cflow__body">
            <Field
              label={t("mail.password")}
              id="mail-reconnect-password"
              error={touched && !password.trim() ? t("mail.passwordInvalid") : undefined}
            >
              <Input
                type="password"
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <AppPasswordHelp
              url={preset?.appPasswordUrl ?? null}
              name={preset?.label ?? (account ? mailChoiceName(t, choiceOf(account)) : "")}
              presetId={preset?.id}
            />
            {error ? <Alert>{t(`mail.error.${mailErrorOf(error)}`)}</Alert> : null}
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button type="button" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={update.isPending} loading={update.isPending}>
            {t("mail.reconnect")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** "Desconectar ana@empresa.com?": always confirmed. */
export function MailDisconnectDialog({ account, onClose }: { account: MailAccount | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { disconnect } = useMailAction(org.id);
  // Someone else's mailbox comes without its address: its service names it, and it reads "Remover" as its row does.
  const theirs = account !== null && !account.address;
  const name = account ? account.address || mailboxName(t, account) : "";
  const using = account?.agents.length ?? 0;
  return (
    <Dialog
      open={account !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t(theirs ? "connectors.personal.removeTitle" : "connectors.disconnectTitle", { name })}
      description={using > 0 ? t("connectors.disconnectText", { count: using }) : t("connectors.disconnectTextNone")}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="danger"
          disabled={disconnect.isPending}
          loading={disconnect.isPending}
          onClick={() =>
            account &&
            disconnect.mutate(account.id, {
              onSuccess: () => {
                toast.show(t("connectors.disconnected", { name }));
                onClose();
              },
            })
          }
        >
          {t(theirs ? "connectors.personal.remove" : "connectors.disconnect")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
