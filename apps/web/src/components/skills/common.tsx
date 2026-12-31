import type { Skill, SkillEvent } from "@agenteschat/client";
import type { SkillNames } from "@agenteschat/client/lib/skill-changes";
import { Avatar, type AvatarProps, cx, Icon, type IconName } from "@agenteschat/ui";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";

/*
 * What every skill screen shows of a skill: its name for people (else its file name), its line (else what its
 * SKILL.md says), its icon on the connector plate, and the faces of the agents that know it.
 */

export { skillLine, skillTitle } from "@agenteschat/client/lib/skills";

/** The icons a skill may carry (`SKILL_ICONS` on the server); anything else is a book. */
const ICONS: ReadonlySet<string> = new Set<IconName>([
  "book",
  "chart",
  "document",
  "page",
  "table",
  "mail",
  "message",
  "quote",
  "image",
  "video",
  "code",
  "pullRequest",
  "issues",
  "calendar",
  "search",
  "globe",
  "wallet",
  "coin",
  "send",
  "note",
  "members",
  "person",
  "shield",
  "bulb",
  "database",
  "diagram",
  "drive",
  "edit",
  "list",
  "phone",
  "repo",
  "routines",
  "mic",
  "layers",
  "flag",
  "check",
  "clock",
]);
export const skillIcon = (s: Pick<Skill, "icon">): IconName =>
  s.icon && ICONS.has(s.icon) ? (s.icon as IconName) : "book";

/** The skill's icon on the connector plate (as an app's in Connectors): `md` in a card's rows, `lg` in lists. */
export function SkillMark({ skill, size = "lg" }: { skill: Pick<Skill, "icon">; size?: "md" | "lg" }) {
  return (
    <span
      className={cx(
        "connector-icon connector-icon--mono",
        size !== "md" && "connector-icon--lg",
        `sk-mark sk-mark--${size}`,
      )}
      aria-hidden="true"
    >
      <Icon name={skillIcon(skill)} size={size === "md" ? 16 : 20} />
    </span>
  );
}

/** Why a skill of the right hand's isn't theirs to change (`rightHandLockText`). */
export const RightHandLock = ({ text }: { text: string }) => (
  <p className="muted ac-iconline">
    <Icon name="lock" size={16} />
    <span>{text}</span>
  </p>
);

/** The faces of the agents that know a skill, the first few, each named on hover. */
export function SkillFaces({
  ids,
  nameOf,
  max = 5,
}: {
  ids: readonly string[];
  nameOf: (id: string) => string;
  max?: number;
}) {
  // An empty cell keeps the row's columns in place.
  if (ids.length === 0) return <span className="ac-avatar-stack sk-faces" aria-hidden="true" />;
  return (
    <span className="ac-avatar-stack sk-faces">
      {ids.slice(0, max).map((id) => (
        <AgentAvatar key={id} agentId={id} name={nameOf(id)} size="xs" labelled title={nameOf(id)} />
      ))}
      {ids.length > max && <span className="ac-avatar-stack__more">+{ids.length - max}</span>}
    </span>
  );
}

/** What a skill's screens call the people, agents and roles whose ids it holds. */
export function useSkillNames(): SkillNames {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const mine = me.user.id;
  return useMemo(
    () => ({
      me: mine,
      person: (id) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson"),
      agent: (id) => dir.anyAgent(id)?.name ?? t("channel.unknownAgent"),
      role: (id) => dir.roleName(id) ?? null,
    }),
    [dir, mine, t],
  );
}

export function PersonFace({ id, size = "sm" }: { id: string; size?: AvatarProps["size"] }) {
  const { org } = useOrg();
  const person = useDirectory(org.id).memberById.get(id);
  const { t } = useTranslation();
  return <Avatar name={person?.name ?? t("channel.unknownPerson")} imageUrl={person?.image} size={size} framed />;
}

/** Who made a change or a version: a person's face, an agent's, or the skill's link. */
export function ByFace({ by, size = "sm" }: { by: SkillEvent["by"]; size?: AvatarProps["size"] }) {
  const names = useSkillNames();
  if (by?.type === "agent") return <AgentAvatar agentId={by.id} name={names.agent(by.id)} size={size} />;
  if (by) return <PersonFace id={by.id} size={size} />;
  return (
    <span className="sk-glyph" data-size={size} aria-hidden="true">
      <Icon name="link" size={16} />
    </span>
  );
}
