import { and, type Executor, eq, inArray, isNull, or, type SQL, schema, sql } from "@agenteschat/db";
import { adminReadsSql, inTheApp, ownReachOnly, withOwnReach } from "./own-reach";

const { wikiPages, wikiLinks, channels, channelMembers, organizationMembers } = schema;

/** One `[[…]]` in a text: `[[Title]]`, `[[Folder/Title|text]]`, `[[Page#section]]`. */
export interface WikiLinkRef {
  /** What was written before `|`, e.g. `Processos/Deploy#Rollback`. */
  target: string;
  /** The page part (no section). */
  title: string;
  section: string | null;
  /** What to show (after `|`, else the title). */
  label: string;
  /** The page it points to (the leaf title, slugified). */
  slug: string;
}

/** A resolved link, as messages carry it in `meta.wikiLinks`. */
export interface ResolvedWikiLink {
  target: string;
  label: string;
  section: string | null;
  slug: string;
  /** The page's title when it exists (never for a restricted page: the link shows what was written). */
  title: string | null;
  exists: boolean;
  /** The page is limited to an audience: the app shows a locked link, and opening it says who may not see it. */
  restricted?: true;
}

/**
 * Whether the person `userId` sees a wiki page, as a condition over `wiki_pages` (ADR 0023 addendum, ADR 0151): an open
 * page, or a restricted one they administer the workspace of, hold one of its audience roles or are named in, while they
 * are still in the private channel it was made in. `userId` may be a column, to ask it for every row of another table.
 */
export function wikiPageVisibleSql(userId: string | SQL) {
  // An administrator who limits a page to others isn't put on its list, since they always see it: read for by an agent
  // (`withOwnReach`), what they wrote is still theirs.
  const admin = adminReadsSql(wikiPages.orgId, userId, sql`${wikiPages.id}`);
  const always = ownReachOnly()
    ? sql`((${wikiPages.createdByType} = 'person' and ${wikiPages.createdById} = ${userId}
      and ${wikiPages.audienceChannelId} is null) or ${admin})`
    : admin;
  return sql<boolean>`(not ${wikiPages.restricted}
    or (${userId} = any(${wikiPages.audienceUserIds}) and (${wikiPages.audienceChannelId} is null
      or exists (select 1 from channel_members vm
        where vm.channel_id = ${wikiPages.audienceChannelId} and vm.user_id = ${userId})))
    or ${always}
    or exists (select 1 from organization_member_roles vr
      where vr.org_id = ${wikiPages.orgId} and vr.user_id = ${userId} and vr.role_id = any(${wikiPages.audienceRoleIds})))`;
}

/**
 * Whether the agent `agentId` reads a wiki page, as a condition over `wiki_pages`: every page but one limited to other
 * agents. `agentId` may be a column, to ask it for every row of another table.
 */
export function wikiPageAgentVisibleSql(agentId: string | SQL) {
  return sql<boolean>`(not ${wikiPages.agentsLimited} or ${agentId} = any(${wikiPages.audienceAgentIds}))`;
}

/** Whose eyes an agent's work reaches: the agent, the person behind it, and who reads the conversation it answers in. */
export interface WikiRun {
  agentId: string;
  /** Null when nobody is behind it: no limited page is read for nobody. */
  personId: string | null;
  channelId: string | null;
}

/**
 * Whether a run may read a wiki page, as a condition over `wiki_pages` (ADR 0023 addendum): only when the agent, the
 * person behind the run and everyone who reads its conversation all see it. An agent's output reaches them, so this is
 * checked before the text ever reaches the agent, and a page that fails is simply not there. A public channel is
 * read by the whole workspace, members of it or not.
 */
export function wikiPageRunVisibleSql(run: WikiRun) {
  const { personId } = run;
  const parts = [
    wikiPageAgentVisibleSql(run.agentId),
    personId ? withOwnReach(() => wikiPageVisibleSql(personId)) : sql`not ${wikiPages.restricted}`,
  ];
  if (run.channelId) {
    const inChannel = eq(channelMembers.channelId, run.channelId);
    parts.push(
      sql`not exists (select 1 from ${channelMembers} where ${inChannel} and ${channelMembers.userId} is not null
        and not ${inTheApp(() => wikiPageVisibleSql(sql`${channelMembers.userId}`))})`,
      sql`not exists (select 1 from ${channelMembers} where ${inChannel} and ${channelMembers.agentId} is not null
        and not ${wikiPageAgentVisibleSql(sql`${channelMembers.agentId}`)})`,
      sql`not exists (select 1 from ${channels}
        join ${organizationMembers} on ${organizationMembers.orgId} = ${channels.orgId}
        where ${channels.id} = ${run.channelId}
        and ${channels.kind} = 'channel' and ${channels.visibility} = 'public'
        and not ${inTheApp(() => wikiPageVisibleSql(sql`${organizationMembers.userId}`))})`,
    );
  }
  return and(...parts) as SQL<unknown>;
}

/** Of these page ids, the ones `userId` sees. */
export async function visibleWikiPageIds(db: Executor, userId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: wikiPages.id })
    .from(wikiPages)
    .where(and(inArray(wikiPages.id, [...new Set(ids)]), wikiPageVisibleSql(userId)));
  return new Set(rows.map((r) => r.id));
}

/** "Processos/Guia de Deploy" → "guia-de-deploy" (the folder is not part of it; unique per org). */
export function wikiSlug(title: string) {
  const leaf = title.split("/").pop()?.trim() || title;
  return leaf
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
    .replace(/-$/, "");
}

/**
 * A title whose folder is given apart keeps its slashes ("30/out e 1/nov") as division slashes (∕): a "/" in a title
 * names a folder, in links and in paths, so it would cut the title there.
 */
export const keepSlashes = (title: string) => title.replace(/\//g, "\u2215");

/** The slugs of the pages a written target may mean: a path's last name, and a title with a slash ("Ata de 05/12"). */
export const slugsNamed = (title: string) =>
  title.includes("/") ? [wikiSlug(title), wikiSlug(keepSlashes(title))] : [wikiSlug(title)];

/** Which of them names it, among the pages found for them: a title that has a slash of its own, then the path. */
export function slugNamed(pages: Map<string, { title: string }>, title: string) {
  const [leaf = "", whole = ""] = slugsNamed(title);
  return pages.get(whole)?.title.includes("\u2215") ? whole : leaf;
}

/** `[[…]]`, but not an Obsidian embed `![[file.png]]` (an attachment, not a link). */
const LINK = /(?<!!)\[\[([^[\]\n]+)\]\]/g;

/** The `[[…]]` links of a markdown text (code blocks and inline code are skipped), first occurrence of each. */
export function parseWikiLinks(text: string): WikiLinkRef[] {
  if (!text.includes("[[")) return [];
  const clean = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const out: WikiLinkRef[] = [];
  const seen = new Set<string>();
  for (const m of clean.matchAll(LINK)) {
    const inner = m[1] ?? "";
    const bar = inner.indexOf("|");
    const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
    const hash = target.indexOf("#");
    const title = (hash >= 0 ? target.slice(0, hash) : target).trim();
    const section = hash >= 0 ? target.slice(hash + 1).trim() || null : null;
    const label = (bar >= 0 ? inner.slice(bar + 1) : "").trim() || title;
    const slug = wikiSlug(title);
    const once = `${slugsNamed(title).join("/")}#${section ?? ""}`;
    if (!slug || seen.has(once)) continue;
    seen.add(once);
    out.push({ target, title, section, label, slug });
    if (out.length >= 100) break;
  }
  return out;
}

/** Live pages for these slugs (current slug or an earlier one), by requested slug. */
export async function pagesBySlug(db: Executor, orgId: string, slugs: string[]) {
  return pagesOf(slugs, slugs.some(Boolean) ? await pagesBySlugRead(db, orgId, slugs) : []);
}

/** The rows `pagesOf` reads, a query to await or to read with others (`readTogether`). */
export function pagesBySlugRead(db: Executor, orgId: string, slugs: string[]) {
  const wanted = [...new Set(slugs)].filter(Boolean);
  const literal = `{${wanted.map((s) => `"${s}"`).join(",")}}`; // slugs are [a-z0-9-]
  return db
    .select({
      id: wikiPages.id,
      slug: wikiPages.slug,
      title: wikiPages.title,
      aliases: wikiPages.aliases,
      restricted: wikiPages.restricted,
    })
    .from(wikiPages)
    .where(
      and(
        eq(wikiPages.orgId, orgId),
        isNull(wikiPages.deletedAt),
        // With no link to look up, none of the workspace's pages is read.
        sql`cardinality(${literal}::text[]) > 0`,
        or(sql`${wikiPages.slug} = any(${literal}::text[])`, sql`${wikiPages.aliases} && ${literal}::text[]`),
      ),
    );
}

/** `pagesBySlug` from its rows. */
export function pagesOf(slugs: string[], rows: Awaited<ReturnType<typeof pagesBySlugRead>>) {
  const wanted = new Set(slugs);
  const out = new Map<string, { id: string; slug: string; title: string; restricted: boolean }>();
  // A current slug wins over another page's old one.
  for (const r of rows) for (const a of r.aliases) if (wanted.has(a) && !out.has(a)) out.set(a, r);
  for (const r of rows) if (wanted.has(r.slug)) out.set(r.slug, r);
  return out;
}

/** Resolves written link targets (`Title`, `Folder/Title#section`) against the org's pages. */
export async function resolveWikiTargets(db: Executor, orgId: string, refs: WikiLinkRef[]) {
  const pages = await pagesBySlug(
    db,
    orgId,
    refs.flatMap((r) => slugsNamed(r.title)),
  );
  return refs.map((r) => resolved(r, pages));
}

function resolved(
  r: WikiLinkRef,
  pages: Map<string, { slug: string; title: string; restricted: boolean }>,
): ResolvedWikiLink {
  const slug = slugNamed(pages, r.title);
  const page = pages.get(slug);
  if (page?.restricted)
    return {
      target: r.target,
      label: r.label,
      section: r.section,
      slug,
      title: null,
      exists: true,
      restricted: true,
    };
  return {
    target: r.target,
    label: r.label,
    section: r.section,
    slug: page?.slug ?? slug,
    title: page?.title ?? null,
    exists: Boolean(page),
  };
}

/**
 * Replaces the links recorded for one source (a page, a message, an issue)
 * with the ones in `text`. Targets that don't exist yet are kept with no
 * page, and resolve when the page is created.
 */
export async function syncWikiLinks(
  db: Executor,
  orgId: string,
  from: { type: "page" | "message" | "issue"; id: string; channelId?: string | null },
  text: string,
) {
  const refs = parseWikiLinks(text);
  await db.delete(wikiLinks).where(and(eq(wikiLinks.fromType, from.type), eq(wikiLinks.fromId, from.id)));
  if (refs.length === 0) return;
  const pages = await pagesBySlug(
    db,
    orgId,
    refs.flatMap((r) => slugsNamed(r.title)),
  );
  const slugs = [...new Set(refs.map((r) => slugNamed(pages, r.title)))];
  await db
    .insert(wikiLinks)
    .values(
      slugs.map((slug) => ({
        orgId,
        fromType: from.type,
        fromId: from.id,
        fromPageId: from.type === "page" ? from.id : null,
        channelId: from.channelId ?? null,
        toSlug: slug,
        toPageId: pages.get(slug)?.id ?? null,
      })),
    )
    .onConflictDoNothing();
}

/**
 * Adds `meta.wikiLinks` (target, label, slug, title, exists) to messages that
 * contain `[[…]]`, resolved now (a page created later shows as existing).
 * Messages without links cost nothing.
 */
export async function withWikiLinks<T extends { body: string; meta: Record<string, unknown> }>(
  db: Executor,
  orgId: string,
  list: T[],
): Promise<T[]> {
  const links = list.map((m) => parseWikiLinks(m.body));
  if (links.every((l) => l.length === 0)) return list;
  const slugs = links.flat().flatMap((r) => slugsNamed(r.title));
  return linkedTo(list, links, await pagesBySlug(db, orgId, slugs));
}

/** `withWikiLinks` from each message's links and the pages they name; a message with none is the same object. */
export function linkedTo<T extends { meta: Record<string, unknown> }>(
  list: T[],
  links: WikiLinkRef[][],
  pages: ReturnType<typeof pagesOf>,
): T[] {
  return list.map((m, i) => {
    const refs = links[i] ?? [];
    if (refs.length === 0) return m;
    const wikiLinks = refs.map((r) => resolved(r, pages));
    return { ...m, meta: { ...m.meta, wikiLinks } };
  });
}
