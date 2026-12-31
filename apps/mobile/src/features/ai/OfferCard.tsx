import {
  CardVia,
  type Message,
  proxyTestLine,
  useAgentProxyMutations,
  useAgents,
  useAllInvitations,
  useAskAdmins,
  useCalendarProposal,
  useCatalog,
  useChannels,
  useConnections,
  useCustomServers,
  useInstallSpeechLocal,
  useMembers,
  useSettings,
  useSkills,
  useSpeechLocal,
} from "@agenteschat/client";
import {
  actionCardOf,
  connectAppItem,
  connectAppToRenew,
  connectSignInLine,
  installSkillDone,
  installSkillSource,
  inviteDone,
  openPageWords,
  skillUpdateState,
} from "@agenteschat/client/lib/action-cards";
import { APP_PAGES, appPagePath } from "@agenteschat/client/lib/app-pages";
import { proposalConfirmedText, proposalConfirmText, proposalDetail } from "@agenteschat/client/lib/calendar";
import { proposalKind } from "@agenteschat/client/lib/calendar-kind";
import { connectedItems, personalServesAgents } from "@agenteschat/client/lib/connected";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatBytes } from "@agenteschat/client/lib/files";
import { joinNames } from "@agenteschat/client/lib/format";
import { hostOf } from "@agenteschat/client/lib/import/shared";
import { can } from "@agenteschat/client/lib/permissions";
import { connectorName } from "@agenteschat/client/lib/scopes";
import { skillTitle } from "@agenteschat/client/lib/skills";
import { useTranslation } from "react-i18next";
import { webPathOpensHere } from "@/lib/store";
import { useOrg } from "@/providers/org";
import { Button, EventPillAction, EventPillResult, EventPillText, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useCallPlaces } from "../calendar/hooks";
import { whereText } from "../calendar/logic";
import { AskNote, AskWaiting } from "../chat/asks";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { useConnectNow } from "../connectors/connect";
import { hasOwnMark } from "../connectors/logic";
import { openWebPath } from "../links/open-web";
import { useDirectory, useMeId } from "../shared/hooks";
import { openedFromCard } from "../skills/install";
import { PersonLimitNote } from "../usage/people";
import { AgentPackageCard } from "./AgentPackageCard";
import { OfferApprovals } from "./OfferApprovals";
import { OfferPeople } from "./OfferPeople";
import { OfferShell } from "./OfferShell";

/**
 * The web's cards to connect an app or an MCP server (`offer_connect_app`) and to invite people (`offer_invites`) in
 * place of their text, as waiting pills: the tinted action opens the app's own screen, filled in (Conectores at the
 * service or at connecting by address with the address typed in; Convidar pessoas with the addresses), the agent's why
 * and the address under the pill. Done from live data, a decided request's pill.
 * The right hand's approvals, people and "Abrir" cards (ADR 0137 §4) open the matching screen here (an approval, the
 * members), or the page on the website where the phone has none.
 */
export function OfferCard({ message: m }: { message: Message }) {
  const card = actionCardOf(m.meta);
  if (m.author.type !== "agent" || !card) return null;
  if (card.kind === "agent_package") return <AgentPackageCard message={m} card={card} />;
  if (card.kind === "connect_app") return <ConnectApp card={card} messageId={m.id} />;
  if (card.kind === "invite_people") return <Invite card={card} />;
  if (card.kind === "proxy_setup") return <ProxyOffer card={card} messageId={m.id} />;
  if (card.kind === "install_skill") return <InstallSkill card={card} agentId={m.author.id} />;
  if (card.kind === "update_skills") return <UpdateSkills card={card} postedAt={m.createdAt} />;
  if (card.kind === "approvals")
    return (
      <CardVia messageId={m.id}>
        <OfferApprovals card={card} />
      </CardVia>
    );
  if (card.kind === "member_changes") return <OfferPeople card={card} message={m} />;
  if (card.kind === "open_page") return <OpenScreen message={m} card={card} />;
  if (card.kind === "voice_setup") return <VoiceSetupOffer card={card} />;
  if (card.kind === "person_limit") return <PersonLimitNote card={card} />;
  if (card.kind === "calendar_proposal") return <CalendarProposalOffer message={m} card={card} />;
  return null;
}

type Card = NonNullable<ReturnType<typeof actionCardOf>>;

function ConnectApp({ card, messageId }: { card: Extract<Card, { kind: "connect_app" }>; messageId: string }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const dir = useDirectory();
  const me = useMeId() ?? "";
  const connect = useConnectNow();
  const toast = useToast();
  const ask = useAskAdmins(orgId);
  const catalog = useCatalog();
  const connections = useConnections(orgId);
  const servers = useCustomServers(orgId);
  const defs = catalog.data?.connectors ?? [];
  const def = defs.find((d) => d.id === card.connector);
  const name = def ? connectorName(t, def) : card.url ? hostOf(card.url) : "";
  const title = name ? t("actionCard.connect_app.title", { name }) : t("actionCard.connect_app.mcp");
  const items = connectedItems(connections.data ?? [], servers.data ?? [], defs);
  const item = connectAppItem(card, items);
  const query = def ? `connect=${encodeURIComponent(def.id)}` : `mcp=${encodeURIComponent(card.url ?? "")}`;
  // Every member connects it, as their own when they may not add the team's; GitHub only for the team.
  const manages = can(org, "manage_connectors");
  const may = manages || personalServesAgents(card.connector);
  const renew = connectAppToRenew(card, items, { userId: me, managesConnectors: manages });
  const deciders = joinNames(
    (card.deciderIds ?? []).map((id) => dir.nameOf({ type: "person", id })).filter(Boolean),
    t,
  );
  const signIn = connectSignInLine(t, card);
  return (
    <OfferShell
      icon="globe"
      logo={
        hasOwnMark(def ?? null, item?.image) && (
          <ConnectorIcon def={def ?? null} label={name} image={item?.image} size={14} bare />
        )
      }
      title={title}
      why={card.why}
      detail={[card.url, signIn].filter(Boolean).join("\n") || undefined}
      done={item && t("actionCard.connected")}
      action={may ? t(renew ? "connectors.detail.reconnect" : "actionCard.connect") : null}
      onAction={() =>
        renew
          ? void connect.run({ def: renew.def, item: renew, mode: "reconnect" })
          : router.push(`/connectors?${query}` as never)
      }
      loading={connect.busy}
      blocked={
        deciders ? t("actionCard.connect_app.whoCan", { names: deciders }) : t("actionCard.connect_app.adminOnly")
      }
      ask={{
        label: t("adminAsk.ask"),
        disabled: ask.isPending || ask.isSuccess,
        loading: ask.isPending,
        onPress: () =>
          ask.mutate(
            { what: "connector", messageId },
            {
              onSuccess: () => toast({ title: t("adminAsk.sent"), icon: "check" }),
              onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
            },
          ),
      }}
    />
  );
}

/** The web's "Use this proxy" (`offer_proxy`): Save for who may set it; saved, why it doesn't work if it doesn't. */
function ProxyOffer({ card, messageId }: { card: Extract<Card, { kind: "proxy_setup" }>; messageId: string }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const toast = useToast();
  const act = useAgentProxyMutations(orgId);
  const where = card.machineName ?? t("actionCard.proxy.everyComputer");
  const problem =
    card.exit && "failed" in card.exit && proxyTestLine(t, { ok: false, reason: card.exit.failed }, i18n.language);
  const may = card.machineId === null ? can(org, "configure") : true;
  return (
    <OfferShell
      icon="globe"
      title={t("actionCard.proxy.title", { proxy: card.label })}
      why={card.why}
      detail={[t("actionCard.proxy.for", { where }), card.hasAuth && t("agentProxy.withSignIn"), problem]
        .filter(Boolean)
        .join(" · ")}
      done={card.savedAt && t("common.saved")}
      action={may ? t("actionCard.proxy.save") : null}
      loading={act.fromCard.isPending}
      onAction={() => act.fromCard.mutate(messageId, { onError: (e) => toast({ title: errorText(t, e), icon: "x" }) })}
      blocked={t("actionCard.proxy.adminOnly")}
    />
  );
}

function Invite({ card }: { card: Extract<Card, { kind: "invite_people" }> }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const may = can(org, "invite_people");
  const invitations = useAllInvitations(orgId, may);
  const members = useMembers(orgId);
  const known = [
    ...(invitations.data ?? []).filter((i) => i.status === "pending").map((i) => i.email),
    ...(members.data ?? []).map((p) => p.email),
  ];
  const emails = card.emails.join(", ");
  return (
    <OfferShell
      icon="person"
      title={t("actionCard.invite.title", { count: card.emails.length })}
      why={card.why}
      detail={emails}
      done={inviteDone(card, known) && t("actionCard.invite.done")}
      action={may ? t("actionCard.invite.open") : null}
      onAction={() => router.push(`/invite-people?emails=${encodeURIComponent(card.emails.join(","))}` as never)}
      blocked={t("actionCard.invite.adminOnly")}
    />
  );
}

/**
 * Its screen's check row turns what installs on for the agent that posted the card (`agentId`), as on the web. Anyone
 * opens it: who doesn't manage agents installs it as their own personal skill.
 */
function InstallSkill({ card, agentId }: { card: Extract<Card, { kind: "install_skill" }>; agentId: string | null }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const skills = useSkills(orgId);
  return (
    <OfferShell
      icon="brain"
      title={t("actionCard.install_skill.title")}
      why={card.why}
      detail={installSkillSource(card)}
      done={installSkillDone(card, skills.data ?? []) && t("actionCard.install_skill.done")}
      action={t("actionCard.install_skill.open")}
      onAction={() => {
        // The card's link, or its .zip's Drive id: what the route names to keep its agent (`routeAgent`).
        const source = card.file?.id ?? card.url ?? "";
        if (agentId) openedFromCard({ url: source, agentId });
        const agent = agentId ? `&agent=${encodeURIComponent(agentId)}` : "";
        router.push(
          (card.file
            ? `/settings/skills/new?file=${encodeURIComponent(card.file.id)}&name=${encodeURIComponent(card.file.name)}${agent}`
            : `/settings/skills/new?url=${encodeURIComponent(source)}${agent}`) as never,
        );
      }}
      blocked=""
    />
  );
}

/** The web's update card: the skills by name, Revisar opening the first one not done (its waiting update first). */
function UpdateSkills({ card, postedAt }: { card: Extract<Card, { kind: "update_skills" }>; postedAt: string }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const skills = useSkills(orgId, true);
  const rows = card.skillIds.map((id) => {
    const skill = skills.data?.find((s) => s.id === id);
    return { id, name: skill ? skillTitle(skill) : "", state: skillUpdateState(skill, postedAt) };
  });
  const next = rows.find((r) => r.state === "waiting") ?? rows.find((r) => r.state === "open");
  const names = rows
    .map((r) => r.name)
    .filter(Boolean)
    .join(", ");
  return (
    <OfferShell
      icon="brain"
      title={t("actionCard.update_skills.title", { count: rows.length })}
      why={card.why}
      detail={names}
      done={skills.data && !next && t("actionCard.update_skills.done")}
      action={can(org, "manage_agents") ? t("actionCard.update_skills.review") : null}
      onAction={() => router.push(`/settings/skills/${next?.id ?? ""}` as never)}
      blocked={t("actionCard.update_skills.adminOnly")}
    />
  );
}

/**
 * The web's `VoiceSetupCardView`: the server's owner downloads the speech model to the server's computer in one tap
 * when it fits there (anything else: Settings › Voice on a computer), anyone else asks the owner.
 */
function VoiceSetupOffer({ card }: { card: Extract<Card, { kind: "voice_setup" }> }) {
  const { t, i18n } = useTranslation();
  const { orgId } = useOrg();
  const toast = useToast();
  const me = useMeId();
  const settings = useSettings(orgId).data;
  const owner = settings?.speechOwner ?? null;
  const isOwner = owner !== null && owner.userId === me;
  const local = useSpeechLocal(isOwner).data;
  const install = useInstallSpeechLocal();
  const ask = useAskAdmins(orgId);
  const installing = settings?.speechState === "installing";
  const ready = settings?.speechState === "ready";
  const fits = isOwner && local?.fit === "fits" && (local.status.state === "off" || installing || ready);
  const fail = (e: unknown) => toast({ title: errorText(t, e), icon: "x" });
  return (
    <OfferShell
      icon="mic"
      title={t("voice.offer.title")}
      why={card.why}
      done={ready && t("voiceSetup.here.on")}
      pending={installing && t("voice.local.downloading")}
      action={fits ? t("voice.offer.download", { size: formatBytes(i18n.language, local.sizeBytes) }) : null}
      onAction={() =>
        install.mutate(undefined, {
          onSuccess: () => toast({ title: t("voice.local.downloadingPhone"), icon: "check" }),
          onError: fail,
        })
      }
      blocked={isOwner ? t("voice.setup.ownerPhone") : owner ? "" : t("voice.setup.memberTextNoName")}
      ask={
        !isOwner && owner
          ? {
              label: t("voice.setup.ask", { name: owner.name }),
              disabled: ask.isPending,
              loading: ask.isPending,
              onPress: () =>
                ask.mutate(
                  { what: "voice" },
                  {
                    onSuccess: () => toast({ title: t("voice.setup.asked", { name: owner.name }), icon: "check" }),
                    onError: fail,
                  },
                ),
            }
          : undefined
      }
    />
  );
}

/**
 * The web's offer to open a screen, in the agent's turn as one of its messages: the step the person takes there in its
 * words (`openPageWords`), then a button that names where it goes (the page on the website where the phone has none).
 * Who can't reads whom to ask in the button's place.
 */
function OpenScreen({ message, card }: { message: Message; card: Extract<Card, { kind: "open_page" }> }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const agents = useAgents(orgId);
  const channels = useChannels(orgId);
  const page = APP_PAGES[card.page];
  const screen =
    card.page === "agent"
      ? (agents.data?.find((a) => a.id === card.agentId)?.name ?? t("channel.unknownAgent"))
      : card.page === "channel"
        ? (channels.data?.find((c) => c.id === card.channelId)?.name ?? "")
        : t(page.label as never);
  const web = appPagePath(page.web, card);
  const may = !page.may || can(org, page.may);
  // The plan's page never opens on the iPhone (`webPathOpens`), nor may a button there say where it is.
  const opens = webPathOpensHere(web ?? "");
  const here = opens ? appPagePath(page.phone, card) : null;
  const allowed = may && opens && Boolean(here || web);
  const agentId = message.author.id ?? "";
  const { title, lead, button } = openPageWords(t, card, message, {
    screen,
    web: !here,
    locale: i18n.language,
  });
  // Its button was all it had: under a reply that says the step itself, nothing is left to draw.
  if (may && !allowed && !title && !lead) return null;
  return (
    <AskNote
      agentId={agentId}
      title={may ? title : undefined}
      lead={lead}
      // Who may not open it reads why, with no dead button over the line that says it. Who may, on a phone that never
      // opens it, reads the agent's words alone: there is nobody to ask.
      text={may ? undefined : t("rightHand.open.notAllowed", { screen })}
      action={
        allowed ? (
          <Button
            variant="primary"
            size="card"
            wide
            wrap
            label={button}
            onPress={() => (here ? router.push(here as never) : openWebPath(`/org/${orgId}${web ?? ""}`))}
          />
        ) : null
      }
    />
  );
}

/**
 * An agent's event proposal, as the web's card: who asked (or who configures the workspace) confirms it here, which
 * creates the event and invites the people, or asks for another time; anyone else reads who confirms it. With nobody
 * to invite, the button only confirms.
 */
function CalendarProposalOffer({
  message,
  card,
}: {
  message: Message;
  card: Extract<Card, { kind: "calendar_proposal" }>;
}) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId();
  const dir = useDirectory();
  const toast = useToast();
  const placeOf = useCallPlaces();
  const decide = useCalendarProposal(orgId, { channelId: message.channelId, messageId: message.id });
  const p = card.proposal;
  // Who confirmed isn't on the card: almost always who asked, whose calendar it went on.
  const ended =
    p.status === "pending"
      ? null
      : p.status === "confirmed"
        ? proposalConfirmedText(t, p, p.requesterUserId)
        : t("calendar.proposalDismissed");
  const mine = p.requesterUserId === meId || can(org, "configure");
  const run = (decision: "confirm" | "dismiss") =>
    decide.mutate(
      { proposal: p, decision },
      { onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }) },
    );
  const requester = p.requesterUserId ? dir.nameOf({ type: "person", id: p.requesterUserId }) : "";
  const kind = proposalKind(p);
  const where = kind === "event" && !p.location ? "" : whereText(t, kind, p.location, placeOf(p.callChannelId));
  return (
    <AskWaiting
      forMe={mine && !ended}
      mark="clock"
      words={p.title}
      actions={
        mine && ended ? (
          <EventPillResult words={ended} quiet={p.status !== "confirmed"} />
        ) : mine ? (
          <>
            <EventPillAction
              primary
              label={proposalConfirmText(t, p, meId)}
              disabled={decide.isPending}
              onPress={() => run("confirm")}
            />
            <EventPillAction
              label={t("calendar.otherTime")}
              disabled={decide.isPending}
              onPress={() => run("dismiss")}
            />
          </>
        ) : null
      }
      below={
        <EventPillText>
          <Text variant="footnote">{proposalDetail(t, i18n.language, p, (a) => dir.nameOf(a))}</Text>
          {where ? <Text variant="footnote">{where}</Text> : null}
          {p.note ? (
            <Text variant="footnote" tone="muted">
              {p.note}
            </Text>
          ) : null}
          {!mine && (ended || requester) ? (
            <Text variant="footnote" tone="muted">
              {ended ?? t("calendar.proposalWaits", { name: requester })}
            </Text>
          ) : null}
        </EventPillText>
      }
    />
  );
}
