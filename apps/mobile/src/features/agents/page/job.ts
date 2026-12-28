import { type TeamReads, type TeamState, teamStates } from "../team-list";

/**
 * What an agent is at work on, for its own page. Everywhere else one state stands for it, and what waits on me comes
 * first (`teamStates`); here that is said in a part of its own, so another job it has on goes on showing.
 */
export function jobState(agentId: string, reads: TeamReads): TeamState {
  const shown = reads.presence.agent(agentId);
  const presence = shown?.work?.state === "you" ? { agent: () => ({ ...shown, work: null }) } : reads.presence;
  return teamStates([{ id: agentId }], { ...reads, waiting: [], presence }).get(agentId) ?? { kind: "free" };
}
