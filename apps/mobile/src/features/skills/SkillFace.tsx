import type { Agent, Skill } from "@agenteschat/client";
import { AppMark } from "../connectors/AppTile";
import { AgentFace } from "../shared/Face";
import { GroupFace } from "../shared/GroupFace";
import { skillIcon } from "./logic";

/** A skill's own mark, on the soft tile an app's stands on. */
export const SkillMark = ({ skill, size }: { skill: Pick<Skill, "icon">; size: number }) => (
  <AppMark icon={skillIcon(skill)} size={size} />
);

/** Who knows a skill, as its face: the one agent, several in one tile, or its own mark while nobody does. */
export function SkillFace({
  skill,
  knowers,
  size,
}: {
  skill: Pick<Skill, "icon">;
  knowers: readonly Pick<Agent, "id">[];
  size: number;
}) {
  const [first] = knowers;
  if (!first) return <SkillMark skill={skill} size={size} />;
  if (knowers.length === 1) return <AgentFace agentId={first.id} size={size} live={false} />;
  return <GroupFace agentIds={knowers.map((a) => a.id)} size={size} />;
}
