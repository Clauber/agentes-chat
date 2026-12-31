import { DEVICE_LIMITS } from "@agenteschat/adapters/browser-device";
import { and, type Database, eq, inArray, schema, sql } from "@agenteschat/db";
import { BARE_LINK, LINK_END } from "@agenteschat/tokens/link-end";
import { filePath, messagePath } from "@agenteschat/tokens/message-links";
import { cutText, escapeRegExp, pgSafeText } from "../format";
import { replyExcerpt } from "../messages";
import { describeHits, type SearchDeps, searchForUser } from "../search";
import type { BrowserDeviceRow } from "./devices";

/**
 * What the workspace already has about the page in front (ADR 0341 §3): what holds its address, then what holds its
 * name, as the browser's owner may read it. Nothing of a direct conversation: the browser's credential asks this, with
 * any address and any name, and reaches no other than those with its own agents. No model and no embedding: the page's
 * address goes nowhere else, and is neither stored nor logged.
 */
const { artifacts, channels, issueAssignees, issues, searchDocuments: docs, users, agents, wikiPages } = schema;

const KINDS = ["message", "issue", "file", "wiki"] as const;
export interface TeamKnows {
  kind: (typeof KINDS)[number];
  id: string;
  title: string;
  /** Who wrote it, or whose task it is. */
  by: string | null;
  mine: boolean;
  /** The channel it was said in. */
  channel: string | null;
  at: string;
  /** A task's day, `YYYY-MM-DD`. */
  due: string | null;
  /** Its page in the app, from the server's root. */
  path: string;
  /**
   * What follows `?` in each of its links to the page (`""`: nothing), none when only the page's name is in it. Sites
   * that name a page there (`watch?v=…`) have one address for all: the panel, which doesn't say its page's own, leaves
   * out the others.
   */
  links: string[];
}
/** The panel shows a few of them, once it has left out what is of another page. */
const MOST = 30;
const MOST_LINKS = 10;

/** The address people paste: no protocol, `www.`, query, fragment or last slash. Null for a site's first page. */
export function pageAddress(url: string): string | null {
  const page = URL.parse(url);
  if (!page || !/^https?:$/.test(page.protocol)) return null;
  const path = page.pathname.replace(/\/+$/, "");
  return path ? `${page.host.replace(/^www\./, "")}${path}` : null;
}

/** The page's own name in its title, apart from the site's and from counters. Null when it says too little. */
export function pageName(title: string): string | null {
  const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const [name = ""] = pgSafeText(title)
    .replace(/["“”]/g, " ")
    .replace(/^\s*\(\d+\+?\)\s*/, "")
    .split(/\s+[-–—|·•»]\s+/)
    .map((part) => part.replace(/^((re|fwd?|enc|res):\s*)+/i, "").trim())
    .sort((a, b) => words(b) - words(a));
  return words(name) >= 2 && name.length >= 6 ? cutText(name, 120) : null;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ");
const QUERY = new RegExp(`^\\?[^\\s"<>\`{}|\\\\^#${LINK_END}]*`);
/** What each link in `text` to the page at `address` carries after `?`. `/deals/70` and `/deals/7/files` are others. */
export function pageLinks(text: string, address: string): string[] {
  const links = new Set<string>();
  for (const { 0: found, index } of text.matchAll(new RegExp(escapeRegExp(address), "gi"))) {
    if (!/(^|[^\w.-]|[^\w.-]www\.|^www\.)$/i.test(text.slice(Math.max(0, index - 5), index))) continue;
    const end = index + found.length;
    const rest = text.slice(end, end + DEVICE_LIMITS.url).replace(/^\//, "");
    let [query] = QUERY.exec(rest) ?? [];
    // What closes the sentence or the Markdown around it is no part of it.
    while (query && ".,;:!?)]*~'".includes(query.at(-1) ?? "")) query = query.slice(0, -1);
    if (query !== undefined) links.add(query.slice(1));
    else if (/^(#|[.,;:!]*(?![\w/.%-]))/.test(rest)) links.add("");
  }
  return [...links];
}

export async function teamKnows(
  deps: SearchDeps,
  device: BrowserDeviceRow,
  page: { url: string; title: string },
): Promise<TeamKnows[]> {
  const { db } = deps;
  const { orgId, ownerUserId } = device;
  const address = pageAddress(page.url);
  const name = pageName(page.title);
  if (!address && !name) return [];
  // Asked at every page opened, and most pages are in nothing: nothing close to them is looked for.
  const search = (text: string, link?: string) =>
    searchForUser(deps, ownerUserId, orgId, {
      text,
      link,
      kinds: [...KINDS],
      limit: MOST,
      wordsOnly: true,
      typos: false,
      dms: false,
    });
  const [byAddress, byName] = await Promise.all([
    address ? search(`"${address}"`, address) : [],
    name ? search(`"${name}"`) : [],
  ]);
  const hits = [...byAddress, ...byName].filter((h, i, all) => all.findIndex((o) => o.sourceId === h.sourceId) === i);
  if (!hits.length) return [];
  // A task or a file of a direct conversation is as private as its messages, which weren't searched.
  const dms = await db
    .select({ id: channels.id })
    .from(channels)
    .where(
      and(
        eq(channels.orgId, orgId),
        eq(channels.kind, "dm"),
        inArray(
          channels.id,
          hits.flatMap((h) => h.channelIds),
        ),
      ),
    );
  const found = hits.filter((h) => !dms.some(({ id }) => h.channelIds.includes(id)));
  if (!found.length) return [];
  // The search reads words: only what really holds the address or the name shows.
  const texts = await db
    .select({ id: docs.sourceId, text: sql<string>`${docs.title} || ' ' || ${docs.body}` })
    .from(docs)
    .where(
      and(
        eq(docs.orgId, orgId),
        inArray(
          docs.sourceId,
          found.map((h) => h.sourceId),
        ),
      ),
    );
  const textOf = new Map(texts.map((d) => [d.id, d.text]));
  const known = found.flatMap((hit) => {
    const text = textOf.get(hit.sourceId) ?? "";
    const links = address ? pageLinks(text, address).slice(0, MOST_LINKS) : [];
    return links.length || (name && fold(text).includes(fold(name))) ? [{ ...hit, links }] : [];
  });
  const ranked = [...known.filter((k) => k.links.length), ...known.filter((k) => !k.links.length)];
  return described(db, device, ranked.slice(0, MOST));
}

type Hits = (Awaited<ReturnType<typeof searchForUser>>[number] & Pick<TeamKnows, "links">)[];
async function described(db: Database, { orgId, ownerUserId }: BrowserDeviceRow, found: Hits): Promise<TeamKnows[]> {
  const hits = await describeHits(db, orgId, found);
  const of = (kind: string) => hits.filter((h) => h.kind === kind).map((h) => h.sourceId);
  const rooms = hits.flatMap((h) => (h.kind === "message" ? h.channelIds : []));
  const [tasks, files, pages, named] = await Promise.all([
    of("issue").length
      ? db
          .select({
            id: issues.id,
            number: issues.number,
            title: issues.title,
            due: issues.dueDate,
            userId: users.id,
            user: users.name,
            agent: agents.name,
          })
          .from(issues)
          .leftJoin(issueAssignees, eq(issueAssignees.issueId, issues.id))
          .leftJoin(users, and(eq(issueAssignees.assigneeType, "person"), eq(users.id, issueAssignees.assigneeId)))
          .leftJoin(
            agents,
            and(eq(issueAssignees.assigneeType, "agent"), sql`${agents.id}::text = ${issueAssignees.assigneeId}`),
          )
          .where(and(eq(issues.orgId, orgId), inArray(issues.id, of("issue"))))
      : [],
    of("file").length
      ? db
          .select({
            id: artifacts.id,
            by: artifacts.updatedById,
            at: artifacts.updatedAt,
            user: users.name,
            agent: agents.name,
          })
          .from(artifacts)
          .leftJoin(users, and(eq(artifacts.updatedByType, "person"), eq(users.id, artifacts.updatedById)))
          .leftJoin(
            agents,
            and(eq(artifacts.updatedByType, "agent"), sql`${agents.id}::text = ${artifacts.updatedById}`),
          )
          .where(and(eq(artifacts.orgId, orgId), inArray(artifacts.id, of("file"))))
      : [],
    of("wiki").length
      ? db
          .select({ id: wikiPages.id, slug: wikiPages.slug, title: wikiPages.title })
          .from(wikiPages)
          .where(and(eq(wikiPages.orgId, orgId), inArray(wikiPages.id, of("wiki"))))
      : [],
    rooms.length
      ? db
          .select({ id: channels.id, name: channels.name, kind: channels.kind })
          .from(channels)
          .where(and(eq(channels.orgId, orgId), inArray(channels.id, rooms)))
      : [],
  ]);
  return hits.flatMap((h): TeamKnows[] => {
    const { sourceId: id, title, links } = h;
    const base = { kind: h.kind as TeamKnows["kind"], id, title, at: h.createdAt.toISOString(), links };
    const rest = { by: null, mine: false, channel: null, due: null };
    if (h.kind === "message") {
      const room = named.find((c) => c.id === h.channelIds[0]);
      // The link itself says nothing: the words beside it do, else the thread it answers.
      const words = replyExcerpt(
        h.snippet.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(new RegExp(`${BARE_LINK}[${LINK_END}]*`, "g"), " "),
        100,
      )
        .replace(/[\s:,;-]+$/, "")
        .trim();
      const title = words || h.threadTitle || "";
      if (!room || !title) return [];
      const path = messagePath(orgId, { id: h.sourceId, channelId: room.id, threadId: h.threadId });
      const mine = h.author?.type === "person" && h.author.id === ownerUserId;
      return [
        {
          ...base,
          title,
          by: h.author?.name ?? null,
          mine,
          channel: room.kind === "channel" ? room.name : null,
          due: null,
          path,
        },
      ];
    }
    if (h.kind === "issue") {
      const rows = tasks.filter((i) => i.id === h.sourceId);
      const task = rows.find((i) => i.userId === ownerUserId) ?? rows[0];
      if (!task) return [];
      const { title, number, due, userId, user, agent } = task;
      return [
        {
          ...base,
          ...rest,
          title,
          by: user ?? agent,
          mine: userId === ownerUserId,
          due,
          path: `/org/${orgId}/issues/${number}`,
        },
      ];
    }
    if (h.kind === "file") {
      const file = files.find((f) => f.id === h.sourceId);
      if (!file) return [];
      const at = file.at.toISOString();
      return [
        {
          ...base,
          ...rest,
          at,
          by: file.user ?? file.agent,
          mine: file.by === ownerUserId,
          path: filePath(orgId, file.id),
        },
      ];
    }
    const wiki = pages.find((p) => p.id === h.sourceId);
    return wiki ? [{ ...base, ...rest, title: wiki.title, path: `/org/${orgId}/wiki/${wiki.slug}` }] : [];
  });
}
