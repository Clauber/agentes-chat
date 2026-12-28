import { type Skill, useSkillUsage } from "@agenteschat/client";
import { useDirectory, useOrgId } from "../shared/hooks";
import { knowersOf } from "./logic";

/** The agents that know a skill, of the ones the reader sees. An older server says so agent by agent. */
export function useKnowers(s: Pick<Skill, "id" | "agentIds"> | undefined) {
  const { agentById } = useDirectory();
  const told = useSkillUsage(useOrgId(), s !== undefined && s.agentIds === undefined);
  if (!s) return [];
  return knowersOf(s.agentIds ? s : { agentIds: (told.get(s.id) ?? []).map((a) => a.id) }, agentById);
}
