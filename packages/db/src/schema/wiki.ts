import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { channels } from "./chat";
import { connectorConnections } from "./connectors";
import { organizations } from "./tenancy";

/**
 * The org wiki (ADR 0023): markdown pages every member reads, linked with
 * `[[Title]]`, `[[slug|text]]` or `[[Page#section]]`. Agents write only when
 * a person asks. Every save is a version; links are parsed on save into
 * `wiki_links` (backlinks and the graph).
 */
export const wikiPages = pgTable(
  "wiki_pages",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** `guia-de-deploy`: unique among live pages of the org. */
    slug: text().notNull(),
    /** Earlier slugs (renames), so old links still resolve. */
    aliases: text().array().notNull().default(sql`'{}'::text[]`),
    title: text().notNull(),
    body: text().notNull().default(""),
    /** `Engenharia/Backend`; empty = the root. */
    folder: text().notNull().default(""),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    /** Bumped on every save (optimistic concurrency). */
    version: integer().notNull().default(1),
    /** Admins lock a page: only admins edit it. */
    locked: boolean().notNull().default(false),
    /** "Fixadas": shown at the top of the wiki for everyone. */
    pinned: boolean().notNull().default(false),
    /** "Sempre no contexto dos agentes": every run of an agent that reads it gets it, within the wiki's budget. */
    agentContext: boolean().notNull().default(false),
    /**
     * Limited to an audience (ADR 0023 addendum): only administrators, the people holding one of `audienceRoleIds` and the
     * people in `audienceUserIds` see it.
     */
    restricted: boolean().notNull().default(false),
    audienceRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    audienceUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    /** Limited to some agents: only `audienceAgentIds` read it. Independent of `restricted`. */
    agentsLimited: boolean().notNull().default(false),
    audienceAgentIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** Only these people edit it, among those who see it and hold `edit_wiki`. Administrators always do. */
    editorsLimited: boolean().notNull().default(false),
    editorRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    editorUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    /** Only these agents edit it, among those who read it and hold `wiki:write`. */
    agentEditorsLimited: boolean().notNull().default(false),
    agentEditorIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** The folder whose audience this page follows; null = its own audience, or open. */
    audienceFolder: text(),
    /**
     * The private channel it was made in, whose people `audienceUserIds` named, until someone chooses who sees it:
     * whoever leaves the channel stops seeing the page too.
     */
    audienceChannelId: uuid().references(() => channels.id, { onDelete: "set null" }),
    /**
     * Where it came from: "Salvar na wiki" (`message`) or an import (`obsidian`, id = the vault's name, `importId` = the
     * run that brought it, the same across its batches and retries).
     */
    source: jsonb().$type<{
      type: string;
      id: string;
      channelId?: string;
      importId?: string;
      attachments?: Record<string, string>;
    }>(),
    /** `person` or `agent`. */
    createdByType: text().notNull(),
    createdById: text().notNull(),
    updatedByType: text().notNull(),
    updatedById: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex("wiki_pages_org_slug").on(t.orgId, t.slug).where(sql`${t.deletedAt} is null`),
    index().on(t.orgId, t.updatedAt),
  ],
);

/**
 * A folder's audience (ADR 0023 addendum): applied to the pages in it and its subfolders, and taken by a page created
 * or moved in. A page holds its own copy, so one condition over `wiki_pages` decides who sees it.
 */
export const wikiFolderAudiences = pgTable(
  "wiki_folder_audiences",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** `Financeiro/Contratos`, as `wiki_pages.folder` writes it. */
    folder: text().notNull(),
    restricted: boolean().notNull().default(false),
    audienceRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    audienceUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    agentsLimited: boolean().notNull().default(false),
    audienceAgentIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    editorsLimited: boolean().notNull().default(false),
    editorRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    editorUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    agentEditorsLimited: boolean().notNull().default(false),
    agentEditorIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    updatedById: text().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.orgId, t.folder)],
);

/**
 * A folder made before it had a page (ADR 0023 addendum). Every other folder is only the path its pages carry: this row
 * keeps an empty one in sight.
 */
export const wikiFolders = pgTable(
  "wiki_folders",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** `Financeiro/Contratos`, as `wiki_pages.folder` writes it. */
    folder: text().notNull(),
    createdById: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.orgId, t.folder)],
);

/** Full history: one row per save, with who wrote it (and for whom, for agents) and a note. */
export const wikiPageVersions = pgTable(
  "wiki_page_versions",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid().notNull(),
    pageId: uuid()
      .notNull()
      .references(() => wikiPages.id, { onDelete: "cascade" }),
    version: integer().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    folder: text().notNull().default(""),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    authorType: text().notNull(),
    authorId: text().notNull(),
    /** The person an agent wrote it for ("by Theo, at Walter's request"). */
    requestedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    note: text().notNull().default(""),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex().on(t.pageId, t.version), index().on(t.orgId)],
);

/**
 * `[[…]]` links, from a page or from anything else that can mention one (a
 * message, an issue). `toPageId` is null while the target
 * doesn't exist. Backlinks and the graph come from here.
 */
export const wikiLinks = pgTable(
  "wiki_links",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid().notNull(),
    /** `page`, `message` or `issue`. */
    fromType: text().notNull(),
    fromId: uuid().notNull(),
    /** Set for page links (removed with the page). */
    fromPageId: uuid().references(() => wikiPages.id, { onDelete: "cascade" }),
    /** Where a message link lives (who may see the backlink). */
    channelId: uuid(),
    toSlug: text().notNull(),
    toPageId: uuid().references(() => wikiPages.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex().on(t.fromType, t.fromId, t.toSlug),
    index().on(t.orgId, t.toSlug),
    index().on(t.toPageId),
    index().on(t.fromPageId),
  ],
);

/**
 * An agent used a page: it went into the run's context (`context`) or the agent opened it with `read_wiki_page`
 * (`opened`). "What the agents read most" counts the opened ones; "agents that use this page" both. Kept for 30 days.
 */
export const wikiPageReads = pgTable(
  "wiki_page_reads",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid().notNull(),
    pageId: uuid()
      .notNull()
      .references(() => wikiPages.id, { onDelete: "cascade" }),
    agentId: uuid()
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    runId: uuid(),
    /** `context` or `opened`. */
    kind: text().notNull().default("context"),
    /** Where the agent was answering. */
    channelId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId, t.createdAt), index().on(t.pageId, t.createdAt)],
);

/** The wiki, or one folder of it, in a bidirectional Markdown sync with a connected Git repository (ADR 0319). */
export const wikiGitSyncs = pgTable(
  "wiki_git_syncs",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    connectionId: uuid()
      .notNull()
      .references(() => connectorConnections.id, { onDelete: "cascade" }),
    host: text().notNull(),
    repoPath: text().notNull(),
    branch: text().notNull(),
    directory: text().notNull().default("wiki"),
    /**
     * The wiki folder it carries, with its subfolders ("" is the whole wiki). A folder below with a repository of its
     * own is carried by that one alone.
     */
    folder: text().notNull().default(""),
    /** Whoever connected it agreed that the folder's pages go out although only part of the workspace sees them here. */
    sharesLimited: boolean().notNull().default(false),
    enabled: boolean().notNull().default(true),
    intervalMinutes: integer().notNull().default(5),
    lastSyncedAt: timestamp({ withTimezone: true }),
    lastCommit: text(),
    lastError: text(),
    syncingUntil: timestamp({ withTimezone: true }),
    createdById: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("wiki_git_syncs_folder").on(t.orgId, t.folder), index().on(t.enabled, t.updatedAt)],
);

/** Per-file common ancestor and reviewable conflict state for a wiki Git sync. */
export const wikiGitSyncFiles = pgTable(
  "wiki_git_sync_files",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    syncId: uuid()
      .notNull()
      .references(() => wikiGitSyncs.id, { onDelete: "cascade" }),
    pageId: uuid().references(() => wikiPages.id, { onDelete: "set null" }),
    filePath: text().notNull(),
    blobSha: text(),
    commonBody: text().notNull().default(""),
    conflictBase: text(),
    conflictRemote: text(),
    conflictKind: text(),
    conflictAt: timestamp({ withTimezone: true }),
    /** Who changed the file in Git last, as its commit says, for whoever chooses between the two versions. */
    conflictBy: jsonb().$type<WikiGitAuthor>(),
    /**
     * The page's version when the file last said the same. Any other version is a change to send, and 0 never is one.
     * Null: matched before the file's header was read apart, so the page still has that header in its text.
     */
    pageVersion: integer(),
    /** Its page went to another folder since this sync last carried it: the file leaves if that place won't send it. */
    movedAt: timestamp({ withTimezone: true }),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("wiki_git_sync_files_path").on(t.syncId, t.filePath), index().on(t.orgId, t.pageId)],
);

/** Whoever a commit names. `userId` is the member with the same email. */
export interface WikiGitAuthor {
  name: string;
  at: string;
  userId?: string;
}

/**
 * One file a run changed. `in` came from Git, `out` was sent, `moved` left this repository with its page, `differs`
 * waits for a person.
 */
export interface WikiGitRunFile {
  way: "in" | "out" | "moved" | "differs";
  path: string;
  /** The page it is. Its name is shown only to whoever may read the page now. */
  pageId: string;
  by?: { type: "person" | "agent"; id: string } | { type: "git"; name: string };
}

/** What each Git sync of the wiki did: a run that changed something, or failed (ADR 0319). */
export const wikiGitRuns = pgTable(
  "wiki_git_runs",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    syncId: uuid()
      .notNull()
      .references(() => wikiGitSyncs.id, { onDelete: "cascade" }),
    /** Who asked for it. Null: it ran by the clock. */
    userId: text().references(() => users.id, { onDelete: "set null" }),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    pulled: integer().notNull().default(0),
    pushed: integer().notNull().default(0),
    /** Files that left this repository: their pages went to a folder another one has, or that nobody sends. */
    moved: integer().notNull().default(0),
    /** The differences this run found, not the ones already waiting. */
    conflicts: integer().notNull().default(0),
    /** The first files of the run, for its details. */
    files: jsonb().$type<WikiGitRunFile[]>().notNull().default([]),
    commit: text(),
    /** The error's code. The same failure again counts here instead of on a row of its own. */
    error: text(),
    times: integer().notNull().default(1),
    lastAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("wiki_git_runs_sync_at").on(t.syncId, t.lastAt), index().on(t.orgId)],
);
