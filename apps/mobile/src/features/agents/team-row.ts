import type { Agent, DirectMessage } from "@agenteschat/client";
import { seesFactsOnly } from "@agenteschat/client/lib/agent-facts";
import { workLine, workTime } from "@agenteschat/client/lib/agent-work";
import { previewBody } from "@agenteschat/client/lib/message-body";
import { noInternetTip } from "@agenteschat/client/lib/outages";
import { agentFaceWord } from "@agenteschat/client/lib/presence";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import type { TFunction } from "i18next";
import type { RowLine } from "../chats/rowFacts";
import { saidOnce } from "../shared/logic";
import type { PresenceOf } from "../status/hooks";
import { doingWords, saysOf } from "../status/logic";
import { plainRole } from "./logic";
import type { TeamState } from "./team-list";
import { workTitle } from "./work";

/**
 * What an agent's row in Agentes says, as plain values worked out once for the whole list: the words are the ones its
 * conversation's row says in Conversas (`rowFacts`), so the same agent reads the same on both.
 */

/** What the rows read, once for all of them. */
export interface TeamRowContext {
  t: TFunction;
  locale: string;
  /** The list's one clock. */
  now: number;
  presence: Pick<PresenceOf, "agent">;
  agentName: (id: string) => string | undefined;
  channelName: (id: string) => string | undefined;
  /** The call it is in, in words; null when it is in none. */
  inCall: (agentId: string) => string | null;
  /** Whether I may connect an AI for it. */
  connects: (agent: Agent) => boolean;
  /** Our conversation's last message, for an agent that says nothing of what it does. */
  talked: ReadonlyMap<string, Pick<NonNullable<DirectMessage["lastMessage"]>, "body" | "meta" | "mediaKind">>;
}

export interface TeamRowFacts {
  /** At work in its aura, dozing when it can't work, or idle. */
  face: "idle" | "run" | "rest";
  /** What it says under its name; null: nothing to say. */
  line: RowLine | null;
  /** Its presence, what it is on the team and the line, for a screen reader. */
  said: string;
}

const FACES: Record<TeamState["kind"], TeamRowFacts["face"]> = {
  asks: "idle",
  works: "run",
  routine: "run",
  away: "rest",
  noAi: "rest",
  out: "rest",
  waits: "idle",
  later: "idle",
  free: "idle",
};

const quiet = (text: string): RowLine | null => (text ? { kind: "last", lead: "", text } : null);

/** What it is on the team, in plain words: what someone wrote it should do, else its role, else what it last said. */
function whatItIs(agent: Agent, { t, talked }: TeamRowContext): string {
  if (isRightHand(agent)) return t("rightHand.labelCapitalized");
  const role = plainRole(agent.instructions) ?? agent.role.trim();
  if (role) return role;
  const last = talked.get(agent.id);
  return last ? previewBody(t, last.body, last.meta ?? null, last.mediaKind) : "";
}

/** The line of what it is on, or of what it waits for. */
function lineOf(agent: Agent, state: TeamState, ctx: TeamRowContext): RowLine | null {
  const { t, locale, now, presence } = ctx;
  const shown = presence.agent(agent.id);
  const work = workLine(
    t,
    locale,
    shown?.work ?? null,
    { agentName: ctx.agentName, channelName: ctx.channelName, here: null },
    now,
  );
  const stands = (word: string, tone: "you" | "on" | "quiet", time: string | null | undefined): RowLine => ({
    kind: "state",
    clock: false,
    word,
    tone,
    rest: time ? ` · ${time}` : "",
  });
  if (state.kind === "asks") {
    if (!state.wait) return stands(t("agentWork.you"), "you", work?.time);
    if (!state.title) return stands(t(`mobile.homeNow.rowWait.${state.wait}`), "you", null);
    return {
      kind: "wait",
      lead: t(`mobile.homeNow.waitLead.${state.wait}`),
      text:
        state.more > 0 ? t("mobile.intentAgents.waitingMore", { title: state.title, count: state.more }) : state.title,
    };
  }
  // In a call, that is what it does: said over its work, as every list does.
  const call = ctx.inCall(agent.id);
  if (call) return { kind: "call", text: call };
  const at = (named: string | null, word: string, since: string): RowLine => {
    const doing = doingWords(saysOf(shown), named);
    return doing ? { kind: "doing", text: doing } : stands(word, "on", workTime(locale, since, now));
  };
  switch (state.kind) {
    case "works":
      return at(state.work?.what ? workTitle(t, state.work) : null, t("agentWork.working"), state.since);
    case "routine":
      return at(state.what, t("mobile.agents.state.routineShort"), state.since);
    case "away":
      return {
        kind: "away",
        text: state.internet
          ? noInternetTip(t, state.internet)
          : t("mobile.outage.rowWaiting", { computer: state.computer ?? "" }),
      };
    case "noAi": {
      const text = t("mobile.agents.state.noAi");
      return ctx.connects(agent) ? { kind: "link", text, act: t("mobile.agents.state.connect") } : quiet(text);
    }
    case "out":
      return quiet(shown?.line?.text ?? whatItIs(agent, ctx));
    case "waits":
    case "later":
      return work ? stands(work.text, "quiet", work.time) : quiet(whatItIs(agent, ctx));
    default: {
      const what = whatItIs(agent, ctx);
      // Somebody's private agent, known by its facts alone.
      return seesFactsOnly(agent)
        ? { kind: "locked", text: [t("agentPage.facts.private"), what].filter(Boolean).join(" · ") }
        : quiet(what);
    }
  }
}

/** A line's words as they are read aloud. */
function sayLine(line: RowLine | null): string | null {
  if (!line) return null;
  if (line.kind === "wait") return `${line.lead} ${line.text}`;
  if (line.kind === "link") return `${line.text}, ${line.act}`;
  return line.kind === "state" ? `${line.word}${line.rest}` : line.text;
}

/** One agent's row. */
export function teamRowFacts(agent: Agent, state: TeamState | undefined, ctx: TeamRowContext): TeamRowFacts {
  const stands = state ?? { kind: "free" as const };
  const line = lineOf(agent, stands, ctx);
  const shown = ctx.presence.agent(agent.id);
  return {
    face: FACES[stands.kind],
    line,
    said: saidOnce(shown && agentFaceWord(ctx.t, shown.presence), agent.role.trim(), sayLine(line)),
  };
}
