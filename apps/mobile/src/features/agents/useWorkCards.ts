import type { TaskManagerView } from "@agenteschat/client";
import { WORK_TICK_MS } from "@agenteschat/client/lib/agent-work";
import { opensDetails } from "@agenteschat/client/lib/audience";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { samePlain } from "../chats/rowFacts";
import { useDirectory, useMeId, useNow } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { usePresenceOf } from "../status/hooks";
import { saysOf } from "../status/logic";
import { type CardSeen, cardNow } from "./at-work";
import type { TeamState } from "./team-list";
import { cardSeen, type WorkCardFacts, workCardFacts } from "./work-card";

/** How often what each one is doing is asked, and, with nobody at work, whether that has changed. */
export const WORKING_POLL_MS = 5_000;
export const QUIET_POLL_MS = 15_000;

export interface WorkCard {
  id: string;
  facts: WorkCardFacts;
  color: AgentColorName;
  /** Its page is there for me to open. */
  page: boolean;
}

/**
 * What the card of each agent at work says now (`view`: the task manager), the same object while nothing in it changes;
 * each remembers its work for when it ends under one's eyes. An agent left out of `ids` is forgotten.
 */
export function useWorkCards(
  ids: readonly string[],
  states: ReadonlyMap<string, TeamState>,
  view: Pick<TaskManagerView, "tasks" | "ended"> | undefined,
): WorkCard[] {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const meId = useMeId();
  const presence = usePresenceOf();
  const now = useNow(WORK_TICK_MS);
  const kept = useRef<ReadonlyMap<string, { facts: WorkCardFacts; seen: CardSeen | null }>>(new Map());
  const ctx = {
    t,
    locale: i18n.language,
    now,
    meId,
    agentName: (id: string) => dir.agentById.get(id)?.name,
  };
  const cards = ids.flatMap((id) => {
    const agent = dir.agentById.get(id);
    if (!agent) return [];
    const before = kept.current.get(id);
    const seen = before?.seen ?? null;
    const state = states.get(id);
    const card = cardNow(id, state, view, seen);
    const next = workCardFacts(agent, card, { state, seen, says: saysOf(presence.agent(id)) }, ctx);
    const facts = before && samePlain(before.facts, next) ? before.facts : next;
    return [{ id, facts, color: agentLook(agent).color, page: opensDetails(agent), seen: cardSeen(card, facts, seen) }];
  });
  useLayoutEffect(() => {
    kept.current = new Map(cards.map(({ id, facts, seen }) => [id, { facts, seen }]));
  });
  return cards;
}
