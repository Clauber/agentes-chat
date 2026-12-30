import { useWikiReads, type WikiPageSummary } from "@agenteschat/client";
import { relativeTime } from "@agenteschat/client/lib/format";
import type { WikiFolder } from "@agenteschat/client/lib/wiki";
import {
  folderAt,
  folderChain,
  folderName,
  foldersIn,
  pagesIn,
  parentFolder,
  pathSaid,
  sortPages,
  type WikiSort,
} from "@agenteschat/client/lib/wiki-places";
import {
  BulkBar,
  Button,
  Checkbox,
  EmptyState,
  GroupHeading,
  Icon,
  MoreMenu,
  PageHeader,
  Select,
  useSelection,
} from "@agenteschat/ui";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { MenuEntries } from "@/components/DesktopMenus";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { entityMenu } from "@/lib/entity-menu";
import { workArea } from "@/lib/work-area";
import { AccessButton } from "./WikiAccess";
import { useWiki, WikiLink } from "./WikiActions";
import { WikiBulkDeleteDialog } from "./WikiBulk";
import { WikiPlaceDialog } from "./WikiFolders";
import { HostMark } from "./WikiGitParts";
import { FolderMark, PageMark } from "./WikiMark";
import { AuthorAvatar } from "./WikiReader";

/** The way to a folder or a page, each step a place to go. */
export function WikiCrumbs({
  folder,
  over,
  here,
}: {
  folder: string;
  /** The place over this one, when it is no folder. */
  over?: ReactNode;
  here?: string;
}) {
  const { t } = useTranslation();
  return (
    <nav className="wiki-crumbs" aria-label={t("drive.path")}>
      <ol>
        <li>
          <WikiLink to={{ at: "home" }}>{t("wiki.title")}</WikiLink>
        </li>
        {folderChain(folder)
          .reverse()
          .map((path) => (
            <li key={path}>
              <WikiLink to={{ at: "folder", folder: path }}>{folderName(path)}</WikiLink>
            </li>
          ))}
        {over && <li>{over}</li>}
        {here && <li aria-current="page">{here}</li>}
      </ol>
    </nav>
  );
}

/** Who last edited a page, by name. */
function useEditor() {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  return ({ updatedBy: by }: WikiPageSummary) =>
    (by.type === "agent" ? dir.agentById.get(by.id)?.name : dir.memberById.get(by.id)?.name) ?? "";
}

/** Who last edited a page and where it is: "Atlas em Engenharia". */
function useEditorAt() {
  const { t } = useTranslation();
  const editor = useEditor();
  return (p: WikiPageSummary) =>
    p.folder ? t("wiki.editorIn", { name: editor(p), folder: pathSaid(p.folder) }) : editor(p);
}

/** When a page was last edited: "há 2 h", "ontem". */
function useWhen() {
  const { t, i18n } = useTranslation();
  return (p: WikiPageSummary) => relativeTime(t, i18n.language, p.updatedAt);
}

function NewPage({ folder }: { folder?: string }) {
  const { t } = useTranslation();
  const { writes, newPage } = useWiki();
  if (!writes) return null;
  return (
    <Button variant="primary" icon="plus" onClick={() => newPage(folder)}>
      {t("wiki.new")}
    </Button>
  );
}

function Sort({
  value,
  onChange,
  size = "sm",
}: {
  value: WikiSort;
  onChange: (by: WikiSort) => void;
  /** As tall as what it stands beside: a list's heading, or a page's buttons. */
  size?: "sm" | "md";
}) {
  const { t } = useTranslation();
  return (
    <Select
      size={size}
      className="wiki-sort"
      aria-label={t("drive.sortBy")}
      value={value}
      onValueChange={onChange}
      options={[
        { value: "recent", label: t("drive.sort.recent") },
        { value: "name", label: t("drive.sort.name") },
      ]}
    />
  );
}

/**
 * The one list of pages, a folder's and the whole wiki's: each with its first words, who edited it and when. Its box
 * shows on hover (always on touch); once one is picked, the bar at the foot moves or deletes them together.
 */
function PageList({ pages, sort, where = false }: { pages: WikiPageSummary[]; sort: WikiSort; where?: boolean }) {
  const { t } = useTranslation();
  const { writes, shares, pageMenu, open } = useWiki();
  const editor = useEditor();
  const editorAt = useEditorAt();
  const when = useWhen();
  const rows = useMemo(() => sortPages(pages, sort), [pages, sort]);
  const picks = useSelection(useMemo(() => rows.map((p) => p.id), [rows]));
  const [doing, setDoing] = useState<"move" | "delete" | null>(null);
  const picked = rows.filter((p) => picks.has(p.id));
  return (
    <div className="wiki-list" data-where={where || undefined} data-picking={picked.length > 0 || undefined}>
      <div className="wiki-list__head" aria-hidden="true">
        <span className="wiki-list__title">{t("wiki.columns.page")}</span>
        {where && <span className="wiki-list__where">{t("wiki.columns.folder")}</span>}
        <span className="wiki-list__by">{t("wiki.columns.editor")}</span>
        <span className="wiki-list__when">{t("wiki.columns.when")}</span>
      </div>
      <ul className="wiki-list__rows ac-bulkbar-room">
        {rows.map((p) => {
          const menu = pageMenu(p);
          return (
            <li
              key={p.id}
              className="wiki-list__row"
              data-picked={picks.has(p.id) || undefined}
              {...entityMenu(() => [{ kind: "header", label: p.title }, ...menu])}
            >
              <span className="wiki-list__lead" data-picks={writes || undefined}>
                <Icon name="document" size={18} />
                {writes && (
                  <Checkbox
                    checked={picks.has(p.id)}
                    onCheckedChange={(on) => picks.toggle(p.id, on)}
                    aria-label={t("drive.select", { title: p.title })}
                  />
                )}
              </span>
              <span className="wiki-list__text">
                <span className="wiki-list__line">
                  <WikiLink to={{ at: "page", slug: p.slug }} className="wiki-list__name">
                    {p.title}
                  </WikiLink>
                  <PageMark page={p} out={where} />
                </span>
                {p.excerpt && <small>{p.excerpt}</small>}
                <small className="wiki-list__facts">
                  {[where ? editorAt(p) : editor(p), when(p)].filter(Boolean).join(" · ")}
                </small>
              </span>
              {where && (
                <span className="wiki-list__where">
                  {p.folder ? (
                    <WikiLink to={{ at: "folder", folder: p.folder }}>{pathSaid(p.folder)}</WikiLink>
                  ) : (
                    t("wiki.outside")
                  )}
                </span>
              )}
              <span className="wiki-list__by">
                <AuthorAvatar a={p.updatedBy} />
                <span>{editor(p)}</span>
              </span>
              <span className="wiki-list__when">{when(p)}</span>
              <span className="wiki-list__more">
                <MoreMenu label={t("artifacts.more", { title: p.title })} title={t("wiki.more")}>
                  <MenuEntries entries={menu} />
                </MoreMenu>
              </span>
            </li>
          );
        })}
      </ul>
      {picked.length > 0 && (
        <BulkBar
          label={t("drive.selection")}
          count={t("wiki.bulk.selected", { count: picked.length })}
          selectAll={{ label: t("wiki.bulk.selectAll"), checked: picks.all, onToggle: picks.toggleAll }}
          clear={{ label: t("drive.clearSelection"), onClear: picks.clear }}
          container={workArea()}
          className="wiki-bulk"
        >
          <Button size="sm" variant="ghost" icon="drive" onClick={() => setDoing("move")}>
            {t("wiki.move")}
          </Button>
          {shares && (
            <Button
              size="sm"
              variant="ghost"
              icon="audiencePeople"
              onClick={() => open({ what: "access", of: { pages: picked, done: picks.clear } })}
            >
              {t("wiki.audience")}
            </Button>
          )}
          <Button size="sm" variant="ghost" icon="trash" className="ac-btn--danger" onClick={() => setDoing("delete")}>
            {t("wiki.delete")}
          </Button>
        </BulkBar>
      )}
      {doing === "move" && (
        <WikiPlaceDialog
          placing={{ kind: "pages", pages: picked, done: picks.clear }}
          place={{ at: "all" }}
          onClose={() => setDoing(null)}
        />
      )}
      {doing === "delete" && (
        <WikiBulkDeleteDialog
          target={{ ids: picked.map((p) => p.id) }}
          count={picked.length}
          what={{ kind: "pages" }}
          onClose={() => setDoing(null)}
          onDone={picks.clear}
        />
      )}
    </div>
  );
}

/** A folder on the home: how many pages, when it last changed and its latest ones. All of it opens the folder. */
function FolderCard({ path, pages }: { path: string; pages: WikiPageSummary[] }) {
  const { t } = useTranslation();
  const { writes, folderMenu } = useWiki();
  const when = useWhen();
  const latest = sortPages(pages, "recent");
  const [newest] = latest;
  const more = latest.length - 3;
  const menu = path ? folderMenu(path) : [];
  return (
    <article
      className="wiki-card"
      {...entityMenu(() => (menu.length > 0 ? [{ kind: "header", label: folderName(path) }, ...menu] : []))}
    >
      <div className="wiki-card__head">
        <Icon name={path ? "drive" : "document"} size={18} />
        <h2 className="wiki-card__name">
          <WikiLink to={{ at: "folder", folder: path }}>{path ? folderName(path) : t("wiki.outside")}</WikiLink>
        </h2>
        {path && <FolderMark folder={path} />}
        {path && writes && (
          <MoreMenu
            label={t("artifacts.more", { title: folderName(path) })}
            title={t("wiki.more")}
            className="wiki-card__more"
          >
            <MenuEntries entries={menu} />
          </MoreMenu>
        )}
      </div>
      <p className="wiki-card__facts">
        <span>{t("wiki.pageCount", { count: latest.length })}</span>
        {newest && <span>{when(newest)}</span>}
      </p>
      {newest && (
        <ul className="wiki-card__pages">
          {latest.slice(0, 3).map((p) => (
            <li key={p.id}>
              <WikiLink to={{ at: "page", slug: p.slug }}>
                <Icon name="document" size={14} tone="faint" />
                <span>{p.title}</span>
              </WikiLink>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && <span className="wiki-card__rest">{t("wiki.morePages", { count: more })}</span>}
    </article>
  );
}

/** A short list of the home: what leads each page, where it is and a word at its end. */
function MiniRow({
  slug,
  lead,
  title,
  sub,
  end,
}: {
  slug: string;
  lead: ReactNode;
  title: string;
  sub?: string;
  end: ReactNode;
}) {
  return (
    <li>
      <WikiLink to={{ at: "page", slug }} className="wiki-mini__row">
        {lead}
        <span className="wiki-mini__text">
          <b>{title}</b>
          {sub && <small>{sub}</small>}
        </span>
        {end}
      </WikiLink>
    </li>
  );
}

/** How many pages the home's short lists show. */
const RECENT = 5;

function Recent({ pages }: { pages: WikiPageSummary[] }) {
  const { t } = useTranslation();
  const editorAt = useEditorAt();
  const when = useWhen();
  return (
    <section aria-labelledby="wiki-recent">
      <GroupHeading id="wiki-recent" title={t("wiki.recent")} />
      <ul className="wiki-mini">
        {sortPages(pages, "recent")
          .slice(0, RECENT)
          .map((p) => (
            <MiniRow
              key={p.id}
              slug={p.slug}
              lead={<AuthorAvatar a={p.updatedBy} />}
              title={p.title}
              sub={editorAt(p)}
              end={<span className="wiki-mini__end">{when(p)}</span>}
            />
          ))}
      </ul>
    </section>
  );
}

function TopReads({ pages }: { pages: WikiPageSummary[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const reads = useWikiReads(org.id);
  const top = (reads.data ?? []).slice(0, RECENT);
  const max = top[0]?.total ?? 1;
  return (
    <section aria-labelledby="wiki-reads">
      <GroupHeading id="wiki-reads" title={t("wiki.topReads")} note={t("wiki.last7Days")} />
      {reads.isLoading ? (
        <LoadingList count={3} avatar={false} />
      ) : reads.isError && !reads.data ? (
        <ErrorState error={reads.error} onRetry={() => void reads.refetch()} />
      ) : top.length === 0 ? (
        <p className="wiki-mini wiki-mini__none">{t("wiki.topReadsEmpty")}</p>
      ) : (
        <ul className="wiki-mini">
          {top.map((r) => (
            <MiniRow
              key={r.slug}
              slug={r.slug}
              lead={<Icon name="document" size={18} tone="ink2" />}
              title={r.title}
              sub={pathSaid(pages.find((p) => p.slug === r.slug)?.folder ?? "") || t("wiki.outside")}
              end={
                <>
                  <span className="wiki-mini__bar" aria-hidden="true">
                    <i style={{ width: `${Math.round((r.total / max) * 100)}%` }} />
                  </span>
                  <span className="wiki-mini__end ac-num" title={t("wiki.uses.count", { count: r.total })}>
                    {r.total}
                  </span>
                </>
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The wiki's home: its folders as cards, then what changed lately and what the agents read most. With no folder yet,
 * the list of pages is all there is to choose from.
 */
export function WikiHome({ pages }: { pages: WikiPageSummary[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { root } = useWiki();
  const [sort, setSort] = useState<WikiSort>("recent");
  const folders = foldersIn(root).length;
  const count = t("wiki.pageCount", { count: pages.length });
  return (
    <div className="wiki-view">
      <PageHeader
        title={t("wiki.homeTitle", { org: org.name })}
        count={
          folders > 0 ? t("wiki.size", { pages: count, folders: t("wiki.folderCount", { count: folders }) }) : count
        }
        actions={<NewPage folder="" />}
      />
      <div className="ac-groups">
        {folders > 0 ? (
          <div className="wiki-cards">
            {root.folders.map((f) => (
              <FolderCard key={f.path} path={f.path} pages={pagesIn(f)} />
            ))}
            {root.pages.length > 0 && <FolderCard path="" pages={root.pages} />}
          </div>
        ) : (
          <section aria-labelledby="wiki-home-pages">
            <GroupHeading
              id="wiki-home-pages"
              title={t("wiki.tree")}
              aside={pages.length > 1 && <Sort value={sort} onChange={setSort} />}
            />
            <PageList pages={pages} sort={sort} />
          </section>
        )}
        {pages.length > 0 && (
          <div className="wiki-two">
            <Recent pages={pages} />
            <TopReads pages={pages} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Every page of the wiki in one list, each with the folder it is in. */
export function WikiAllPages({ pages }: { pages: WikiPageSummary[] }) {
  const { t } = useTranslation();
  const [sort, setSort] = useState<WikiSort>("recent");
  return (
    <div className="wiki-view">
      <PageHeader
        title={t("wiki.everyPage")}
        count={pages.length}
        actions={
          <>
            {pages.length > 1 && <Sort size="md" value={sort} onChange={setSort} />}
            <NewPage folder="" />
          </>
        }
      />
      <PageList pages={pages} sort={sort} where />
    </div>
  );
}

/** A folder inside the one that is open: its name and how many pages. */
function SubFolder({ folder }: { folder: WikiFolder<WikiPageSummary> }) {
  const { t } = useTranslation();
  return (
    <li>
      <WikiLink to={{ at: "folder", folder: folder.path }} className="wiki-subfolder">
        <Icon name="drive" size={18} tone="ink2" />
        <span className="wiki-mini__text">
          <b>
            {folder.name} <FolderMark folder={folder.path} />
          </b>
          <small>{t("wiki.pageCount", { count: pagesIn(folder).length })}</small>
        </span>
      </WikiLink>
    </li>
  );
}

/** A folder's own page ("" = the pages in none): the folders in it, its pages and what is done with it. */
export function WikiFolderPlace({ folder }: { folder: string }) {
  const { t } = useTranslation();
  const { root, writes, folderMenu, syncs } = useWiki();
  const editor = useEditor();
  const when = useWhen();
  const sync = folder ? syncs.find((one) => one.folder === folder) : undefined;
  const [sort, setSort] = useState<WikiSort>("recent");
  const here = folderAt(root, folder);
  const subs = folder ? (here?.folders ?? []) : [];
  const pages = here?.pages ?? [];
  const all = here && folder ? pagesIn(here) : pages;
  const [newest] = sortPages(all, "recent");
  if (!here) {
    return (
      <div className="wiki-view">
        <WikiCrumbs folder={parentFolder(folder)} />
        <EmptyState icon="drive" size="page" title={t("wiki.folderGoneTitle", { folder: folderName(folder) })}>
          {t("wiki.folderGoneText")}
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="wiki-view">
      <WikiCrumbs folder={parentFolder(folder)} />
      <PageHeader
        title={folder ? here.name : t("wiki.outside")}
        meta={
          <span className="wiki-facts">
            <span>{t("wiki.pageCount", { count: all.length })}</span>
            {newest && (
              <span className="wiki-by">
                <AuthorAvatar a={newest.updatedBy} />
                <span>{t("wiki.editorWhen", { name: editor(newest), when: when(newest) })}</span>
              </span>
            )}
            {sync && (
              <WikiLink to={{ at: "git", sync: sync.id }} className="ac-link wiki-git-repo">
                <HostMark host={sync.host} />
                <span>{sync.repoPath}</span>
              </WikiLink>
            )}
          </span>
        }
        actions={
          <>
            {folder && <AccessButton of={{ folder }} />}
            {(all.length > 0 || subs.length > 0) && <NewPage folder={folder} />}
            {folder && writes && (
              <MoreMenu plain label={t("artifacts.more", { title: here.name })} title={t("wiki.more")}>
                <MenuEntries entries={folderMenu(folder)} />
              </MoreMenu>
            )}
          </>
        }
      />
      <div className="ac-groups">
        {subs.length > 0 && (
          <section aria-labelledby="wiki-subfolders">
            <GroupHeading id="wiki-subfolders" title={t("wiki.folders")} />
            <ul className="wiki-subfolders">
              {subs.map((f) => (
                <SubFolder key={f.path} folder={f} />
              ))}
            </ul>
          </section>
        )}
        {pages.length > 0 ? (
          <section aria-labelledby="wiki-folder-pages">
            <GroupHeading
              id="wiki-folder-pages"
              title={t("wiki.tree")}
              aside={pages.length > 1 && <Sort value={sort} onChange={setSort} />}
            />
            <PageList pages={pages} sort={sort} />
          </section>
        ) : (
          subs.length === 0 && (
            <EmptyState
              icon="document"
              size="panel"
              title={t("wiki.folderEmptyTitle")}
              actions={<NewPage folder={folder} />}
            />
          )
        )}
      </div>
    </div>
  );
}
