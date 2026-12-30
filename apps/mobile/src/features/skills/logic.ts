import type { Agent, Skill } from "@agenteschat/client";
import { namesText, upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { myChangeText } from "@agenteschat/client/lib/skill-changes";
import { bySkillUse, searchSkills, skillRepo, skillScopes } from "@agenteschat/client/lib/skills";
import type { TFunction } from "i18next";
import type { IconName } from "@/ui";

/** Past this many skills the list has a search. */
export const SKILLS_INLINE = 6;
/** From this many on, the skills of one repository are a line that opens to them. Fewer would only be hidden by it. */
const REPO_FOLDS = 4;

/** The icons a skill may carry (`SKILL_ICONS` on the server), as the phone draws them. */
const ICONS = {
  book: "book",
  chart: "chart",
  document: "doc",
  page: "doc",
  table: "spreadsheet",
  mail: "mail",
  message: "message",
  quote: "quote",
  image: "image",
  video: "video",
  code: "code",
  pullRequest: "pullRequest",
  issues: "issue",
  calendar: "calendar",
  search: "search",
  globe: "globe",
  wallet: "wallet",
  coin: "wallet",
  send: "send",
  note: "note",
  members: "members",
  person: "person",
  shield: "shield",
  bulb: "bulb",
  database: "server",
  diagram: "shape",
  drive: "drive",
  edit: "pen",
  list: "list",
  phone: "phone",
  repo: "code",
  routines: "replay",
  mic: "mic",
  layers: "duplicate",
  flag: "flag",
  check: "check",
  clock: "clock",
} as const satisfies Record<string, IconName>;

/** A skill's mark; a book for one with none, or with one this app doesn't know. */
export const skillIcon = (s: Pick<Skill, "icon">): IconName =>
  s.icon && Object.hasOwn(ICONS, s.icon) ? ICONS[s.icon as keyof typeof ICONS] : "book";

export interface SkillGroup {
  /** `team`, `mine`, `others` (other people's personal ones), or the repository its skills came from (`owner/repo`). */
  key: string;
  /** They came from one repository: one line of the list, which opens to them. */
  repo?: true;
  items: Skill[];
}

/**
 * The list of skills in its groups, each by use: the team's own, the reader's, the many that came from one repository
 * (so a library of twenty doesn't stand over what the team wrote) and other people's personal ones. What is looked for
 * stands among the team's or the reader's, wherever it came from.
 */
export function skillGroups(skills: readonly Skill[], me: string, q = ""): SkillGroup[] {
  const { team, mine, others } = skillScopes(searchSkills(skills, q).sort(bySkillUse), me);
  const repos = new Map<string, Skill[]>();
  for (const s of q.trim() ? [] : [...team, ...mine].sort(bySkillUse)) {
    const repo = skillRepo(s);
    if (repo) repos.set(repo, [...(repos.get(repo) ?? []), s]);
  }
  const together = [...repos].filter(([, items]) => items.length >= REPO_FOLDS);
  const out = new Set(together.flatMap(([, items]) => items));
  const groups: SkillGroup[] = [
    { key: "team", items: team.filter((s) => !out.has(s)) },
    { key: "mine", items: mine.filter((s) => !out.has(s)) },
    ...together.map(([key, items]) => ({ key, repo: true as const, items })),
    { key: "others", items: others },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** The agents that know a skill. One that left the team, or that the reader can't see, isn't among them. */
export const knowersOf = <A extends Pick<Agent, "id">>(
  s: Pick<Skill, "agentIds">,
  agentById: ReadonlyMap<string, A>,
): A[] => (s.agentIds ?? []).flatMap((id) => agentById.get(id) ?? []);

/**
 * Who knows a skill and how much it was used this week: "Ada e Téo · 5 vezes esta semana". The only one who knows what
 * they learned by themselves is said to have learned it. `own`: among the team's, one's own is said to be so. One that
 * only some people see says so, and one with a change of the reader's own where that stands.
 */
export function skillRowLine(
  t: TFunction,
  locale: string,
  s: Pick<Skill, "agentIds" | "agentsCount" | "weekUses" | "origin" | "ownerAgentId" | "access" | "myChange">,
  knowers: readonly Pick<Agent, "id" | "name">[],
  own = false,
): string {
  const [first] = knowers;
  const who =
    s.agentIds === undefined
      ? upperFirst(t("skills.usedBy", { count: s.agentsCount ?? 0 }), locale)
      : !first
        ? t("skills.teach.nobody")
        : knowers.length === 1 && s.origin === "agent" && s.ownerAgentId === first.id
          ? upperFirst(t("skills.page.learnedBy", agentGrammar(first.name)), locale)
          : namesText(
              t,
              knowers.map((a) => a.name),
            );
  const uses = s.weekUses ?? 0;
  const change = myChangeText(t, s);
  if (change) return upperFirst(change, locale);
  return [
    own ? upperFirst(t("skills.page.onlyYours"), locale) : null,
    who,
    uses > 0 ? t("skills.agentTab.week", { count: uses }) : null,
    s.access?.everyone === "none" ? t("skills.page.few") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
