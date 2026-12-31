import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { organizations, orgRoles } from "./tenancy";

/**
 * Skills in Markdown (Agent Skills `SKILL.md` format), per organization:
 * a name and description the agent sees, and a body it loads on demand
 * (`load_skill`). No code runs: scripts are kept as "ignored" until the
 * sandbox exists (ADR 0020).
 */
/** A changed file that runs, as its link has it now (`before` null: new); texts null past what the page shows. */
export interface SkillPendingFile {
  path: string;
  before: string | null;
  after: string | null;
  large?: boolean;
}

/**
 * An update from its link waiting for a person (`skills.pendingUpdate`): what its link held (`hash`), its files that
 * run (`scripts`, with their text in `files`) and its text (`body`, `description`), to show what it would change.
 */
export interface SkillPendingUpdate {
  hash: string;
  scripts: string[];
  at: string;
  dismissed?: boolean;
  /** When a person kept the skill as it is (`dismissed`). */
  dismissedAt?: string;
  edited?: boolean;
  body?: string;
  description?: string;
  files?: SkillPendingFile[];
}

/** A change that brings where the skill comes from too: an upload, or a link read again (`skill_changes.source`). */
export interface SkillChangeSource {
  source: "upload" | "url" | "manual";
  sourceUrl?: string | null;
  sourceVia?: string | null;
  sourceByFolder?: boolean;
  sourceHash?: string | null;
}

/** What a level lets someone do with a team skill (ADR 0348), from the most to the least. */
export type SkillLevel = "edit" | "suggest" | "use";
/** Every member's level; `none`: the skill is only of who is named, and for anyone else it isn't there. */
export type SkillEveryone = SkillLevel | "none";

/**
 * One thing the evaluation of a change found (ADR 0348 §3): `value` is the address, the file or the command. `meaning`
 * and `test` are failures, which go back to who made it; the others are for a person to look at.
 */
export interface SkillFinding {
  kind: "address" | "script" | "unread" | "outside" | "permissions" | "meaning" | "test";
  value?: string;
}

/** One request a change was tried on: what an agent that has the skill did with the old text and with the new. */
export interface SkillTest {
  agentId: string;
  ask: string;
  ok: boolean;
  /** What stopped working, or what is different; in the check's `locale`. */
  why?: string;
}

/**
 * How a change to a skill was evaluated: by the code's own checks or by the workspace's AI, what it found (`ok`:
 * nothing), and the AI's one line in `locale`. `unchecked`: no AI could answer, or run its `tests`. `tests` absent: no
 * agent has the skill on, or it is the only one's own.
 */
export interface SkillCheck {
  by: "code" | "ai";
  ok: boolean;
  unchecked?: boolean;
  findings: SkillFinding[];
  why?: string;
  tests?: SkillTest[];
  locale?: string;
  at: string;
}

/** What an agent asked to read a change said about it (ADR 0348 §4), in `locale`. */
export interface SkillOpinion {
  agentId: string;
  /** Who asked; null: it is the agent that approves this skill's changes. */
  askedByUserId: string | null;
  state: "reading" | "done" | "failed";
  /** It would let the change in. */
  ok?: boolean;
  why?: string;
  locale?: string;
  at: string;
}

export const skills = pgTable(
  "skills",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The skill's `name` (kebab-case, ≤ 64), unique among the team's skills and among each person's. */
    slug: text().notNull(),
    name: text().notNull(),
    description: text().notNull(),
    body: text().notNull(),
    /** Other frontmatter fields, as given. */
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** `upload`, `url` or `manual`. */
    source: text().notNull(),
    sourceUrl: text(),
    /**
     * How a private repository was read (`github_app` or the `github` connection), which updating reads through
     * again. Null: read with no credentials.
     */
    sourceVia: text(),
    /**
     * Its link is read folder by folder (the folder's file list, then its files), not from the repository's archive,
     * which was past the archive's cap: updating skips that download.
     */
    sourceByFolder: boolean().notNull().default(false),
    version: integer().notNull().default(1),
    /** Enabled for agents created later. */
    defaultForNewAgents: boolean().notNull().default(false),
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    /**
     * A team skill's person responsible (ADR 0348): changes it at once, decides what waits and who edits it. Null: who
     * manages agents looks after it (and always, for a personal skill, which is `ownerUserId`'s).
     */
    responsibleUserId: text().references(() => users.id, { onDelete: "set null" }),
    /**
     * The agent that lets in what others suggest once it passes the evaluation; null: the person responsible does.
     * What it doesn't let in, and what the code flags, still waits for the person.
     */
    approverAgentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    /**
     * The role whose people decide what waits, beside the person responsible: the first of them to answer does, never on
     * their own change. Null with an agent, or when the person responsible decides alone.
     */
    approverRoleId: uuid().references(() => orgRoles.id, { onDelete: "set null" }),
    /** What every member may do with it (`SkillLevel`); the highest level a person gets from any of these is theirs. */
    everyoneLevel: text().$type<SkillEveryone>().notNull().default("suggest"),
    editorUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    editorRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    suggesterUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    suggesterRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** Who only sees and uses it while `everyoneLevel` is `none`. */
    viewerUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    viewerRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** What the agents that have it on may do; null: the workspace's "Agentes melhoram as skills sozinhos". */
    agentsLevel: text().$type<SkillLevel>(),
    /**
     * A personal skill's person (the Vault's split, ADR 0144): only they see it, and agents use it only on runs that
     * person is behind. Null: the team's. It leaves with them.
     */
    ownerUserId: text().references(() => users.id, { onDelete: "cascade" }),
    /** The current audience sees the skill and its files from this version on, and only later uses and edits. */
    scopeVersion: integer().notNull().default(1),
    scopeChangedAt: timestamp({ withTimezone: true }),
    /** `person` (installed or written by people) or `agent` (promoted from an agent's how-tos, ADR 0120). */
    origin: text().notNull().default("person"),
    /** An agent-made skill's agent: the only one that may change it with `update_skill`. */
    ownerAgentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    /** Not read since ADR 0348: `agentsLevel` took the place of both. Kept for the version before it, while a deploy ends. */
    locked: boolean().notNull().default(false),
    agentsImprove: boolean(),
    /** `load_skill` calls, for an agent-made skill's decay. */
    useCount: integer().notNull().default(0),
    lastUsedAt: timestamp({ withTimezone: true }),
    /** "Atualizar sozinha": read from its link every day, with the rights of `autoUpdateUserId` (who turned it on). */
    autoUpdate: boolean().notNull().default(false),
    autoUpdateUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** What its link held when last read (`skillSourceHash`): the same again is no new version. */
    sourceHash: text(),
    /** When its link was last read to update it. */
    checkedAt: timestamp({ withTimezone: true }),
    /**
     * An update from its link that adds or changes what runs (scripts, other executables), waiting for a person who
     * manages skills: what it held (`hash`) and those files. `dismissed`: said no to; the same content isn't raised again.
     * `edited`: it waits (also) because it would replace what agents changed (`editedSinceSource`).
     */
    pendingUpdate: jsonb().$type<SkillPendingUpdate>(),
    /**
     * Changed by an agent (or an accepted proposal) since its link last wrote it: the next update from its link waits
     * for a person (`pendingUpdate.edited`), since it would replace that change. A save of the whole skill clears it.
     */
    editedSinceSource: boolean().notNull().default(false),
    /**
     * The text its link last wrote, kept when an agent (or an accepted proposal) first changes it after that: what the
     * agents changed is measured from it, and so is what its link changed next. Null once its link writes it again.
     */
    linkBase: jsonb().$type<{ body: string; description: string; at: string }>(),
    /** The last refusal of an update from its link (its code), so a failure is reported once, not every day. */
    updateError: text(),
    /**
     * The last update from its link, or an agent's last change to it (`agentId`), to undo it: the version before (its
     * text) and the version it made.
     */
    lastUpdate: jsonb().$type<{
      from: { version: number; body: string; description: string; metadata: Record<string, unknown> };
      version: number;
      at: string;
      agentId?: string;
      /**
       * It was a waiting update a person applied: undoing it brings the choice back (this update waiting, its link's
       * hash, `editedSinceSource` and `linkBase` as they were).
       */
      waited?: {
        pending: SkillPendingUpdate;
        sourceHash: string | null;
        linkBase: { body: string; description: string; at: string } | null;
        /** `editedSinceSource` then (absent on older rows: the update's `edited`). */
        edited?: boolean;
      };
      /** An agent's change: `editedSinceSource` and `linkBase` before it, as undoing it leaves them. */
      prior?: { edited: boolean; linkBase: { body: string; description: string; at: string } | null };
      /** A person's change: who made it, or asked for it in words (`rewriteSkill`). */
      byUserId?: string;
      /** The change that waited or was evaluated (`skill_changes`): undoing it brings the choice back. */
      changeId?: string;
      /** A typed change turned a skill from its link into `manual`: undoing it gives back this `source`. */
      source?: string;
      /** The change brought another link or file: where the skill came from before it. */
      link?: SkillChangeSource;
    }>(),
    /**
     * Its name for people ("Weekly sales report"), written by the workspace's summary model when it is installed or
     * made (`describeSkill`), in the language of who installed it. Null until written: the apps show `name`.
     */
    title: text(),
    /** When to use it, in one short line for people, written with `title`. */
    summary: text(),
    /** The name of one of the app's icons that fits it, picked with `title`. */
    icon: text(),
    /** The text `title` and `summary` were written from (`describedHashOf`): a new version with other text rewrites them. */
    describedHash: text(),
    /** A person named it: a new version keeps their `title`. */
    titleByPerson: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("skills_team_slug").on(t.orgId, t.slug).where(sql`${t.ownerUserId} is null`),
    uniqueIndex("skills_personal_slug").on(t.orgId, t.ownerUserId, t.slug).where(sql`${t.ownerUserId} is not null`),
    index().on(t.orgId),
  ],
);

/** A skill's supporting files (references, templates, examples, images), per version. */
export const skillFiles = pgTable(
  "skill_files",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid().notNull(),
    skillId: uuid()
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    version: integer().notNull(),
    path: text().notNull(),
    size: integer().notNull(),
    mime: text().notNull(),
    /**
     * `stored` (the model may read it: text, images, other files), `script` (kept for the sandbox, never shown) or
     * `ignored` (listed only: a binary past what a skill keeps; size 0 when installed before binaries were kept).
     */
    status: text().notNull(),
    storageConfigId: uuid(),
    blobKey: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.skillId, t.version, t.path), index().on(t.orgId)],
);

/**
 * The text a new version replaced, to go back to it (ADR 0348 §6): written by the trigger `skills_keep_version` on any
 * change of `skills.version`, the last 50 of each skill. Its files stay in `skill_files` under its version.
 */
export const skillVersions = pgTable(
  "skill_versions",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid().notNull(),
    skillId: uuid()
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    version: integer().notNull(),
    description: text().notNull(),
    body: text().notNull(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** When the next version took its place. */
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.skillId, t.version), index().on(t.orgId)],
);

/**
 * A change to a team skill by someone who isn't responsible for it (ADR 0348 §4): `checking` while it is evaluated,
 * then `returned` to its author when it fails, `applied`, or `waiting` for the person responsible, who applies it or
 * refuses it. `withdrawn` by its author, `replaced` by a newer one of theirs, `undone` after it was live. Its files are rows of `skill_files` under version
 * `-number`.
 */
export const skillChanges = pgTable(
  "skill_changes",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    skillId: uuid()
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    /** 1, 2, 3… within its skill. */
    number: integer().notNull(),
    byUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** An agent's own change, or the agent a person asked for it. */
    byAgentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    runId: uuid(),
    /** `edit`, `rewrite` (asked in words), `upload` (a .zip or a link again), `restore` (`fromVersion`) or `agent`. */
    kind: text().notNull(),
    /** What was asked for or why, in words. */
    words: text(),
    baseVersion: integer().notNull(),
    fromVersion: integer(),
    description: text().notNull(),
    body: text().notNull(),
    metadata: jsonb().$type<Record<string, unknown>>(),
    source: jsonb().$type<SkillChangeSource>(),
    /**
     * Its files: `none` changed, those changed or added (`patch`), or all of the skill's (`whole`). `gone`: it had
     * some, no longer kept, so it can't go in again.
     */
    files: text().$type<"none" | "patch" | "whole" | "gone">().notNull().default("none"),
    status: text()
      .$type<"checking" | "returned" | "waiting" | "applied" | "refused" | "withdrawn" | "replaced" | "undone">()
      .notNull()
      .default("checking"),
    /**
     * Why it waits: its author only suggests (`suggested`, from the start), the evaluation `found` something to look at,
     * no AI could answer (`unchecked`), the agent that approves left it to the person (`agent`), or the skill changed in
     * the same lines meanwhile (`outdated`).
     */
    hold: text().$type<"suggested" | "found" | "unchecked" | "agent" | "outdated">(),
    check: jsonb().$type<SkillCheck>(),
    /** What the agents asked about it said, one for each. */
    opinions: jsonb().$type<SkillOpinion[]>().notNull().default([]),
    appliedVersion: integer(),
    decidedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** The agent that let it in, where one approves (`skills.approverAgentId`). */
    decidedByAgentId: uuid().references(() => agents.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }),
    /** What who refused it wrote. */
    note: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.skillId, t.number),
    index().on(t.orgId, t.status),
    index().on(t.skillId, t.createdAt),
    index().on(t.orgId, t.byUserId),
  ],
);

/** Which skills an agent has. */
export const agentSkills = pgTable(
  "agent_skills",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid().notNull(),
    agentId: uuid().notNull(),
    skillId: uuid()
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    enabled: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.agentId, t.skillId), index().on(t.orgId)],
);

/**
 * One load of a skill by an agent (`load_skill`): which agent, in which run and conversation, and when. The library's
 * "in the last 7 days" and a skill's "Recent uses" read it.
 */
export const skillUses = pgTable(
  "skill_uses",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid().notNull(),
    skillId: uuid()
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    agentId: uuid().notNull(),
    runId: uuid(),
    channelId: uuid(),
    threadId: uuid(),
    /** The message that started the run, to open the conversation where it was used. */
    messageId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId, t.skillId, t.createdAt), index().on(t.orgId, t.agentId, t.createdAt)],
);
