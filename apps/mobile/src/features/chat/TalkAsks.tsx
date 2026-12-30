import {
  type Agent,
  type AppNotification,
  type Message,
  useAskToTalk,
  useCallsAgentsHere,
  useDecideTalkAsk,
  useRoster,
  useTalkAsks,
  useTalkPlace,
  useWidenAudience,
} from "@agenteschat/client";
import { audienceWith, unavailableNotice } from "@agenteschat/client/lib/audience";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import {
  lockedMentions,
  mayHaveTalkLines,
  nobodyWords,
  type Silence,
  type TalkLine,
  type TalkPlace,
  talkLinesOf,
  talkRefusal,
} from "@agenteschat/client/lib/talk-asks";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, ComposerNote, LineIcon, ROW_CARD_INSET, RowAction, Text, useTheme, useToast } from "@/ui";
import { withAgentFaces } from "../shared/Face";
import { useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { tapHaptic } from "../shared/parts";
import { CUT_CARD, useCardTop, useChipLine, useMessageCardFrame } from "./look";
import { usePlanShare } from "./PlanOwnerOnly";
import { useWidenAsk } from "./ReachLines";
import { useRowDirectory, useRowMeId, useRowRoles } from "./row-data";

/** The asks to talk of the conversation drawn here (`useTalkPlace`). */
const TalkPlaceContext = createContext<TalkPlace | null>(null);

/** Whether the message may have a line of `TalkAskLines`: its buttons keep the row from being read in one stop. */
export const useHasTalkLine = (message: Message) => mayHaveTalkLines(message, useContext(TalkPlaceContext));

/** `TalkAskLines` where the message may have one: any other row reads nothing. `end`: under my own bubble, on the right. */
export function TalkAskSlot({ message, end }: { message: Message; end?: boolean }) {
  const place = useContext(TalkPlaceContext);
  return mayHaveTalkLines(message, place) ? (
    <TalkAskLines message={message} silence={place?.silence ?? null} end={end} />
  ) : null;
}

/**
 * "Pedir para falar" under a person's message, as on the web (`talkLinesOf`): to its author, why an agent it named stays
 * quiet (or every agent here, when it named none) and the way to ask; to whoever looks after that agent, the ask to decide in place. Nobody else sees a thing.
 * `end`: under my own bubble, on the right.
 */
export function TalkAskLines({
  message,
  silence = null,
  end = false,
}: {
  message: Message;
  silence?: Silence | null;
  end?: boolean;
}) {
  const orgId = useOrgId();
  const { org } = useOrg();
  const me = useRowMeId();
  const dir = useRowDirectory();
  const cardTop = useCardTop();
  const asks = useTalkAsks(orgId, message.channelId).data;
  const refusal = talkRefusal(can(org ?? undefined, "talk_to_agents"), useCallsAgentsHere(orgId, message.channelId));
  const lines = me && org ? talkLinesOf(message, me, dir.agentById, asks, refusal, silence) : [];
  if (lines.length === 0) return null;
  return (
    <View style={[styles.list, cardTop, end && styles.end]}>
      {lines.map((line) => (
        <TalkRow key={`${line.kind}:${line.agentId}`} line={line} message={message} />
      ))}
    </View>
  );
}

function TalkRow({ line, message }: { line: TalkLine; message: Message }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const card = useMessageCardFrame();
  const orgId = useOrgId();
  const dir = useRowDirectory();
  const roles = useRowRoles();
  const toast = useToast();
  const words = useChipLine("small");
  const ask = useAskToTalk(orgId, message.channelId);
  const agent = dir.agentById.get(line.agentId);
  const name = agent?.name ?? t("channel.unknownAgent");
  const share = usePlanShare(line.kind === "plan" ? agent : undefined, { resend: true });
  if ((line.kind === "decide" || line.kind === "plan") && !agent) return null;
  if (line.kind === "plan" && !share) return null;
  const decide =
    line.kind === "decide" && agent ? (
      <View style={styles.act}>
        <RequestButtons agent={agent} ask={line.ask} />
      </View>
    ) : null;
  const person =
    line.kind === "decide" ? (dir.memberById.get(line.ask.requesterUserId)?.name ?? t("channel.unknownPerson")) : "";
  const nobody =
    line.kind === "nobody"
      ? nobodyWords(
          t,
          line.agents,
          (id) => dir.memberById.get(id)?.name,
          (id) => roles?.find((r) => r.id === id)?.name,
        )
      : null;
  const sentence =
    line.kind === "nobody"
      ? (nobody?.text ?? "")
      : line.kind === "plan"
        ? (share?.text ?? "")
        : line.kind === "decide"
          ? t("talkAsk.requestTitle", { person, name })
          : line.kind === "refused"
            ? unavailableNotice(t, line, agent, () => undefined)
            : line.kind === "locked"
              ? t("talkAsk.locked", { name })
              : line.kind === "denied"
                ? t("talkAsk.denied", { name })
                : line.ask.sentTo.length === 1
                  ? t("talkAsk.sent", { name, person: dir.memberById.get(line.ask.sentTo[0] ?? "")?.name ?? name })
                  : t("talkAsk.sentTeam", { name });
  const sentTo = line.kind === "sent" && line.ask.sentTo.length === 1 ? line.ask.sentTo[0] : undefined;
  const named = [
    { name, agentId: line.agentId },
    line.kind === "decide"
      ? { name: person, personId: line.ask.requesterUserId }
      : { name: dir.memberById.get(sentTo ?? "")?.name ?? "", personId: sentTo },
  ];
  return (
    <View style={[styles.one, card.style]} accessibilityLiveRegion="polite">
      <View style={styles.head}>
        <LineIcon name={line.kind === "sent" ? "check" : "lock"} size={15} color={colors.muted} variant="small" />
        <View style={styles.words}>
          <Text
            variant="small"
            tone={line.kind === "decide" ? "ink" : "ink2"}
            style={line.kind === "decide" && styles.bold}
          >
            {withAgentFaces(sentence, named, words)}
          </Text>
          {line.kind === "decide" ? (
            <Text variant="footnote" tone="faint" style={styles.detail}>
              {t("common.joinSentences", { a: t("talkAsk.requestSub"), b: t("talkAsk.onlyYou", { name }) })}
            </Text>
          ) : null}
        </View>
      </View>
      {share && share.actions.length > 0 ? (
        <View style={[styles.act, styles.acts, styles.said]}>
          {share.actions.map((a) => (
            <RowAction key={a.label} label={a.label} strong={a.primary} disabled={share.busy} onPress={a.onPress} />
          ))}
        </View>
      ) : null}
      {line.kind === "locked" || nobody ? (
        <View style={[styles.act, styles.said]}>
          <RowAction
            label={nobody?.ask ? t("audience.plan.ask", { owner: nobody.ask }) : t("talkAsk.ask")}
            strong
            disabled={ask.isPending || message.local !== undefined}
            onPress={() => {
              tapHaptic();
              ask.mutate(
                { messageId: message.id, agentId: line.agentId },
                { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) },
              );
            }}
          />
        </View>
      ) : null}
      {decide}
    </View>
  );
}

/** An ask to decide: which one, whose and where. */
export interface TalkAsked {
  id: string;
  requesterUserId: string;
  channelId: string;
}

/**
 * Deciding an ask, under the message and in Atividade: "Responder esta vez" lets this one message through, "Deixar
 * sempre" first adds the person to the agent's "Quem pode falar" (with the questions every widening asks).
 */
export function useTalkDecision(agent: Agent, ask: TalkAsked) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const decide = useDecideTalkAsk(orgId, ask.channelId);
  const widen = useWidenAudience(orgId, agent.id);
  const widenAsk = useWidenAsk(agent);
  const fail = (error: unknown) => toast({ title: errorText(t, error), icon: "x" });
  const run = (decision: "once" | "always" | "denied") => {
    tapHaptic();
    decide.mutate({ askId: ask.id, decision }, { onError: fail });
  };
  const always = () => {
    const audience = audienceWith(agent, ask.requesterUserId);
    if (!audience) return run("always");
    tapHaptic();
    widen
      .saveAsync(audience, widenAsk(audience))
      .then((saved) => saved && decide.mutate({ askId: ask.id, decision: "always" }, { onError: fail }))
      .catch(fail);
  };
  return { run, always, busy: decide.isPending || widen.busy };
}

/** What a `talk_request` asks me to decide; null once it is decided, and where its agent isn't one I see. */
export function useTalkRequest(n: AppNotification): { agent: Agent; ask: TalkAsked } | null {
  const agent = useRowDirectory().agentById.get(n.source.agentId ?? "");
  const { requestId, channelId } = n.source;
  const requester = n.actors[0]?.type === "user" ? n.actors[0].id : undefined;
  if (n.kind !== "talk_request" || n.doneAt || !agent || !requestId || !channelId || !requester) return null;
  return { agent, ask: { id: requestId, requesterUserId: requester, channelId } };
}

/** `talk_request` in Atividade: the same three answers as under the message. */
export function TalkRequestActions({ n }: { n: AppNotification }) {
  const request = useTalkRequest(n);
  return request ? <RequestButtons {...request} /> : null;
}

function RequestButtons({ agent, ask }: { agent: Agent; ask: TalkAsked }) {
  const { t } = useTranslation();
  const { run, always, busy } = useTalkDecision(agent, ask);
  return (
    <View style={styles.buttons}>
      <Button variant="primary" size="sm" label={t("talkAsk.once")} disabled={busy} onPress={() => run("once")} />
      <Button variant="ghost" size="sm" label={t("talkAsk.always")} disabled={busy} onPress={always} />
      <Button variant="ghost" size="sm" label={t("talkAsk.notNow")} disabled={busy} onPress={() => run("denied")} />
    </View>
  );
}

/**
 * Around the conversation's rows: where no agent answers me, my last message says so, as on the web. `here` is off where
 * that isn't asked (a DM, a mission, a handed task, a channel I'm not in, an older page apart from the end).
 */
export function TalkPlaceScope({
  channelId,
  threadId,
  list,
  here,
  children,
}: {
  channelId: string;
  threadId: string | null;
  list: readonly Message[];
  here: boolean;
  children: ReactNode;
}) {
  const orgId = useOrgId();
  const { org } = useOrg();
  const dir = useDirectory();
  const speaks = here && can(org ?? undefined, "talk_to_agents");
  const members = useRoster(orgId, channelId, speaks).data;
  const agents = useMemo(
    () => (speaks ? (members ?? []).flatMap((m) => (m.type === "agent" ? (dir.agentById.get(m.id) ?? []) : [])) : null),
    [speaks, members, dir.agentById],
  );
  const last = list.findLast((m) => m.threadId === threadId);
  const place = useTalkPlace(orgId, channelId, useMeId(), last, agents, dir.memberByHandle);
  return <TalkPlaceContext.Provider value={place}>{children}</TalkPlaceContext.Provider>;
}

/** The agents the draft names that don't answer me (none when my roles don't talk to agents at all). */
export function lockedIn(text: string, agents: readonly Agent[], talks: boolean): Agent[] {
  return talks ? lockedMentions(text, agents) : [];
}

/** In the field while the draft names agents that don't answer me: said before sending, a note each. */
export const TalkComposerHint = ({ agents }: { agents: readonly Agent[] }) =>
  agents.map((a) => <HintLine key={a.id} agent={a} />);

/** One agent's note: its plan's, with the way out (`usePlanShare`), else that I may ask after sending. */
function HintLine({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const share = usePlanShare(agent);
  return (
    <ComposerNote
      icon="lock"
      acts={
        share && share.actions.length > 0
          ? share.actions.map((a) => (
              <RowAction key={a.label} label={a.label} strong={a.primary} disabled={share.busy} onPress={a.onPress} />
            ))
          : null
      }
    >
      {share ? share.text : t("talkAsk.composer", { name: agent.name })}
    </ComposerNote>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  end: { alignSelf: "flex-end", alignItems: "flex-end" },
  // As the reach rows beside it (ReachLines.tsx): the icon on the words' first line, the actions under them.
  one: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    gap: 4,
    paddingVertical: 12,
    ...ROW_CARD_INSET,
    ...CUT_CARD,
  },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  words: { flexShrink: 1, minWidth: 0 },
  bold: { fontWeight: "600" },
  detail: { marginTop: 2 },
  // The text column: the icon's 15 and the 8 after it.
  act: { paddingLeft: 15 + 8, alignItems: "flex-start" },
  // A `RowAction` keeps 4 around its word: the word, not its room, stands on the sentence's edge.
  said: { marginLeft: ROW_CARD_INSET.paddingRight - ROW_CARD_INSET.paddingLeft },
  acts: { flexDirection: "row", flexWrap: "wrap", columnGap: 16 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
});
