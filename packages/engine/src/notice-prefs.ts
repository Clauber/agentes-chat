import { and, type Database, eq, inArray, schema, sql } from "@agenteschat/db";
import type { NotificationActor, NotificationKind, NotificationLatest } from "./notifications";
import { requirePermission } from "./organizations";

const { agents, organizationMembers, orgRoles, pushDevices } = schema;

/**
 * What reaches a person's devices as a notification (ADR 0071 §8): the phone's and the browser's pushes and the
 * desktop app's banners. Kinds come in categories the person reads, each on or off per person in each workspace
 * (`organization_members.notice_prefs`). The inbox keeps everything either way. The defaults are what pushed
 * before anyone could choose. `waitingEmail` is no device's: it is the email about approvals still waiting
 * (`queueApprovalDigests`). `agentCalls` is no notification's: whether an agent may ring them, in a call, for something
 * urgent they didn't ask to be called about (`startAgentCall`).
 */
export const NOTICE_CATEGORIES = [
  "waiting",
  "waitingEmail",
  "replies",
  "mentions",
  "directMessages",
  "agentMentions",
  "agentMessages",
  "routineReports",
  "agentCalls",
  "threads",
  "tasks",
  "routines",
  "computers",
  "reactions",
] as const;
export type NoticeCategory = (typeof NOTICE_CATEGORIES)[number];

/**
 * The kinds of each category. Anything waiting on the person is `waiting`, whatever its kind. A mention or a DM an
 * agent wrote is `agentMentions` or `agentMessages`, unless a person sent it through the agent, and either one is
 * `routineReports` when a routine delivered it (`noticeCategoryOf`).
 */
export const NOTICE_KINDS: Record<NoticeCategory, readonly NotificationKind[]> = {
  waiting: ["approval", "agent_question", "browser_handoff", "secret_request", "join_request"],
  waitingEmail: [],
  replies: ["agent_reply", "run_failed"],
  mentions: ["mention"],
  directMessages: ["dm", "call_incoming", "call_missed"],
  agentMentions: [],
  agentMessages: [],
  routineReports: [],
  agentCalls: [],
  threads: ["thread_reply"],
  tasks: ["issue_assigned", "issue_comment", "issue_status"],
  routines: [
    "mission_stopped",
    "routine_failed",
    "routine_paused",
    "routine_stalled",
    "agent_unreached",
    "routine_waiting_plan",
    "widget_alert",
  ],
  computers: [
    "machine_connected",
    "computer_ready",
    "plan_reset_unknown",
    "device.in_use",
    "device.waiting",
    "agents_no_internet",
    "computer_disk_full",
    "department_budget",
  ],
  reactions: ["reaction"],
};

export const NOTICE_DEFAULTS: Record<NoticeCategory, boolean> = {
  waiting: true,
  waitingEmail: true,
  replies: true,
  mentions: true,
  directMessages: true,
  agentMentions: true,
  agentMessages: true,
  routineReports: true,
  agentCalls: true,
  threads: false,
  tasks: false,
  routines: true,
  computers: true,
  reactions: false,
};

/** Whose notifications a person wants, when they pick them by name: people, whoever holds a role, and agents. */
export interface NoticeFrom {
  /** Everyone here, whatever `roleIds` and `userIds` say. */
  allPeople: boolean;
  /** Every agent, whatever `agentIds` says. */
  allAgents: boolean;
  roleIds: string[];
  userIds: string[];
  agentIds: string[];
}

export type NoticePrefs = Partial<Record<NoticeCategory, boolean>> & {
  /** Kept while a level is on instead (`on` false), so the person finds their picks again. */
  from?: NoticeFrom & { on: boolean /** Who holds one of `roleIds` now (`noticePrefsSql`). */; inRoles: string[] };
};

/**
 * The category that held each of these before it had a choice of its own: until the person makes one, it follows what
 * they chose there, so who quieted agents' mentions and DMs together still hears neither.
 */
const SPLIT_FROM: Partial<Record<NoticeCategory, NoticeCategory>> = {
  directMessages: "mentions",
  agentMentions: "mentions",
  agentMessages: "agentMentions",
  routineReports: "agentMentions",
};

/**
 * The categories split from `category`, at any depth. With `shown`, those an app shows on their own are left out, and
 * what was split from them with them: its switch for `category` means the rest.
 */
export function noticeSplits(category: NoticeCategory, shown?: (c: NoticeCategory) => boolean): NoticeCategory[] {
  const own = NOTICE_CATEGORIES.filter((c) => SPLIT_FROM[c] === category && !shown?.(c));
  return own.flatMap((c) => [c, ...noticeSplits(c, shown)]);
}

/**
 * How much notifies, in one choice: only what people say to them, people and agents (the defaults), or everything.
 * What waits on the person notifies in all three.
 */
export const NOTICE_LEVELS = ["people", "agents", "all"] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

/** The email and the agents' calls are no notification: a level neither reads nor describes them. */
const OUT_OF_LEVELS: ReadonlySet<NoticeCategory> = new Set(["waitingEmail", "agentCalls"]);
const PEOPLE_ONLY: ReadonlySet<NoticeCategory> = new Set(["waiting", "mentions", "directMessages"]);

const levelPrefs = (level: NoticeLevel): NoticePrefs =>
  Object.fromEntries(
    NOTICE_CATEGORIES.filter((c) => !OUT_OF_LEVELS.has(c)).map((c) => [
      c,
      level === "all" || (level === "people" ? PEOPLE_ONLY.has(c) : NOTICE_DEFAULTS[c]),
    ]),
  );

/** The level the person's choices add up to: `chosen` while they pick whose by name, null when they mixed their own. */
export const noticeLevelOf = (prefs: NoticePrefs): NoticeLevel | "chosen" | null =>
  prefs.from?.on
    ? "chosen"
    : (NOTICE_LEVELS.find((level) =>
        Object.entries(levelPrefs(level)).every(([c, on]) => noticeCategoryOn(prefs, c as NoticeCategory) === on),
      ) ?? null);

/**
 * What comes from someone, so the people and agents a person picked by name decide it. What waits on the person, a
 * routine that stopped and a computer's news come from nobody, and reach them whoever they picked.
 */
const FROM_SOMEONE: ReadonlySet<NoticeCategory> = new Set([
  "replies",
  "mentions",
  "directMessages",
  "agentMentions",
  "agentMessages",
  "routineReports",
  "threads",
  "tasks",
  "reactions",
]);

/** Whether the person wants what this one sends them. */
export function noticeFromOn({ from }: NoticePrefs, who: NotificationActor): boolean {
  if (!from?.on) return true;
  if (who.type === "agent") return from.allAgents || from.agentIds.includes(who.id);
  return from.allPeople || from.userIds.includes(who.id) || from.inRoles.includes(who.id);
}

const isCategory = (value: unknown): value is NoticeCategory =>
  typeof value === "string" && (NOTICE_CATEGORIES as readonly string[]).includes(value);

/** The category a notification falls in; null for kinds that never notify a device (the inbox shows them). */
export function noticeCategoryOf(
  kind: string,
  waiting: boolean,
  actors: readonly NotificationActor[] = [],
  latest?: Pick<NotificationLatest, "onBehalfOf" | "routine">,
): NoticeCategory | null {
  if (waiting) return "waiting";
  if ((kind === "mention" || kind === "dm") && actors[0]?.type === "agent" && !latest?.onBehalfOf) {
    if (latest?.routine) return "routineReports";
    return kind === "mention" ? "agentMentions" : "agentMessages";
  }
  return NOTICE_CATEGORIES.find((c) => (NOTICE_KINDS[c] as readonly string[]).includes(kind)) ?? null;
}

/** The person's choice for a category, else for the one it was split from, else its default. */
export function noticeCategoryOn(prefs: NoticePrefs, category: NoticeCategory): boolean {
  const from = SPLIT_FROM[category];
  return prefs[category] ?? (from ? noticeCategoryOn(prefs, from) : NOTICE_DEFAULTS[category]);
}

/** Whether this notification reaches the person's devices, given their choices. */
export function noticeOn(
  prefs: NoticePrefs,
  row: {
    kind: string;
    waiting: boolean;
    actors?: readonly NotificationActor[];
    latest?: Pick<NotificationLatest, "onBehalfOf" | "onBehalfOfId" | "routine">;
  },
): boolean {
  const category = noticeCategoryOf(row.kind, row.waiting, row.actors, row.latest);
  if (category === null || !noticeCategoryOn(prefs, category)) return false;
  const actor = row.actors?.[0];
  if (!actor) return true;
  // A person's call waits on an answer, yet it is that person's all the same. An agent's was let through before it rang.
  const calls = row.kind === "call_incoming" && actor.type === "user";
  if (!calls && !FROM_SOMEONE.has(category)) return true;
  // Sent through an agent for a person: either of the two is who it is from.
  const behind = row.latest?.onBehalfOfId;
  return noticeFromOn(prefs, actor) || (!!behind && noticeFromOn(prefs, { type: "user", id: behind }));
}

const idsOf = (raw: unknown) => (Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []);

function storedFrom(raw: unknown): NoticePrefs["from"] {
  if (!raw || typeof raw !== "object") return undefined;
  const from = raw as Record<string, unknown>;
  return {
    on: from.on === true,
    allPeople: from.allPeople === true,
    allAgents: from.allAgents === true,
    roleIds: idsOf(from.roleIds),
    userIds: idsOf(from.userIds),
    agentIds: idsOf(from.agentIds),
    inRoles: idsOf(from.inRoles),
  };
}

/** Only known categories with a boolean, and a list of ids: what a row holds is never trusted as is. */
export function noticePrefsOf(raw: unknown): NoticePrefs {
  if (!raw || typeof raw !== "object") return {};
  const out: NoticePrefs = {};
  for (const [key, value] of Object.entries(raw)) if (isCategory(key) && typeof value === "boolean") out[key] = value;
  const from = storedFrom((raw as Record<string, unknown>).from);
  if (from) out.from = from;
  return out;
}

/**
 * A member's choices, for `noticePrefsOf`, with who holds the roles they picked now: a role's people change without
 * anyone touching these. For a query over `organization_members` under its own name.
 */
export const noticePrefsSql = sql<unknown>`case
  when organization_members.notice_prefs->'from'->'on' = 'true'::jsonb
    and jsonb_typeof(organization_members.notice_prefs->'from'->'roleIds') = 'array'
    and organization_members.notice_prefs->'from'->'roleIds' <> '[]'::jsonb
  then jsonb_set(organization_members.notice_prefs, '{from,inRoles}', (
    select coalesce(jsonb_agg(held.user_id), '[]'::jsonb) from organization_member_roles held
    where held.org_id = organization_members.org_id
      and organization_members.notice_prefs->'from'->'roleIds' @> to_jsonb(held.role_id::text)))
  else organization_members.notice_prefs end`;

export async function readNoticePrefs(db: Database, orgId: string, userId: string): Promise<NoticePrefs> {
  const [row] = await db
    .select({ prefs: noticePrefsSql })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)));
  return noticePrefsOf(row?.prefs);
}

export interface NoticePrefsView {
  categories: { id: NoticeCategory; on: boolean }[];
  /** What the choices add up to: `chosen` while `from` decides, null when they mixed their own. */
  level: NoticeLevel | "chosen" | null;
  /** Whose they picked by name, now or before a level took over; null when they never did. */
  from: NoticeFrom | null;
  /** The person's phones that get pushes (the phone app, any workspace): the settings say where they arrive. */
  phones: number;
}

/** The person's choices in this workspace, every category in order, and how many phones they have. */
export async function noticePrefsView(db: Database, orgId: string, userId: string): Promise<NoticePrefsView> {
  await requirePermission(db, userId, orgId, "read");
  const prefs = await readNoticePrefs(db, orgId, userId);
  const [phones] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(pushDevices)
    .where(and(eq(pushDevices.userId, userId), sql`${pushDevices.platform} <> 'web'`));
  return {
    categories: NOTICE_CATEGORIES.map((id) => ({ id, on: noticeCategoryOn(prefs, id) })),
    level: noticeLevelOf(prefs),
    from: prefs.from ? pickedOf(prefs.from) : null,
    phones: phones?.n ?? 0,
  };
}

const pickedOf = ({ allPeople, allAgents, roleIds, userIds, agentIds }: NoticeFrom): NoticeFrom => ({
  allPeople,
  allAgents,
  roleIds,
  userIds,
  agentIds,
});

const savePrefs = (db: Database, orgId: string, userId: string, prefs: NoticePrefs) =>
  db
    .update(organizationMembers)
    .set({ noticePrefs: sql`${organizationMembers.noticePrefs} || ${JSON.stringify(prefs)}::jsonb` })
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)));

/** Turns one category on or off for the person in this workspace. */
export async function setNoticePref(
  db: Database,
  orgId: string,
  userId: string,
  category: NoticeCategory,
  on: boolean,
): Promise<NoticePrefsView> {
  await requirePermission(db, userId, orgId, "read");
  // It changes alone: the ones split from it, never chosen, stay what they were.
  const splits = noticeSplits(category);
  const prefs = splits.length > 0 ? await readNoticePrefs(db, orgId, userId) : {};
  await savePrefs(db, orgId, userId, {
    ...Object.fromEntries(splits.map((c) => [c, noticeCategoryOn(prefs, c)])),
    [category]: on,
  });
  return noticePrefsView(db, orgId, userId);
}

/**
 * Sets every category to what `level` says. Only people also means no agent rings them unasked; leaving that level
 * lets agents call again, and any other change of level leaves that choice alone.
 */
export async function setNoticeLevel(
  db: Database,
  orgId: string,
  userId: string,
  level: NoticeLevel,
): Promise<NoticePrefsView> {
  await requirePermission(db, userId, orgId, "read");
  const prefs = await readNoticePrefs(db, orgId, userId);
  const was = noticeLevelOf(prefs);
  await savePrefs(db, orgId, userId, {
    ...levelPrefs(level),
    ...(prefs.from ? { from: { ...prefs.from, on: false, inRoles: [] } } : {}),
    ...(level === "people" ? { agentCalls: false } : was === "people" ? { agentCalls: true } : {}),
  });
  return noticePrefsView(db, orgId, userId);
}

const PEOPLES: readonly NoticeCategory[] = ["mentions", "directMessages"];
const AGENTS: readonly NoticeCategory[] = ["replies", "agentMentions", "agentMessages", "routineReports"];

/**
 * Only what these people, roles and agents send notifies (`FROM_SOMEONE`), until a level is chosen again. The kinds
 * stay as they were, but someone picked by name is never picked for nothing: with every kind of theirs off, those
 * come on. Who isn't in this workspace is left out.
 */
export async function setNoticeFrom(
  db: Database,
  orgId: string,
  userId: string,
  input: NoticeFrom,
): Promise<NoticePrefsView> {
  await requirePermission(db, userId, orgId, "read");
  const [prefs, roles, people, their] = await Promise.all([
    readNoticePrefs(db, orgId, userId),
    db
      .select({ id: orgRoles.id })
      .from(orgRoles)
      .where(and(eq(orgRoles.orgId, orgId), inArray(orgRoles.id, input.roleIds))),
    db
      .select({ id: organizationMembers.userId })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.orgId, orgId), inArray(organizationMembers.userId, input.userIds))),
    db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), inArray(agents.id, input.agentIds))),
  ]);
  const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);
  const from: NoticeFrom = {
    allPeople: input.allPeople,
    allAgents: input.allAgents,
    roleIds: ids(roles),
    userIds: ids(people),
    agentIds: ids(their),
  };
  const heard = (picked: boolean, kinds: readonly NoticeCategory[]) =>
    picked && !kinds.some((c) => noticeCategoryOn(prefs, c)) ? Object.fromEntries(kinds.map((c) => [c, true])) : {};
  const somePeople = from.allPeople || from.roleIds.length + from.userIds.length > 0;
  const someAgents = from.allAgents || from.agentIds.length > 0;
  await savePrefs(db, orgId, userId, {
    ...heard(somePeople, PEOPLES),
    ...heard(someAgents, AGENTS),
    // The level that is only people had turned this one off with the rest.
    ...(someAgents && noticeLevelOf(prefs) === "people" ? { agentCalls: true } : {}),
    from: { ...from, on: true, inRoles: [] },
  });
  return noticePrefsView(db, orgId, userId);
}
