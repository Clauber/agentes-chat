import { and, type Database, eq, inArray, isNotNull, isNull, ne, or, schema, sql } from "@agenteschat/db";
import { ValidationError } from "./errors";
import { cleanFolder, WIKI_LIMITS } from "./wiki";
import { readWikiGitNote, type WikiGitNote, wikiGitTags, wikiGitTitle, writeWikiGitNote } from "./wiki-git-format";
import { type WikiGitLinks, type WikiGitLinkTarget, wikiGitLinks } from "./wiki-git-links";
import { mergeWikiText } from "./wiki-git-merge";
import { folderAsIn, safeWikiPath, wikiGitPathOf } from "./wiki-git-paths";
import { checkNote, type GitNote, type GitSnapshot, MAX_NOTES, MAX_TOTAL_BYTES } from "./wiki-git-repository";
import { fromSync, insideSync, type WikiGitScope, wikiGitScope } from "./wiki-git-scope";
import { wikiSlug } from "./wiki-links";

const { wikiPages: pages, wikiFolders, wikiGitSyncs: syncs, wikiGitSyncFiles: files } = schema;
export type WikiGitMapping = typeof files.$inferSelect;
type Sync = typeof syncs.$inferSelect;

const PAGE = {
  id: pages.id,
  title: pages.title,
  folder: pages.folder,
  tags: pages.tags,
  body: pages.body,
  slug: pages.slug,
  aliases: pages.aliases,
  version: pages.version,
  updatedByType: pages.updatedByType,
  updatedById: pages.updatedById,
};
export type WikiGitPage = Pick<typeof pages.$inferSelect, keyof typeof PAGE>;

/** A page kept on both sides, with what each says now. */
interface Pair {
  page: WikiGitPage;
  path: string;
  prior?: WikiGitMapping;
  remote?: GitNote;
  note?: WikiGitNote;
}

/** What a page becomes: only what is there changes. */
export interface WikiGitEdit {
  page: WikiGitPage;
  path: string;
  title?: string;
  tags?: string[];
  body?: string;
}

/**
 * What a sync would do, with nothing done yet: a run applies it, and a preview only counts it (ADR 0319, addendum of
 * 2026-12-28).
 */
export interface WikiGitPlan {
  /** Pages whose file has a new title that changes their address too: done first, since other pages link to it. */
  renames: { page: WikiGitPage; path: string; title: string }[];
  edits: WikiGitEdit[];
  imports: { path: string; remote: GitNote; title: string; folder: string; tags: string[]; body: string }[];
  /** Pages and files that say the same. */
  settled: { page: WikiGitPage; path: string; remote: GitNote; prior?: WikiGitMapping }[];
  /** Different on both sides: someone chooses. With no `remote`, the file is gone. */
  conflicts: { page: WikiGitPage; path: string; remote?: GitNote; prior?: WikiGitMapping; known: boolean }[];
  outgoing: WikiGitOutgoing[];
  /** Files of pages that another sync carries now and has already sent: they go out of this repository. */
  leaving: { path: string; pageId: string }[];
  scope: WikiGitScope;
}
export interface WikiGitOutgoing {
  page: WikiGitPage;
  path: string;
  /** The whole file. */
  text: string;
  /** What the file says now, when there is one. */
  remote?: GitNote;
  prior?: WikiGitMapping;
}

const tooLarge = () => new ValidationError("The wiki or repository is too large to sync", "wiki.git_too_large");
const nameKey = (title: string) => wikiGitPathOf({ title, folder: "" });

/** What a file's path says of its page. */
export function pageName(path: string) {
  const parts = path.split("/");
  const leaf = parts.pop() ?? path;
  const raw = leaf
    .replace(/\.(md|markdown)$/i, "")
    .replace(/[-_[\]|#]+/g, " ")
    .trim();
  // Wiki slugs need at least one Latin letter or digit. Retain the exact Git path in the mapping.
  const title = wikiSlug(raw) ? raw : `Note ${raw}`.trim();
  const folder = cleanFolder(parts.join("/"));
  return { title: title.slice(0, WIKI_LIMITS.title), folder };
}

/** A file's title: its header's, its first heading when that is its name written out (`plantao.md`, "# Plantão"), its name. */
function titleOf(note: WikiGitNote, name: string) {
  const first = /^#[ \t](.+)/.exec(note.body.trimStart())?.[1] ?? "";
  const heading = note.title ? null : wikiGitTitle(first.replace(/[*`]/g, ""));
  return note.title ?? (heading && nameKey(heading) === nameKey(name) ? heading : name);
}

async function pagesOf(db: Database, scope: WikiGitScope): Promise<WikiGitPage[]> {
  const [size] = await db
    .select({
      notes: sql<number>`count(*)::integer`,
      bytes: sql<number>`coalesce(sum(octet_length(${pages.body})), 0)`,
    })
    .from(pages)
    .where(scope.pages);
  if (!size || size.notes > MAX_NOTES || Number(size.bytes) > MAX_TOTAL_BYTES) throw tooLarge();
  const rows = await db
    .select(PAGE)
    .from(pages)
    .where(scope.pages)
    .orderBy(pages.createdAt, pages.id)
    .limit(MAX_NOTES + 1);
  if (rows.length > MAX_NOTES) throw tooLarge();
  return rows;
}

/** The folders a file may land in, from the sync's own down: with its pages, made with none yet, or another sync's. */
async function foldersOf(
  db: Database,
  sync: Pick<Sync, "orgId" | "folder"> & { id?: string },
  scope: WikiGitScope,
  active: WikiGitPage[],
) {
  const made = await db
    .select({ folder: wikiFolders.folder })
    .from(wikiFolders)
    .where(eq(wikiFolders.orgId, sync.orgId));
  return [
    ...active,
    ...made.filter(
      ({ folder }) =>
        (!sync.folder || folder.startsWith(`${sync.folder}/`)) &&
        (scope.takes(folder) || scope.ownerOf(folder) !== (sync.id ?? null)),
    ),
  ].map(({ folder }) => insideSync(folder, sync));
}

const withoutLeadingLines = (text: string) => text.replace(/^(?:\r?\n)+/, "");

/** A new title and the tags of a page and its file: each side's changes since `base`, the wiki's word where both did. */
function fieldsOf({ page, path, note }: Pair, base: WikiGitNote | null) {
  if (!note) return { title: page.title, tags: page.tags };
  // A file with no title has its name for one, however the page writes it.
  const before = base && (base.title ?? (nameKey(pageName(path).title) === nameKey(page.title) ? page.title : null));
  const title = note.title && note.title !== base?.title && page.title === before ? note.title : page.title;
  const had = base?.tags ?? [];
  const has = note.tags ?? [];
  const kept = page.tags.filter((tag) => has.includes(tag) || !had.includes(tag));
  return { title, tags: wikiGitTags([...kept, ...has.filter((tag) => !had.includes(tag))]) };
}

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((tag) => b.includes(tag));

/** What a file's header has to say, null for each part it already says or doesn't need to. */
function headerFor(page: { title: string; tags: string[] }, path: string, note: WikiGitNote | undefined, body: string) {
  const tags = sameTags(note?.tags ?? [], page.tags) ? null : page.tags;
  const name = pageName(path).title;
  if (note?.title) return { title: note.title === page.title ? null : page.title, tags };
  // A file someone else wrote keeps its plain text while its name still says the title. A text that opens like a
  // header needs one above it, or it would be read as the file's.
  const differs = note && !tags ? nameKey(name) !== nameKey(page.title) : name !== page.title;
  return { title: differs || (!note?.header && readWikiGitNote(body).header) ? page.title : null, tags };
}

/** The first free address for a page that isn't there yet, as `createWikiPage` finds it. */
function freeSlug(title: string, taken: Set<string>) {
  const wanted = wikiSlug(title);
  let slug = wanted;
  for (let n = 2; taken.has(slug); n++) slug = `${wanted.slice(0, 76)}-${n}`;
  taken.add(slug);
  return slug;
}

/** Compares the wiki with the repository. Pages the sync may not carry are never read, nor their texts. */
export async function planWikiGit(
  db: Database,
  sync: Pick<Sync, "orgId" | "directory" | "folder" | "sharesLimited"> & { id?: string },
  repo: Pick<GitSnapshot, "files">,
  /** Another branch or folder is a first meeting: nothing is known to be common, and no text stands for the other. */
  elsewhere = false,
): Promise<WikiGitPlan> {
  const { orgId } = sync;
  const scope = await wikiGitScope(db, sync);
  const active = await pagesOf(db, scope);
  const byPage = new Map(active.map((page) => [page.id, page]));
  const live = await db
    .select({ slug: pages.slug })
    .from(pages)
    .where(and(eq(pages.orgId, orgId), isNull(pages.deletedAt)));
  const taken = new Set(live.map(({ slug }) => slug));
  // Keep the paths of trashed and limited pages reserved. Never read their saved content or republish them.
  const mine = and(eq(files.orgId, orgId), sync.id ? eq(files.syncId, sync.id) : sql`false`);
  const reserved = await db.select({ path: files.filePath, pageId: files.pageId }).from(files).where(mine);
  const used = new Set(reserved.map((row) => row.path));
  const bound = new Set(reserved.map((row) => row.pageId));
  const tracked = await db
    .select({ file: files })
    .from(files)
    .innerJoin(pages, and(eq(pages.id, files.pageId), scope.pages))
    .where(mine);

  const notes = new Map([...repo.files].map(([path, { body }]) => [path, readWikiGitNote(body)]));
  const pairs: Pair[] = [];
  const pair = (page: WikiGitPage, path: string, prior?: WikiGitMapping) =>
    pairs.push({ page, path, prior, remote: repo.files.get(path), note: notes.get(path) });
  for (const { file } of tracked) {
    const page = file.pageId && byPage.get(file.pageId);
    if (page) pair(page, file.filePath, elsewhere ? { ...file, ...FORGOTTEN } : file);
  }

  const inRepository = folderAsIn([...repo.files.keys()].map((path) => path.split("/").slice(0, -1).join("/")));
  const inWiki = folderAsIn(await foldersOf(db, sync, scope, active));
  // Match an existing page only once, including when one side uses spaces, case or the .markdown extension.
  const candidates = new Map<string, WikiGitPage[]>();
  for (const page of active) {
    if (bound.has(page.id)) continue;
    const path = wikiGitPathOf({ title: page.title, folder: inRepository(insideSync(page.folder, sync)) });
    const group = candidates.get(path) ?? [];
    group.push(page);
    candidates.set(path, group);
  }
  const arriving: { path: string; remote: GitNote; note: WikiGitNote; title: string; folder: string; slug: string }[] =
    [];
  for (const [path, remote] of repo.files) {
    if (used.has(path)) continue;
    used.add(path);
    const note = notes.get(path) ?? readWikiGitNote(remote.body);
    const name = pageName(path);
    const title = titleOf(note, name.title);
    const group = [name.title, title]
      .map((title) => candidates.get(wikiGitPathOf({ title, folder: inRepository(name.folder) })))
      .find((group) => group?.length);
    const match = group?.find((page) => page.body === note.body) ?? group?.[0];
    if (match && group) {
      group.splice(group.indexOf(match), 1);
      pair(match, path);
      continue;
    }
    const folder = cleanFolder(fromSync(inWiki(name.folder), sync));
    if (scope.takes(folder)) arriving.push({ path, remote, note, title, folder, slug: freeSlug(title, taken) });
  }
  for (const [candidate, group] of candidates) {
    let suffix = 2;
    for (const page of group) {
      let path = candidate;
      while (used.has(path)) path = `${candidate.slice(0, -3)}-${suffix++}.md`;
      if (!safeWikiPath(path)) throw new ValidationError("Invalid wiki file path", "wiki.git_invalid_path");
      used.add(path);
      pair(page, path);
    }
  }

  const plan: WikiGitPlan = {
    renames: [],
    edits: [],
    imports: [],
    settled: [],
    conflicts: [],
    outgoing: [],
    leaving: elsewhere || !sync.id ? [] : await leavingFiles(db, { orgId, id: sync.id }, scope, repo),
    scope,
  };
  const targets: WikiGitLinkTarget[] = [];
  const work = pairs.map((item) => {
    const { page, path, prior, note } = item;
    // A file that comes back after a page was kept without it is met again for the first time.
    const met = prior && prior.conflictKind !== "restore" ? prior : undefined;
    const common = met ? readWikiGitNote((met.conflictAt ? met.conflictBase : met.commonBody) ?? "") : null;
    // Before the header was read apart, a page kept it in its text, and its title and tags said nothing of it.
    const whole = met?.pageVersion === null;
    const said = fieldsOf(item, whole && common ? { ...common, title: null, tags: null } : common);
    let slug = page.slug;
    if (said.title !== page.title && wikiSlug(said.title) !== slug) {
      // Two pages never share an address: this one keeps its title, and the file takes it back.
      if (taken.has(wikiSlug(said.title))) said.title = page.title;
      else {
        slug = freeSlug(said.title, taken);
        plan.renames.push({ page, path, title: said.title });
      }
    }
    targets.push({ path, title: said.title, slug, aliases: [...page.aliases, ...(note?.aliases ?? [])] });
    return { ...item, met, common, whole, said };
  });
  for (const { path, title, slug, note } of arriving) targets.push({ path, title, slug, aliases: note.aliases });
  const traveling = new Set(targets.map(({ slug }) => slug));
  const links = wikiGitLinks(
    targets,
    [...taken].filter((slug) => !traveling.has(slug)),
    sync.directory,
  );

  let bytes = 0;
  for (const item of work) bytes += compare(plan, links, item);
  for (const { path, remote, note, title, folder } of arriving) {
    const body = links.write(links.read(note.body, path, "file"), path, "wiki");
    plan.imports.push({ path, remote, title, folder, tags: note.tags ?? [], body });
    bytes += checkNote(body);
  }
  if (active.length + plan.imports.length > MAX_NOTES || bytes > MAX_TOTAL_BYTES) throw tooLarge();
  return plan;
}

/**
 * Files of pages that went elsewhere. One that another sync is to send leaves only once that repository has it. One
 * that was moved to where nobody sends it leaves now: whoever reads this repository has no business with it any more.
 * Each leaves only as this sync left it: a text changed in Git since is nobody's to delete.
 */
async function leavingFiles(
  db: Database,
  sync: { orgId: string; id: string },
  scope: WikiGitScope,
  repo: Pick<GitSnapshot, "files">,
) {
  const moved = await db
    .select({
      path: files.filePath,
      sha: files.blobSha,
      pageId: pages.id,
      folder: pages.folder,
      movedAt: files.movedAt,
    })
    .from(files)
    .innerJoin(pages, and(eq(pages.id, files.pageId), isNull(pages.deletedAt), sql`not (${scope.shown})`))
    .where(
      and(
        eq(files.orgId, sync.orgId),
        eq(files.syncId, sync.id),
        isNull(files.conflictAt),
        isNotNull(files.blobSha),
        or(isNotNull(files.movedAt), sql`not (${scope.around})`),
      ),
    );
  if (!moved.length) return [];
  const sent = await db
    .select({ pageId: files.pageId, syncId: files.syncId })
    .from(files)
    .where(
      and(
        eq(files.orgId, sync.orgId),
        ne(files.syncId, sync.id),
        isNotNull(files.blobSha),
        inArray(
          files.pageId,
          moved.map(({ pageId }) => pageId),
        ),
      ),
    );
  const there = new Set(sent.map(({ pageId, syncId }) => `${pageId}:${syncId}`));
  const arrived = ({ pageId, folder }: (typeof moved)[number]) => there.has(`${pageId}:${scope.ownerOf(folder)}`);
  const expected = await sentElsewhere(
    db,
    sync,
    moved.filter((page) => page.movedAt && !arrived(page)).map((page) => ({ ...page, by: scope.ownerOf(page.folder) })),
  );
  return moved.flatMap((page) => {
    const { path, sha, pageId, movedAt } = page;
    const leaves = arrived(page) || (movedAt && !expected.has(pageId));
    return leaves && (repo.files.get(path)?.sha ?? sha) === sha ? [{ path, pageId }] : [];
  });
}

/** Of these pages, the ones another sync, `by`, carries: its repository will have them. */
async function sentElsewhere(
  db: Database,
  sync: { orgId: string; id: string },
  moved: { pageId: string; by: string | null }[],
) {
  const expected = new Set<string>();
  const owners = new Set(moved.flatMap(({ by }) => (by && by !== sync.id ? [by] : [])));
  if (!owners.size) return expected;
  const others = await db
    .select()
    .from(syncs)
    .where(and(eq(syncs.orgId, sync.orgId), inArray(syncs.id, [...owners])));
  for (const other of others) {
    const { pages: carried } = await wikiGitScope(db, other);
    const ids = moved.flatMap(({ pageId, by }) => (by === other.id ? [pageId] : []));
    const rows = await db
      .select({ id: pages.id })
      .from(pages)
      .where(and(carried, inArray(pages.id, ids)));
    for (const { id } of rows) expected.add(id);
  }
  return expected;
}

/** How links read between the pages a sync carries now and their files, for the two versions of one page. */
export async function syncedLinks(
  db: Database,
  sync: Pick<Sync, "id" | "orgId" | "directory" | "folder" | "sharesLimited">,
) {
  const scope = await wikiGitScope(db, sync);
  const live = await db
    .select({ id: pages.id, slug: pages.slug, title: pages.title, aliases: pages.aliases })
    .from(pages)
    .where(and(eq(pages.orgId, sync.orgId), isNull(pages.deletedAt)));
  const paths = await db
    .select({ id: files.pageId, path: files.filePath })
    .from(files)
    .innerJoin(pages, and(eq(pages.id, files.pageId), scope.pages))
    .where(and(eq(files.orgId, sync.orgId), eq(files.syncId, sync.id)));
  const pathOf = new Map(paths.map(({ id, path }) => [id, path]));
  return wikiGitLinks(
    live.flatMap(({ id, ...page }) => {
      const path = pathOf.get(id);
      return path ? [{ ...page, path }] : [];
    }),
    live.filter(({ id }) => !pathOf.has(id)).map(({ slug }) => slug),
    sync.directory,
  );
}

/** What a mapping knows after the wiki goes to another branch or folder: only which file is the page's. */
export const FORGOTTEN = {
  conflictKind: "restore",
  conflictAt: null,
  conflictRemote: null,
  conflictBase: null,
  conflictBy: null,
  commonBody: "",
  blobSha: null,
  pageVersion: 0,
} as const;

/** One page beside its file: where it goes in the plan, and how many bytes its text will have. */
function compare(
  plan: WikiGitPlan,
  links: WikiGitLinks,
  item: Pair & {
    met?: WikiGitMapping;
    common: WikiGitNote | null;
    whole: boolean;
    said: { title: string; tags: string[] };
  },
) {
  const { page, path, prior, met, remote, note, common, whole, said } = item;
  const size = checkNote(page.body);
  if (!remote || !note) {
    // The only way to recreate a missing file is to explicitly keep the wiki version in review.
    if (met) {
      const known = met.conflictKind === "deleted" && !!met.conflictAt;
      plan.conflicts.push({ page, path, prior, known });
    } else {
      const text = links.write(links.read(page.body, path, "wiki"), path, "file");
      plan.outgoing.push({
        page,
        path,
        prior,
        text: writeWikiGitNote(null, headerFor(page, path, undefined, page.body), text),
      });
    }
    return size;
  }
  if (met && !met.conflictAt && met.blobSha === remote.sha && met.pageVersion === page.version) return size;

  const written = whole ? readWikiGitNote(page.body) : null;
  const kept = written?.header && common?.header ? written : null;
  const side = whole ? "file" : "wiki";
  const mine = withoutLeadingLines(links.read(kept?.body ?? page.body, path, side));
  const theirs = withoutLeadingLines(links.read(note.body, path, "file"));
  const base =
    met && !met.conflictAt && common ? withoutLeadingLines(links.read(common.body, path, "file")) : undefined;
  const merged = base === undefined ? (mine === theirs ? mine : null) : mergeWikiText(base, mine, theirs);

  let body = page.body;
  if (merged !== null && merged !== mine) body = links.write(merged, path, "wiki", page.body);
  else if (whole) {
    const clean = links.write(mine, path, "wiki");
    if (clean !== withoutLeadingLines(page.body)) body = clean;
  }
  const edit: WikiGitEdit = {
    page,
    path,
    ...(said.title !== page.title ? { title: said.title } : {}),
    ...(sameTags(said.tags, page.tags) ? {} : { tags: said.tags }),
    ...(body !== page.body ? { body } : {}),
  };
  if (Object.keys(edit).length > 2) plan.edits.push(edit);

  if (merged === null) {
    const known = !!met?.conflictAt && met.conflictKind === "content" && met.conflictRemote === remote.body;
    plan.conflicts.push({ page, path, remote, prior, known });
    return size;
  }
  // The wiki's hand on the header while it was still in the page, unless the file's changed since.
  const header = kept && note.header === common?.header ? kept.header : note.header;
  const text = writeWikiGitNote(
    header,
    headerFor(said, path, header === note.header ? note : readWikiGitNote(header ?? ""), body),
    merged === theirs ? note.body : links.write(merged, path, "file", note.body),
  );
  if (text === remote.body) plan.settled.push({ page, path, remote, prior });
  else plan.outgoing.push({ page, path, text, remote, prior });
  return body === page.body ? size : checkNote(body);
}
