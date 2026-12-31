import type { TFunction } from "i18next";
import type { Agent, Message, RosterMember, TalkAsk } from "../api/types";
import { audienceNotice, canTalk, modeOf, planKeepsOut } from "./audience";
import { mentionsEveryone } from "./everyone";
import { firstName, NAMES_SHOWN, namesText } from "./format";
import { mentionsHandle } from "./markdown";
import { replyOf } from "./reply";
import { isRightHand } from "./right-hand";

/**
 * "Pedir para falar" (`talk_request`): what shows under a message about the agents it named that don't answer its
 * author. The author sees why and asks (`locked`), then that it went out (`sent`) or was refused (`denied`); once let
 * through, nothing (the agent's receipt says the rest). Whoever looks after the agent sees the waiting ask (`decide`),
 * and nobody else sees anything: a person's reach is theirs to see.
 */
export type TalkLine =
  /** My roles, or this channel, keep me from agents (`TalkRefusal`): said once for all it named, never an ask. */
  | { kind: "refused"; agentId: string; code: TalkRefusal }
  | { kind: "locked"; agentId: string }
  /** It named nobody, and none of the conversation's agents (`agents`) answers me: asked of the first one's owner. */
  | { kind: "nobody"; agentId: string; agents: readonly Agent[] }
  /** Its audience takes me, but its plan answers only its owner (`planKeepsOut`): who decides, never an ask. */
  | { kind: "plan"; agentId: string }
  | { kind: "sent"; agentId: string; ask: TalkAsk }
  | { kind: "denied"; agentId: string; ask: TalkAsk }
  | { kind: "decide"; agentId: string; ask: TalkAsk };

/** Why no agent answers what I write, whoever it is: my roles don't talk to agents, or this channel's exceptions. */
export type TalkRefusal = "audience.no_talk" | "channel.agents_denied";

export const talkRefusal = (talks: boolean, here: boolean): TalkRefusal | null =>
  !talks ? "audience.no_talk" : !here ? "channel.agents_denied" : null;

export const isTalkRefusal = (code: string | undefined): code is TalkRefusal =>
  code === "audience.no_talk" || code === "channel.agents_denied";

type AgentFacts = Pick<Agent, "id" | "canTalk" | "brain">;

/**
 * What a conversation's messages say of asks to talk beyond the ones naming an agent (`useTalkPlace`): my last one met
 * with silence, and the ones asked from. Read once for them all, so a row that says nothing reads nothing.
 */
export interface TalkPlace {
  silence: Silence | null;
  asked: ReadonlySet<string>;
}

/** Whether a person's message may have a line of `talkLinesOf`. */
export const mayHaveTalkLines = (m: Pick<Message, "id" | "mentionedAgentIds">, place: TalkPlace | null) =>
  m.mentionedAgentIds.length > 0 || place?.silence?.messageId === m.id || place?.asked.has(m.id) === true;

/** My message that gets silence (`silenceOf`), and the conversation's agents, none of which answers me. */
export interface Silence {
  messageId: string;
  agents: readonly Agent[];
}

const answersMe = (a: Agent) => canTalk(a) && !planKeepsOut(a);

/** Whether some agent here may leave my message in silence, so how each answers there (its roster) is worth reading. */
export const someKeepOut = (here: readonly Agent[]) => here.some((a) => !isRightHand(a) && !answersMe(a));

/**
 * The conversation's agents that answer there on their own when none answers me, so a message that names nobody gets
 * silence for whom they answer; null otherwise. One that waits for a mention there (`autoReply`) leaves such a message to
 * everyone alike, and the right hand counts for neither: the router never leaves it a message as the only one left.
 */
export function nobodyAnswers(
  here: readonly Agent[],
  roster: readonly Pick<RosterMember, "id" | "autoReply">[],
): readonly Agent[] | null {
  const quiet = new Set(roster.filter((m) => m.autoReply === false).map((m) => m.id));
  const own = here.filter((a) => !isRightHand(a) && !quiet.has(a.id));
  return own.length > 0 && !own.some(answersMe) ? own : null;
}

/**
 * The conversation's last message, when it is mine and waits for an agent that won't come (`agents`: `nobodyAnswers`).
 * Null once anyone writes after it, where it was meant for people (it names or answers one, or names everyone), an
 * agent took it all the same, or its own receipt already says why nobody does (no AI, the month's used up).
 */
export function silenceOf(
  last: Message | undefined,
  me: string | null,
  agents: readonly Agent[] | null,
  /** The team's people by handle, lower case. */
  people: ReadonlyMap<string, unknown>,
): Silence | null {
  if (!agents || !last || last.author.type !== "person" || last.author.id !== me) return null;
  if (last.deleted || last.local === "failed" || last.mentionedAgentIds.length > 0) return null;
  const r = last.receipts;
  if (r && (r.noAi || r.platformCap || r.handled.length > 0 || r.pickedBy.length > 0)) return null;
  if (replyOf(last.meta)?.author.type === "person") return null;
  if (last.body.includes("@") && [...people.keys()].some((handle) => mentionsHandle(last.body, handle))) return null;
  if (mentionsEveryone(last.body)) return null;
  return { messageId: last.id, agents };
}

export function talkLinesOf(
  message: Pick<Message, "id" | "author" | "mentionedAgentIds" | "local" | "receipts">,
  me: string,
  agentById: ReadonlyMap<string, AgentFacts>,
  asks: readonly TalkAsk[] | undefined,
  /** With one, no agent's owner can change a thing, so I'm not offered to ask. */
  refusal: TalkRefusal | null,
  silence: Silence | null = null,
): TalkLine[] {
  const silent = silence?.messageId === message.id ? silence.agents : null;
  if (message.local && !silent) return [];
  const here = (asks ?? []).filter((a) => a.messageId === message.id);
  const out: TalkLine[] = here
    .filter((a) => a.canDecide && a.status === "pending")
    .map((ask) => ({ kind: "decide", agentId: ask.agentId, ask }));
  if (message.author.type !== "person" || message.author.id !== me) return out;
  const mine = here.filter((a) => a.requesterUserId === me);
  for (const agentId of new Set([...message.mentionedAgentIds, ...mine.map((a) => a.agentId)])) {
    const ask = mine.find((a) => a.agentId === agentId);
    if (ask?.status === "pending") out.push({ kind: "sent", agentId, ask });
    else if (ask?.status === "denied") out.push({ kind: "denied", agentId, ask });
    // The server's receipt, once there, says whether it kept the agent out of this message (an old message it
    // answered before its audience changed isn't one to ask about).
    else if (!ask && !refusal && agentById.get(agentId)?.canTalk === false && !answeredBefore(message, agentId))
      out.push({ kind: "locked", agentId });
    else if (!ask && !refusal && planKeepsOut(agentById.get(agentId)) && message.receipts?.blocked?.includes(agentId))
      out.push({ kind: "plan", agentId });
    else if (!ask && refusal && message.receipts?.blocked?.includes(agentId) && !out.some((l) => l.kind === "refused"))
      out.push({ kind: "refused", agentId, code: refusal });
  }
  if (silent && asks && mine.length === 0) out.push(...silentLine(silent, me, asks, refusal));
  return out;
}

/** Why nobody answers, and the way out: one ask at a time, so while one of theirs waits it says that instead. */
function silentLine(
  agents: readonly Agent[],
  me: string,
  asks: readonly TalkAsk[],
  refusal: TalkRefusal | null,
): TalkLine[] {
  const first = agents.find((a) => a.canTalk === false) ?? agents[0];
  if (!first) return [];
  if (refusal) return [{ kind: "refused", agentId: first.id, code: refusal }];
  const waiting = asks.find(
    (a) => a.requesterUserId === me && a.status === "pending" && agents.some((x) => x.id === a.agentId),
  );
  if (waiting) return [{ kind: "sent", agentId: waiting.agentId, ask: waiting }];
  return first.canTalk === false
    ? [{ kind: "nobody", agentId: first.id, agents }]
    : [{ kind: "plan", agentId: first.id }];
}

/**
 * The words of a `nobody` line: "Ada and Atlas answer only João for now." with "Ask João", or that they answer only some
 * people. `ask` is null where the first one's owner isn't a person I see (a role's, nobody's): the button says "Ask to
 * talk".
 */
export function nobodyWords(
  t: TFunction,
  agents: readonly Agent[],
  nameOf: (userId: string) => string | undefined,
  roleName: (roleId: string) => string | undefined,
): { text: string; ask: string | null } {
  const owner = agents.find((a) => a.canTalk === false)?.ownerUserId ?? null;
  const name = owner ? nameOf(owner) : undefined;
  const ask = name ? firstName(name) : null;
  const [only] = agents;
  const text =
    ask && agents.every((a) => a.canTalk === false && modeOf(a) === "owner" && a.ownerUserId === owner)
      ? t("talkAsk.nobodyOwner", {
          count: agents.length,
          agents: namesText(
            t,
            agents.map((a) => a.name),
            NAMES_SHOWN,
          ),
          owner: ask,
        })
      : agents.length === 1 && only
        ? audienceNotice(t, only, nameOf, roleName)
        : t("talkAsk.nobodySome");
  return { text, ask };
}

const answeredBefore = (message: Pick<Message, "receipts">, agentId: string) =>
  message.receipts?.blocked !== undefined && !message.receipts.blocked.includes(agentId);

/**
 * The agents a draft @mentions that don't answer me (`canTalk` false, or its plan keeps me out: `planKeepsOut`), in
 * the order the team lists them.
 */
export function lockedMentions<A extends Pick<Agent, "handle" | "canTalk" | "brain">>(
  text: string,
  agents: readonly A[],
): A[] {
  if (!text.includes("@")) return [];
  return agents.filter((a) => (a.canTalk === false || planKeepsOut(a)) && mentionsHandle(text, a.handle));
}
