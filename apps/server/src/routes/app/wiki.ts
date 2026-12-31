import { connectorOAuthApps } from "@agenteschat/config";
import {
  appendSourceToWiki,
  configureWikiGitSync,
  createPageFromSource,
  createWikiFolder,
  createWikiPage,
  deleteWikiPage,
  deleteWikiPages,
  diffWikiVersions,
  followWikiFolder,
  getWikiFolderAudience,
  getWikiFolderWriter,
  getWikiGitConflict,
  getWikiPage,
  getWikiVersion,
  importWikiPages,
  listWikiFolders,
  listWikiGitBranches,
  listWikiGitFolders,
  listWikiGitRuns,
  listWikiGitSyncs,
  listWikiPages,
  listWikiVersions,
  moveWikiFolder,
  moveWikiPage,
  moveWikiPages,
  parseWikiLinks,
  previewWikiGitSync,
  purgeWikiPages,
  readGithubNotes,
  removeWikiGitSync,
  renameWikiPage,
  requirePermission,
  resolveWikiGitConflict,
  resolveWikiTargets,
  restoreWikiPage,
  restoreWikiPages,
  setWikiFolderAudience,
  setWikiGitSyncEnabled,
  setWikiPageAgentContext,
  setWikiPageAudience,
  setWikiPageLock,
  setWikiPagePinned,
  setWikiPageReplaced,
  setWikiPagesAgents,
  setWikiPagesAudience,
  suggestWikiPages,
  syncWikiGitRepository,
  topWikiReads,
  updateWikiPage,
  WIKI_CONTEXT_MAX,
  WIKI_IMPORT_MAX_NOTES,
  WIKI_IMPORT_SOURCES,
  WIKI_TRASH_DAYS,
  type WikiActor,
  type WikiDeps,
  type WikiGitSyncDeps,
  wikiGraph,
  wikiTree,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse } from "../../http/errors";
import { githubAppOf } from "../github-app";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  routineConnectorDeps,
  security,
} from "./context";
import { AudienceChoice } from "./schemas";

const tags = ["Wiki"];
const Author = z
  .object({
    type: z.enum(["person", "agent"]),
    id: z.string(),
    onBehalfOf: z.string().nullable().openapi({ description: "Agents: the person who asked for the edit." }),
  })
  .openapi("WikiAuthor");
const Audience = z
  .object({
    roleIds: z.array(z.uuid()).max(100),
    userIds: z.array(z.string().min(1).max(200)).max(500),
  })
  .openapi("WikiAudience");
const AgentIds = z.array(z.uuid()).max(500);
const FolderAudience = z
  .object({
    folder: z.string(),
    audience: Audience.nullable().openapi({ description: "null = every member." }),
    agentIds: AgentIds.nullable().openapi({ description: "null = every agent." }),
    editors: Audience.nullable().openapi({ description: "Who edits among those who see it; null = all of them." }),
    agentEditorIds: AgentIds.nullable().openapi({ description: "null = every agent that reads it." }),
  })
  .openapi("WikiFolderAudience");
const Summary = z
  .object({
    id: z.uuid(),
    slug: z.string().openapi({ description: '"guia-de-deploy": unique in the org, no folder; changes on rename.' }),
    title: z.string(),
    folder: z.string().openapi({ description: '"Processos/Vendas" ("" = the root).' }),
    tags: z.array(z.string()),
    version: z.number(),
    locked: z.boolean().openapi({ description: "Only admins edit it." }),
    pinned: z.boolean().openapi({ description: "At the top of the wiki for everyone." }),
    agentContext: z.boolean().openapi({
      description: "In every run of an agent that reads it, within the wiki's budget (at most 3 per workspace).",
    }),
    audience: Audience.nullable().openapi({
      description: "Limited to these roles and people (plus owners); null = every member.",
    }),
    agentIds: AgentIds.nullable().openapi({ description: "Limited to these agents; null = every agent." }),
    editors: Audience.nullable().openapi({
      description: "The people who edit it, among those who see it and hold `edit_wiki`; null = all of them.",
    }),
    agentEditorIds: AgentIds.nullable().openapi({ description: "Limited to these agents; null = every agent." }),
    audienceFolder: z.string().nullable().openapi({ description: "The folder whose audience it follows." }),
    excerpt: z.string().openapi({ description: "The start of the text, plain." }),
    sourceType: z.string().nullable().openapi({ description: '"obsidian" for an imported page.' }),
    sourceName: z.string().nullable().openapi({ description: "An imported page: the vault's name." }),
    importId: z
      .string()
      .nullable()
      .openapi({ description: "The import that brought it (null for pages imported before imports had ids)." }),
    updatedAt: z.string(),
    updatedBy: Author,
    deletedAt: z.string().nullable().openapi({ description: "In the trash since then; null for a live page." }),
  })
  .openapi("WikiPageSummary");
const Backlink = z
  .union([
    z.object({ kind: z.literal("page"), slug: z.string(), title: z.string(), excerpt: z.string() }),
    z.object({
      kind: z.literal("message"),
      channelId: z.uuid(),
      messageId: z.uuid(),
      channelName: z.string(),
      dm: z
        .object({ type: z.enum(["agent", "person"]), id: z.string() })
        .nullable()
        .openapi({ description: "In a direct conversation: who it is with (a DM's name is an internal key)." }),
      excerpt: z.string(),
      at: z.string(),
    }),
    z.object({ kind: z.literal("issue"), number: z.number(), title: z.string() }),
  ])
  .openapi("WikiBacklink");
const AgentReads = z.object({
  total: z.number(),
  agents: z.array(z.object({ agentId: z.string(), count: z.number() })),
});
const Page = Summary.extend({
  body: z.string(),
  createdAt: z.string(),
  createdBy: Author,
  authors: z.array(Author).openapi({ description: "Everyone who wrote it, most recent first." }),
  backlinks: z.array(Backlink),
  folderAudience: FolderAudience.nullable().openapi({
    description: "The closest limited folder: this page can only be narrower.",
  }),
  canEdit: z.boolean().openapi({
    description: "The editors' list lets this reader edit it; a locked page or a missing `edit_wiki` still stop them.",
  }),
  links: z.array(z.object({ target: z.string(), slug: z.string(), title: z.string().nullable(), exists: z.boolean() })),
  source: z
    .object({
      type: z.string(),
      id: z.string(),
      channelId: z.string().optional(),
      attachments: z
        .record(z.string(), z.string())
        .optional()
        .openapi({ description: "Imported attachments: file name → Drive artifact id (for `![[file]]`)." }),
    })
    .nullable(),
  reads: AgentReads.extend({
    last: z
      .object({
        agentId: z.string(),
        channelId: z.string().nullable(),
        channelName: z.string().nullable().openapi({ description: "Only for public channels." }),
        at: z.string(),
      })
      .nullable(),
  }).openapi({ description: "Agents that used the page in the last 7 days (in their context or opened)." }),
}).openapi("WikiPage");
const Version = z
  .object({
    version: z.number(),
    at: z.string(),
    author: Author,
    note: z.string().nullable(),
    noteCode: z.string().optional(),
    noteParams: z.record(z.string(), z.string()).optional(),
    title: z.string(),
  })
  .openapi("WikiVersion");
const Source = z.object({ kind: z.literal("message"), channelId: z.uuid(), messageId: z.uuid() }).openapi("WikiSource");
const OwnText = z.string().max(200_000).openapi({ description: "Your own text instead of the source's." });
const Title = z.string().trim().min(1).max(200);
const Folder = z.string().max(200);
const Tags = z.array(z.string().max(40)).max(20);
const PageParams = OrgParams.extend({ slug: z.string().min(1).max(200) });
const folderTaken = errorResponse("`wiki.folder_exists`: a folder is already there");
const conflict = errorResponse(
  "`version_conflict`: someone saved first; `slug_taken`: the name is in use; `wiki.wider_audience`: people outside the message's private channel read the page",
);

/**
 * The org wiki (ADR 0023): pages every member reads and edits (admins can lock
 * one), linked with `[[Title]]`, with history, backlinks and a graph.
 * `{slug}` also accepts the page id.
 */
export function wikiRoutes(deps: AppDeps) {
  const { db, adapters } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const wiki = (): WikiDeps => ({
    db,
    pubsub: adapters.pubsub,
    search: { db, search: adapters.search, gateway: { embed: deps.extras?.embed ?? (async () => null) } },
  });
  const wikiGitSync = (): WikiGitSyncDeps => ({
    db,
    connectors: routineConnectorDeps(deps),
    wiki: wiki(),
    remote: deps.extras?.wikiGitRemote,
    withRepository: deps.extras?.wikiGitRepository,
    ...(deps.extras?.githubApp
      ? {
          github: {
            app: () => deps.extras?.githubApp?.current() ?? null,
            http: { apiUrl: "https://api.github.com", fetch: deps.extras?.http ?? fetch },
          },
        }
      : {}),
  });
  const person = (userId: string): WikiActor => ({ type: "person", userId });

  const GitConflict = z.object({
    id: z.uuid(),
    path: z.string(),
    pageId: z.uuid(),
    title: z.string(),
    kind: z.string(),
    at: z.string(),
    wikiBy: z
      .object({ type: z.string(), id: z.string(), at: z.string() })
      .openapi({ description: "Who changed the page last, and when" }),
    gitBy: z
      .object({ name: z.string(), at: z.string(), userId: z.string().optional() })
      .nullable()
      .openapi({ description: "Who changed the file last, as its commit says. Null when the recent history doesn't" }),
  });
  const GitSync = z.object({
    id: z.uuid(),
    folder: z.string().openapi({ description: "The wiki folder it carries. Empty: the whole wiki" }),
    limited: z.boolean().openapi({ description: "Only part of the workspace sees that folder" }),
    sharesLimited: z.boolean().openapi({ description: "Someone agreed to send a limited folder's pages" }),
    connectionId: z.uuid(),
    host: z.enum(["github", "gitlab", "bitbucket", "git"]),
    repoPath: z.string(),
    url: z.string().nullable(),
    branch: z.string(),
    directory: z.string(),
    enabled: z.boolean(),
    intervalMinutes: z.number(),
    lastSyncedAt: z.string().nullable(),
    nextSyncAt: z.string().nullable(),
    lastCommit: z.string().nullable(),
    lastError: z.string().nullable(),
    failingSince: z.string().nullable(),
    running: z.boolean(),
    pendingCount: z.number(),
    pending: z.array(z.object({ id: z.uuid(), title: z.string(), folder: z.string() })),
    conflicts: z.array(GitConflict),
  });
  const OneSync = z.object({ sync: GitSync.nullable() });
  const syncId = z.uuid().optional().openapi({ description: "Which connection. Left out, the whole wiki's" });
  const wikiFolder = z
    .string()
    .max(200)
    .default("")
    .openapi({ description: "The wiki folder that goes there, with its subfolders. Empty: the whole wiki" });

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/git-sync",
      tags,
      security,
      summary: "The wiki's connected folders, each with its repository, how its Git sync goes and its conflicts",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            sync: GitSync.nullable().openapi({ description: "The whole wiki's" }),
            syncs: z
              .array(GitSync)
              .openapi({ description: "Every folder's that this person sees, the whole wiki's first" }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const syncs = await listWikiGitSyncs(wikiGitSync(), c.get("user").id, orgId);
      return c.json({ sync: syncs.find(({ folder }) => !folder) ?? null, syncs }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/wiki/git-sync",
      tags,
      security,
      summary:
        "Connect the wiki, or one of its folders, to a Git repository, or move it to another branch or folder of it",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            connectionId: z.uuid(),
            repoPath: z.string().min(1).max(2000),
            branch: z.string().min(1).max(200),
            createBranch: z
              .boolean()
              .optional()
              .openapi({ description: "Make the branch, from the default one, when the repository doesn't have it" }),
            directory: z.string().max(500).default("wiki"),
            folder: wikiFolder,
            shareLimited: z.boolean().optional().openapi({
              description:
                "Send the folder's pages although only part of the workspace sees it: whoever reads the repository reads them",
            }),
            intervalMinutes: z
              .union([z.literal(1), z.literal(5), z.literal(15), z.literal(30), z.literal(60)])
              .default(5),
            enabled: z.boolean().optional(),
          }),
        ),
      },
      responses: { 200: json(OneSync), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(
        { sync: await configureWikiGitSync(wikiGitSync(), c.get("user").id, orgId, c.req.valid("json")) },
        200,
      );
    },
  );

  const GitRepository = z.object({ connectionId: z.uuid(), repoPath: z.string().min(1).max(2000) });

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/git-sync/branches",
      tags,
      security,
      summary: "List the branches of a repository the wiki can be connected to",
      request: { params: OrgParams, query: GitRepository },
      responses: {
        200: json(z.object({ defaultBranch: z.string().nullable(), branches: z.array(z.string()) })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await listWikiGitBranches(wikiGitSync(), c.get("user").id, orgId, c.req.valid("query")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/git-sync/folders",
      tags,
      security,
      summary: "List a branch's folders, each with how many Markdown files a sync would read there",
      request: { params: OrgParams, query: GitRepository.extend({ branch: z.string().min(1).max(200) }) },
      responses: {
        200: json(z.object({ folders: z.array(z.object({ path: z.string(), notes: z.number() })) })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await listWikiGitFolders(wikiGitSync(), c.get("user").id, orgId, c.req.valid("query")), 200);
    },
  );

  const Previewed = z.object({
    count: z.number(),
    some: z.array(z.object({ path: z.string(), title: z.string() })).openapi({ description: "The first of them" }),
  });
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/git-sync/preview",
      tags,
      security,
      summary: "What connecting to a repository, or moving to another branch or folder of it, would do, doing nothing",
      request: {
        params: OrgParams,
        body: body(
          GitRepository.extend({
            branch: z.string().min(1).max(200),
            createBranch: z.boolean().optional(),
            directory: z.string().max(500).default("wiki"),
            folder: wikiFolder,
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            sent: Previewed.openapi({ description: "Pages that go to the repository" }),
            received: Previewed.openapi({ description: "Files that become pages, or change one" }),
            differ: Previewed.openapi({ description: "Different on both sides: someone chooses" }),
            kept: Previewed.openapi({ description: "Locked or limited pages, which stay in the wiki" }),
            leaves: z
              .object({ repoPath: z.string(), count: z.number() })
              .nullable()
              .openapi({ description: "The repository some of them are in now, which they leave once they arrive" }),
            limited: z.boolean().openapi({
              description: "Only part of the workspace sees this folder: it goes only with `shareLimited`",
            }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await previewWikiGitSync(wikiGitSync(), c.get("user").id, orgId, c.req.valid("json")), 200);
    },
  );

  const GitRun = z.object({
    id: z.uuid(),
    at: z.string(),
    lastAt: z.string(),
    times: z.number().openapi({ description: "How many times in a row it failed this way" }),
    userId: z.string().nullable().openapi({ description: "Who asked for it. Null: it ran by the clock" }),
    pulled: z.number(),
    pushed: z.number(),
    moved: z.number().openapi({ description: "Files that left for their folder's own repository" }),
    conflicts: z.number(),
    commit: z.string().nullable(),
    error: z.string().nullable(),
    files: z.array(
      z.object({
        way: z.enum(["in", "out", "moved", "differs"]),
        path: z.string(),
        slug: z.string(),
        title: z.string(),
        by: z
          .union([
            z.object({ type: z.enum(["person", "agent"]), id: z.string() }),
            z.object({ type: z.literal("git"), name: z.string() }),
          ])
          .nullable(),
      }),
    ),
  });
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/git-sync/activity",
      tags,
      security,
      summary: "What the wiki's Git sync did, newest first: the runs that changed something or failed",
      request: {
        params: OrgParams,
        query: z.object({ syncId, failed: z.enum(["true", "false"]).optional(), cursor: z.uuid().optional() }),
      },
      responses: {
        200: json(z.object({ runs: z.array(GitRun), nextCursor: z.string().nullable() })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { syncId, failed, cursor } = c.req.valid("query");
      const options = { id: syncId, failed: failed === "true", cursor };
      return c.json(await listWikiGitRuns(wikiGitSync(), c.get("user").id, orgId, options), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/git-sync/run",
      tags,
      security,
      summary: "Synchronize Markdown pages with the connected Git repository now",
      request: { params: OrgParams, body: body(z.object({ syncId })) },
      responses: {
        200: json(
          z.object({
            pulled: z.number(),
            pushed: z.number(),
            moved: z.number(),
            conflicts: z.number(),
            lastCommit: z.string().nullable(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { syncId } = c.req.valid("json");
      return c.json(await syncWikiGitRepository(wikiGitSync(), c.get("user").id, orgId, syncId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/wiki/git-sync",
      tags,
      security,
      summary: "Disconnect a wiki folder, or the whole wiki, from its Git repository, keeping pages and files",
      request: { params: OrgParams, query: z.object({ syncId }) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      await removeWikiGitSync(wikiGitSync(), c.get("user").id, orgId, c.req.valid("query").syncId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/wiki/git-sync",
      tags,
      security,
      summary: "Pause or resume wiki Git sync",
      request: { params: OrgParams, body: body(z.object({ enabled: z.boolean(), syncId })) },
      responses: { 200: json(OneSync), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { enabled, syncId } = c.req.valid("json");
      const sync = await setWikiGitSyncEnabled(wikiGitSync(), c.get("user").id, orgId, enabled, syncId);
      return c.json({ sync }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/git-sync/conflicts/{conflictId}",
      tags,
      security,
      summary: "Compare both versions and their common ancestor for a wiki Git conflict",
      request: { params: OrgParams.extend({ conflictId: z.uuid() }) },
      responses: {
        200: json(
          GitConflict.extend({
            revision: z.string(),
            wikiBody: z.string(),
            gitBody: z.string(),
            baseBody: z.string().nullable(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, conflictId } = c.req.valid("param");
      return c.json(await getWikiGitConflict(wikiGitSync(), c.get("user").id, orgId, conflictId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/git-sync/conflicts/{conflictId}",
      tags,
      security,
      summary: "Resolve a reviewed wiki Git conflict with either version or a manual merge",
      request: {
        params: OrgParams.extend({ conflictId: z.uuid() }),
        body: body(
          z.object({
            choice: z.enum(["wiki", "git", "merge"]),
            revision: z.string().length(64),
            body: z.string().max(200_000).optional(),
          }),
        ),
      },
      responses: { 200: json(OneSync), ...errors },
    }),
    async (c) => {
      const { orgId, conflictId } = c.req.valid("param");
      return c.json(
        {
          sync: await resolveWikiGitConflict(wikiGitSync(), c.get("user").id, orgId, conflictId, c.req.valid("json")),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/pages",
      tags,
      security,
      summary: "Pages without bodies (all, or by folder, tag or title words), most recent first",
      request: {
        params: OrgParams,
        query: z.object({
          folder: z.string().max(200).optional(),
          tag: z.string().max(40).optional(),
          q: z.string().max(200).optional(),
          deleted: z
            .stringbool()
            .optional()
            .openapi({
              description: `The trash: pages deleted in the last ${WIKI_TRASH_DAYS} days, to restore (then they are gone).`,
            }),
        }),
      },
      responses: { 200: json(z.object({ pages: z.array(Summary) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ pages: await listWikiPages(db, person(c.get("user").id), orgId, c.req.valid("query")) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/tree",
      tags,
      security,
      summary: "Folders and tags with counts, all pages and the latest ones (the sidebar)",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            pages: z.array(Summary),
            folders: z.array(z.object({ path: z.string(), count: z.number() })),
            tags: z.array(z.object({ tag: z.string(), count: z.number() })),
            recent: z.array(Summary),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => c.json(await wikiTree(db, person(c.get("user").id), c.req.valid("param").orgId), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/search",
      tags,
      security,
      summary: "Title search for the `[[` autocomplete (titles starting with the text first)",
      request: { params: OrgParams, query: z.object({ q: z.string().max(200).default("") }) },
      responses: { 200: json(z.object({ pages: z.array(Summary) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const pages = await suggestWikiPages(db, person(c.get("user").id), orgId, c.req.valid("query").q);
      return c.json({ pages }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/resolve",
      tags,
      security,
      summary: "Resolve `[[…]]` links (or a text containing them): for issues and documents",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            targets: z.array(z.string().max(300)).max(200).optional(),
            text: z.string().max(200_000).optional(),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            links: z.array(
              z.object({
                target: z.string(),
                label: z.string(),
                section: z.string().nullable(),
                slug: z.string(),
                title: z.string().nullable(),
                exists: z.boolean(),
                restricted: z
                  .literal(true)
                  .optional()
                  .openapi({ description: "Limited to an audience: no title, and only its audience opens it." }),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      await requirePermission(db, c.get("user").id, orgId, "read");
      const input = c.req.valid("json");
      const text = [input.text ?? "", ...(input.targets ?? []).map((t) => `[[${t.replace(/[[\]]/g, "")}]]`)].join("\n");
      return c.json({ links: await resolveWikiTargets(db, orgId, parseWikiLinks(text)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/graph",
      tags,
      security,
      summary: "Pages and the links between them (`unresolved`: links to pages not written yet)",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            nodes: z.array(
              z.object({
                id: z.uuid(),
                slug: z.string(),
                title: z.string(),
                folder: z.string(),
                tags: z.array(z.string()),
                agentId: z.uuid().nullable(),
                sourceType: z.string().nullable().openapi({ description: '"obsidian" for an imported page.' }),
                updatedAt: z.string(),
                editorAgentId: z
                  .uuid()
                  .nullable()
                  .openapi({ description: "The agent that saved it last; null: a person." }),
              }),
            ),
            edges: z.array(z.object({ from: z.string(), to: z.string() })),
            unresolved: z.array(z.object({ from: z.string(), toSlug: z.string() })),
            reads: z
              .array(z.object({ agentId: z.uuid(), slug: z.string(), at: z.string() }))
              .openapi({ description: "Pages agents opened in the last 7 days, the newest first (40 at most)." }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => c.json(await wikiGraph(db, person(c.get("user").id), c.req.valid("param").orgId), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages",
      tags,
      security,
      summary: "Create a page (the slug comes from the title)",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            title: Title,
            body: z.string().max(200_000).default(""),
            folder: Folder.optional(),
            tags: Tags.optional(),
            note: z.string().max(300).optional(),
            audience: AudienceChoice.optional().openapi({
              description: "Who sees it, inside its folder's audience. Left out: its folder's, or everyone.",
            }),
          }),
        ),
      },
      responses: { 201: json(Page, "Created"), ...errors, 409: conflict },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await createWikiPage(wiki(), person(c.get("user").id), orgId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/save",
      tags,
      security,
      summary: '"Salvar na wiki" on a new page: a message, with a link back to it',
      request: {
        params: OrgParams,
        body: body(
          z.object({
            source: Source,
            title: Title.optional(),
            text: OwnText.optional(),
            folder: Folder.optional(),
            tags: Tags.optional(),
          }),
        ),
      },
      responses: { 201: json(Page, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await createPageFromSource(wiki(), c.get("user").id, orgId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/pages/{slug}",
      tags,
      security,
      summary: "A page with its backlinks (an old slug still finds it)",
      request: { params: PageParams },
      responses: { 200: json(Page), ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await getWikiPage(db, person(c.get("user").id), orgId, slug), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/wiki/pages/{slug}",
      tags,
      security,
      summary: "Save an edit (409 `version_conflict` if someone saved after `baseVersion`)",
      request: {
        params: PageParams,
        body: body(
          z.object({
            body: z.string().max(200_000),
            baseVersion: z.number().int().min(1),
            title: Title.optional(),
            folder: Folder.optional(),
            tags: Tags.optional(),
            note: z.string().max(300).optional(),
          }),
        ),
      },
      responses: { 200: json(Page), ...errors, 409: conflict },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await updateWikiPage(wiki(), person(c.get("user").id), orgId, slug, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages/{slug}/append",
      tags,
      security,
      summary: '"Salvar na wiki" on an existing page: appends the message, with where it came from',
      request: {
        params: PageParams,
        body: body(
          z.object({
            text: OwnText.optional(),
            source: Source,
            section: z.string().max(200).optional(),
            wider: z.boolean().optional().openapi({
              description: "From a private channel, into a page that people outside it read: they may read this too",
            }),
          }),
        ),
      },
      responses: { 200: json(Page), ...errors, 409: conflict },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await appendSourceToWiki(wiki(), c.get("user").id, orgId, slug, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/wiki/pages/{slug}/replaced",
      tags,
      security,
      summary: "Two pages disagree: this one, or a part of it, gives way to the page that holds",
      request: {
        params: PageParams,
        body: body(
          z.object({
            by: z
              .string()
              .max(300)
              .nullable()
              .openapi({ description: "The page that holds. Null: this one does, again" }),
            part: z.string().max(120).optional().openapi({ description: "The part it settles. None: the whole page" }),
          }),
        ),
      },
      responses: { 200: json(Page), ...errors, 409: conflict },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await setWikiPageReplaced(wiki(), person(c.get("user").id), orgId, slug, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages/{slug}/rename",
      tags,
      security,
      summary: "New title and slug; links in other pages follow, old links keep working",
      request: { params: PageParams, body: body(z.object({ title: Title })) },
      responses: { 200: json(Page), ...errors, 409: conflict },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await renameWikiPage(wiki(), person(c.get("user").id), orgId, slug, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages/{slug}/move",
      tags,
      security,
      summary: 'Move to another folder ("" = the root)',
      request: { params: PageParams, body: body(z.object({ folder: Folder })) },
      responses: { 200: json(Page), ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await moveWikiPage(wiki(), person(c.get("user").id), orgId, slug, c.req.valid("json").folder), 200);
    },
  );

  const Ids = z.array(z.uuid()).max(5000);
  const Failed = z.array(z.object({ id: z.string(), title: z.string(), code: z.string() }));

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/bulk/delete",
      tags,
      security,
      summary: "Move many pages to the trash: chosen ones, a folder with its subfolders, or one import",
      description:
        "Give one of `ids`, `folder`, `importId` or `source` (an import made before imports had ids). Pages this person may not delete (locked, or off their editors) stay and are counted in `kept`. `wiki.folder_required`: an empty folder.",
      request: {
        params: OrgParams,
        body: body(
          z.union([
            z.object({ ids: Ids }),
            z.object({ folder: Folder }),
            z.object({ importId: z.uuid() }),
            z.object({ source: z.object({ type: z.string().max(40), name: z.string().max(200) }) }),
          ]),
        ),
      },
      responses: { 200: json(z.object({ deleted: z.number(), kept: z.number() })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await deleteWikiPages(wiki(), c.get("user").id, orgId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/trash/restore",
      tags,
      security,
      summary: "Bring pages back from the trash",
      description:
        "A page whose address a live page took since stays in the trash, in `failed` with `wiki.restore_slug_taken`.",
      request: { params: OrgParams, body: body(z.object({ ids: Ids })) },
      responses: {
        200: json(z.object({ restored: z.number(), kept: z.number(), failed: Failed })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await restoreWikiPages(wiki(), c.get("user").id, orgId, c.req.valid("json").ids), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/trash/purge",
      tags,
      security,
      summary: `Delete pages of the trash for good (\`ids\`), or empty it (no \`ids\`), before the ${WIKI_TRASH_DAYS} days`,
      request: { params: OrgParams, body: body(z.object({ ids: Ids.optional() })) },
      responses: { 200: json(z.object({ purged: z.number(), kept: z.number() })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await purgeWikiPages(wiki(), c.get("user").id, orgId, c.req.valid("json").ids), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/bulk/move",
      tags,
      security,
      summary: 'Move many pages to one folder ("" = the root)',
      description:
        "Pages this person may not change stay where they are and are counted in `kept`; one the folder would hide from them comes back in `failed`.",
      request: { params: OrgParams, body: body(z.object({ ids: Ids, folder: Folder })) },
      responses: { 200: json(z.object({ moved: z.number(), kept: z.number(), failed: Failed })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { ids, folder } = c.req.valid("json");
      return c.json(await moveWikiPages(wiki(), c.get("user").id, orgId, ids, folder), 200);
    },
  );

  const Access = z.object({
    audience: Audience.nullable(),
    agentIds: AgentIds.nullable(),
    editors: Audience.nullable(),
    agentEditorIds: AgentIds.nullable(),
  });
  const Follow = z.object({ follow: z.literal(true) });

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/wiki/bulk/audience",
      tags,
      security,
      summary: "Give many pages one access, or each its folder's (`follow`)",
      description:
        "For people who edit the wiki and manage roles. Pages they may not change are counted in `kept`; one that can't take the access (wider than its folder's) comes back in `failed`.",
      request: {
        params: OrgParams,
        body: body(z.union([Follow.extend({ ids: Ids }), Access.extend({ ids: Ids })])),
      },
      responses: { 200: json(z.object({ changed: z.number(), kept: z.number(), failed: Failed })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { ids, ...access } = c.req.valid("json");
      return c.json(await setWikiPagesAudience(wiki(), c.get("user").id, orgId, ids, access), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/wiki/bulk/agents",
      tags,
      security,
      summary: "Choose which agents read many pages at once (`agentIds` null = every agent); who sees them stays",
      description: "For people who edit the wiki and manage roles. Pages that can't change come back in `failed`.",
      request: { params: OrgParams, body: body(z.object({ ids: Ids, agentIds: AgentIds.nullable() })) },
      responses: { 200: json(z.object({ changed: z.number(), failed: Failed })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { ids, agentIds } = c.req.valid("json");
      return c.json(await setWikiPagesAgents(wiki(), c.get("user").id, orgId, ids, agentIds), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages/{slug}/context",
      tags,
      security,
      summary: `"Sempre no contexto dos agentes": the page goes into every run of an agent that reads it (at most ${WIKI_CONTEXT_MAX})`,
      description: "`wiki.context_full`: the workspace already has the most pages always in context.",
      request: { params: PageParams, body: body(z.object({ on: z.boolean() })) },
      responses: { 200: json(Page), ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await setWikiPageAgentContext(wiki(), c.get("user").id, orgId, slug, c.req.valid("json").on), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages/{slug}/pin",
      tags,
      security,
      summary: "Pin a page to the top of the wiki (or unpin it)",
      request: { params: PageParams, body: body(z.object({ pinned: z.boolean() })) },
      responses: { 200: json(Page), ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await setWikiPagePinned(wiki(), c.get("user").id, orgId, slug, c.req.valid("json").pinned), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/reads",
      tags,
      security,
      summary: "What the agents opened most in the last 7 days (pages that only went into a run's context don't count)",
      request: { params: OrgParams },
      responses: {
        200: json(z.array(AgentReads.extend({ slug: z.string(), title: z.string() })).openapi("WikiTopReads")),
        ...errors,
      },
    }),
    async (c) => c.json(await topWikiReads(db, person(c.get("user").id), c.req.valid("param").orgId), 200),
  );

  // The Markdown notes behind a GitHub link (a repository, a folder or one file) and the files they may embed, as a
  // zip the app reviews like a folder before importing: nothing is saved. A private repository is read with the
  // workspace's GitHub (the GitHub App's token for it, else the connection's), for who edits any agent. Tokens stay
  // here. `github.repo_missing` when none reads it, `connector.not_for_you` when that GitHub isn't for who asks,
  // `wiki.github_no_notes`, `wiki.github_too_large`.
  const github = {
    connectors: {
      db,
      keyWrappers: [adapters.keyWrapper],
      oauthApps: connectorOAuthApps(deps.config),
      publicUrl: deps.config.PUBLIC_URL,
      http: deps.extras?.http,
    },
    get app() {
      return githubAppOf(deps);
    },
  };
  app.get("/organizations/:orgId/wiki/import/github", async (c) => {
    const notes = await readGithubNotes(
      { db, fetch: deps.extras?.http, resolveHost: deps.extras?.resolveHost, github },
      c.get("user").id,
      c.req.param("orgId"),
      c.req.query("url") ?? "",
    );
    return new Response(notes, {
      headers: {
        "content-type": "application/zip",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      },
    });
  });

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/import",
      tags,
      security,
      summary: "Import notes (an Obsidian vault, a GitHub link or Markdown files, read by the app) as pages",
      description: `Up to ${WIKI_IMPORT_MAX_NOTES} notes per call; the app sends a big vault in batches with one \`importId\`. Attachments go to the Drive first (upload), and each note says which ones it embeds. A note that can't be a page comes back in \`failed\` and the others still go in; tags, aliases and attachment names past their limits are cut.`,
      request: {
        params: OrgParams,
        body: body(
          z.object({
            source: z.object({ type: z.enum(WIKI_IMPORT_SOURCES), name: z.string().max(200) }),
            notes: z
              .array(
                z.object({
                  title: z.string().max(1000),
                  folder: z.string().max(1000).optional(),
                  body: z.string().max(1_000_000),
                  tags: z.array(z.string().max(1000)).max(200).optional(),
                  aliases: z.array(z.string().max(1000)).max(200).optional(),
                  attachments: z.record(z.string().max(1000), z.uuid()).optional(),
                }),
              )
              .max(WIKI_IMPORT_MAX_NOTES),
            folder: Folder.optional().openapi({ description: "Put everything under this folder." }),
            onConflict: z.enum(["keep_both", "skip"]).default("keep_both"),
            importId: z.uuid().optional().openapi({
              description: "The same for every batch and retry of one import: its pages keep it (delete it as one).",
            }),
          }),
        ),
      },
      responses: {
        200: json(
          z
            .object({
              created: z.array(Summary),
              skipped: z.array(z.string()).openapi({ description: "Titles left out (a page already had the name)." }),
              failed: z.array(z.object({ title: z.string(), reason: z.enum(["title", "too_long"]) })),
            })
            .openapi("WikiImportResult"),
          "Imported",
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await importWikiPages(wiki(), c.get("user").id, orgId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages/{slug}/lock",
      tags,
      security,
      summary: "Lock (only admins edit) or unlock a page; admins only",
      request: { params: PageParams, body: body(z.object({ locked: z.boolean() })) },
      responses: { 200: json(Page), ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await setWikiPageLock(wiki(), c.get("user").id, orgId, slug, c.req.valid("json").locked), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/wiki/pages/{slug}/audience",
      tags,
      security,
      summary:
        "Limit a page to roles and people (owners always read it) and to some agents, or open it with `null`; for people who edit the wiki and manage roles",
      description:
        "Anyone who edits the page, for `audience` alone. `wiki.audience_forbidden`: `agentIds` or `editors` without `edit_wiki` and `manage_roles`; `wiki.audience_excludes_you`: the audience must include you; `wiki.audience_wider_than_folder`: inside a limited folder a page can only be narrower; `wiki.editors_exclude_you`: the editors must include you. People outside it get `wiki.no_access` on the page, and those off its editors `wiki.edit_limited` on a write. Leaving out `agentIds`, or `editors` with `agentEditorIds`, keeps the page's own. `follow` lets go of the page's own access and takes its folder's.",
      request: {
        params: PageParams,
        body: body(
          z.union([
            Follow,
            z.object({
              audience: Audience.nullable(),
              agentIds: AgentIds.nullable().optional(),
              editors: Audience.nullable().optional(),
              agentEditorIds: AgentIds.nullable().optional(),
            }),
          ]),
        ),
      },
      responses: { 200: json(Page), ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      const access = c.req.valid("json");
      if ("follow" in access) return c.json(await followWikiFolder(wiki(), c.get("user").id, orgId, slug), 200);
      const { audience, agentIds, editors, agentEditorIds } = access;
      const edit =
        editors === undefined && agentEditorIds === undefined
          ? undefined
          : { editors: editors ?? null, agentEditorIds: agentEditorIds ?? null };
      return c.json(await setWikiPageAudience(wiki(), c.get("user").id, orgId, slug, audience, agentIds, edit), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/folders",
      tags,
      security,
      summary: "The folders made by hand and the ones with an access of their own",
      description:
        "What `…/wiki/pages` doesn't say: any other folder is the path its pages carry, and follows the access of the closest one above it. A folder this person doesn't see is left out.",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            folders: z.array(
              z.object({
                folder: z.string().openapi({ description: '"" = the wiki\'s root.' }),
                made: z.boolean().openapi({ description: "Made by a person: it stays with no page in it." }),
                access: FolderAudience.nullable().openapi({ description: "Its own; null = the folder above's." }),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => c.json({ folders: await listWikiFolders(db, c.get("user").id, c.req.valid("param").orgId) }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/folders",
      tags,
      security,
      summary: "Make a folder with no page yet",
      description: "`wiki.folder_exists`: there is one already, or a folder under it.",
      request: { params: OrgParams, body: body(z.object({ folder: Folder })) },
      responses: { 200: json(z.object({ folder: z.string() })), ...errors, 409: folderTaken },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await createWikiFolder(wiki(), c.get("user").id, orgId, c.req.valid("json").folder), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/folders/move",
      tags,
      security,
      summary: "Rename a folder, or move it into another, with everything in it",
      description:
        "`from` and `to` are whole paths. The access set on it goes along, cut to fit where it lands. Pages this person may not change stay in the old path, counted in `kept`. `wiki.folder_exists`: something is already at `to`; `wiki.folder_into_itself`: `to` is inside `from`.",
      request: { params: OrgParams, body: body(z.object({ from: Folder, to: Folder })) },
      responses: {
        200: json(z.object({ folder: z.string(), moved: z.number(), kept: z.number() })),
        ...errors,
        409: folderTaken,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { from, to } = c.req.valid("json");
      return c.json(await moveWikiFolder(wiki(), c.get("user").id, orgId, from, to), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/folder-audience",
      tags,
      security,
      summary: "A folder's audience and the closest limited folder above it (\"\" = the wiki's root)",
      request: { params: OrgParams, query: z.object({ folder: z.string().max(200) }) },
      responses: {
        200: json(
          z.object({
            own: FolderAudience.nullable(),
            above: FolderAudience.nullable(),
            writerAgentId: z.uuid().nullable().openapi({
              description:
                "The active agent that wrote most of the pages you see in it and its subfolders, if there is one.",
            }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const at = [db, c.get("user").id, c.req.valid("param").orgId, c.req.valid("query").folder] as const;
      const audience = await getWikiFolderAudience(...at);
      return c.json({ ...audience, writerAgentId: await getWikiFolderWriter(...at) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/wiki/folder-audience",
      tags,
      security,
      summary:
        "Limit a folder to roles, people and agents (both `null` opens it); for people who edit the wiki and manage roles",
      description:
        "Reaches the pages in it and its subfolders, and a page created or moved in takes it. A page with its own narrower audience keeps it, cut to fit. `folder` \"\" is the wiki's root: every page. Same errors as a page's audience.",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            folder: z.string().max(200),
            audience: Audience.nullable(),
            agentIds: AgentIds.nullable(),
            editors: Audience.nullable().optional(),
            agentEditorIds: AgentIds.nullable().optional(),
          }),
        ),
      },
      responses: { 200: json(z.object({ folder: z.string(), pages: z.number() })), ...errors },
    }),
    async (c) => {
      const { folder, audience, agentIds, editors, agentEditorIds } = c.req.valid("json");
      const edit = { editors: editors ?? null, agentEditorIds: agentEditorIds ?? null };
      const { orgId } = c.req.valid("param");
      return c.json(
        await setWikiFolderAudience(wiki(), c.get("user").id, orgId, folder, audience, agentIds, edit),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/wiki/pages/{slug}",
      tags,
      security,
      summary: "Move a page to the trash (restore brings it back)",
      request: { params: PageParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      await deleteWikiPage(wiki(), person(c.get("user").id), orgId, slug);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/wiki/pages/{slug}/restore",
      tags,
      security,
      summary: "Bring a deleted page back (by id, or the latest deleted page with that slug)",
      request: { params: PageParams },
      responses: { 200: json(Page), ...errors, 409: conflict },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json(await restoreWikiPage(wiki(), person(c.get("user").id), orgId, slug), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/pages/{slug}/history",
      tags,
      security,
      summary: "Every version, newest first, with author (and for whom, for agents) and note",
      request: { params: PageParams },
      responses: { 200: json(z.object({ versions: z.array(Version) })), ...errors },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      return c.json({ versions: await listWikiVersions(db, person(c.get("user").id), orgId, slug) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/pages/{slug}/versions/{version}",
      tags,
      security,
      summary: "One version's content",
      request: { params: PageParams.extend({ version: z.coerce.number().int().min(1) }) },
      responses: {
        200: json(
          z.object({
            version: z.number(),
            title: z.string(),
            body: z.string(),
            folder: z.string(),
            tags: z.array(z.string()),
            at: z.string(),
            author: Author,
            note: z.string().nullable(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, slug, version } = c.req.valid("param");
      return c.json(await getWikiVersion(db, person(c.get("user").id), orgId, slug, version), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/wiki/pages/{slug}/diff",
      tags,
      security,
      summary: "What changed between two versions (lines and a unified patch)",
      request: {
        params: PageParams,
        query: z.object({ from: z.coerce.number().int().min(1), to: z.coerce.number().int().min(1) }),
      },
      responses: {
        200: json(
          z.object({
            from: z.number(),
            to: z.number(),
            titleChanged: z.object({ from: z.string(), to: z.string() }).nullable(),
            added: z.number(),
            removed: z.number(),
            lines: z.array(z.object({ type: z.enum(["same", "add", "del"]), text: z.string() })),
            patch: z.string(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, slug } = c.req.valid("param");
      const { from, to } = c.req.valid("query");
      return c.json(await diffWikiVersions(db, person(c.get("user").id), orgId, slug, from, to), 200);
    },
  );

  return app;
}
