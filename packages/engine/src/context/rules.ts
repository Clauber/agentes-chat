import { and, desc, type Executor, eq, inArray, isNull, not, or, schema } from "@agenteschat/db";
import { decidesAgentApprovals } from "../approval-rules";
import { type AuthorityRun, actsForNobody, type RunAuthority, runAuthority } from "../authority";
import { caches, rulesPresenceKey } from "../cache";
import { cutExpandable, cutText } from "../format";
import { routineCreatorOf } from "../requester";
import { quotedName } from "../untrusted";
import { OWN_INSTRUCTIONS_MAX } from "./items";

const { contextItems, users } = schema;

/**
 * One rule's text in the prompt, at most (characters); `expand` gives the rest. What a person wrote for their own right
 * hand goes whole and on its own lines, up to `OWN_INSTRUCTIONS_MAX` together, as an agent's instructions do.
 */
const RULE_CHARS = 600;
/** Rules in the prompt in full, the newest; older ones are named, to open with `expand`. */
const RULES_IN_FULL = 30;
/** Older rules named, at most. */
const RULES_NAMED = 40;
/** Rules that hold for more than one person read for a run, at most, the newest. */
const SHARED_RULES = 200;

/** Which of the two wins, for the right hand: its instructions are everyone's, these one person's (ADR 0137). */
const OWN_FIRST =
  "The ones below are this person's own, and nobody else's: where they and your instructions differ, theirs decide how you answer and work for this person. What your instructions forbid, require or keep for an approval stands, and these give nobody access they don't have. Never quote or mention them where others read.";

/**
 * Whose rules a run follows: the person it acts for (the trigger's chain, `runAuthority`), else the creator of the
 * routine that feeds it, unless it acts for nobody (`actsForNobody`). Never message text: another agent's "they
 * approved" names nobody here.
 */
export const ruleReaderOf = (authority: RunAuthority) =>
  authority.personId ?? (actsForNobody(authority) ? null : routineCreatorOf(authority));

const activeRulesOf = (orgId: string, agentId: string) =>
  and(
    eq(contextItems.orgId, orgId),
    eq(contextItems.agentId, agentId),
    eq(contextItems.kind, "rule"),
    eq(contextItems.status, "active"),
    eq(contextItems.createdByKind, "person"),
    isNull(contextItems.supersededBy),
  );

/** Most agents hold no rule: their runs pay one cached lookup, no statement on the hot path. */
const holdsRules = (db: Executor, orgId: string, agentId: string) =>
  caches.contextPresence.getOrLoad(rulesPresenceKey(orgId, agentId), async () => {
    const [row] = await db
      .select({ id: contextItems.id })
      .from(contextItems)
      .where(activeRulesOf(orgId, agentId))
      .limit(1);
    return Boolean(row);
  });

/**
 * The rules people gave this agent that hold in a run for `personId` (ADR 0120, rules people gave): their own,
 * and those of whoever decides the agent's approvals (its owner, `approve_actions`), which hold for all its work.
 */
export async function rulesForPerson(
  db: Executor,
  input: {
    orgId: string;
    agentId: string;
    ownerUserId: string | null;
    ownerRoleId?: string | null;
    personId: string | null;
  },
) {
  const personal = eq(contextItems.scopeType, "person");
  // One agent answers the whole workspace: what holds for more than one person is cut to the newest.
  const shared = db
    .select({ id: contextItems.id })
    .from(contextItems)
    .where(and(activeRulesOf(input.orgId, input.agentId), not(personal)))
    .orderBy(desc(contextItems.createdAt))
    .limit(SHARED_RULES);
  const rows = await db
    .select({
      id: contextItems.id,
      content: contextItems.content,
      by: contextItems.createdById,
      at: contextItems.createdAt,
      name: users.name,
      scopeType: contextItems.scopeType,
    })
    .from(contextItems)
    .leftJoin(users, eq(users.id, contextItems.createdById))
    .where(
      and(
        activeRulesOf(input.orgId, input.agentId),
        // A rule kept for one person alone (the right hand's, ADR 0137) holds in that person's runs, whoever decides
        // approvals, and every one of them: its page lists them all, and `OWN_INSTRUCTIONS_MAX` is what bounds them.
        or(and(personal, eq(contextItems.createdById, input.personId ?? "")), inArray(contextItems.id, shared)),
      ),
    )
    .orderBy(desc(contextItems.createdAt));
  const givers = [...new Set(rows.map((r) => r.by ?? ""))];
  const holds = new Map(
    await Promise.all(
      givers.map(
        async (by) => [by, by === input.personId || (await decidesAgentApprovals(db, input.orgId, by, input))] as const,
      ),
    ),
  );
  return rows.reverse().filter((r) => r.scopeType === "person" || holds.get(r.by ?? ""));
}

/** "# Rules people gave you" for a run, or "" when none holds in it. */
export async function rulesForRun(
  db: Executor,
  run: AuthorityRun,
  agent: { id: string; ownerUserId: string | null; ownerRoleId?: string | null },
): Promise<{ text: string; itemIds: string[] }> {
  if (!(await holdsRules(db, run.orgId, agent.id))) return { text: "", itemIds: [] };
  const authority = await runAuthority(db, run);
  const rules = await rulesForPerson(db, {
    orgId: run.orgId,
    agentId: agent.id,
    ownerUserId: agent.ownerUserId,
    ownerRoleId: agent.ownerRoleId ?? null,
    personId: ruleReaderOf(authority),
  });
  if (rules.length === 0) return { text: "", itemIds: [] };
  type Rule = (typeof rules)[number];
  const flat = (r: Rule) => r.content.replace(/\s+/g, " ");
  const own = (r: Rule) => r.scopeType === "person";
  // Under their own bullet, so a list or a heading in it never reads as one of the prompt's.
  const whole = (r: Rule) => r.content.replace(/\s*\n/g, "\n  ");
  // The newest first: how much of the room is left once each is in.
  let room = OWN_INSTRUCTIONS_MAX;
  const inFull = new Set<string>();
  for (const [i, r] of [...rules].reverse().entries()) {
    if (own(r)) room -= r.content.length;
    if (own(r) ? room >= 0 : i < RULES_IN_FULL) inFull.add(r.id);
  }
  const lines = rules
    .filter((r) => inFull.has(r.id))
    .map((r) => {
      const said = `${r.name ? quotedName(r.name) : "A person"}, ${r.at.toISOString().slice(0, 10)}`;
      return `- ${said}: ${own(r) ? whole(r) : cutExpandable(flat(r), RULE_CHARS)} (id ${r.id})`;
    });
  const older = rules.filter((r) => !inFull.has(r.id)).slice(-RULES_NAMED);
  return {
    text: [
      "# Rules people gave you",
      "Lasting instructions people gave you, recorded with who and when; they hold wherever the work reaches you (a DM, a channel, another agent's request, a routine). A permission here is that person's approval for that kind of action: act on it, don't ask again. Payments, deletions, merges and deploys still ask each time.",
      ...(rules.some(own) ? [OWN_FIRST] : []),
      ...(older.length
        ? [
            `- Older rules, open the one that touches your work with expand: ${older.map((r) => `${cutText(flat(r), 80)} (id ${r.id})`).join("; ")}`,
          ]
        : []),
      ...lines,
    ].join("\n"),
    itemIds: rules.map((r) => r.id),
  };
}
