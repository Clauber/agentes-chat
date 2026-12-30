import type { WikiPageSummary } from "@agenteschat/client";
import { useWikiTrash } from "@agenteschat/client";
import { helpUrl } from "@agenteschat/client/lib/server";
import { isImportedPage, type WikiFolder } from "@agenteschat/client/lib/wiki";
import {
  folderAt,
  folderChain,
  pagesIn,
  pathSaid,
  searchFolders,
  searchWiki,
} from "@agenteschat/client/lib/wiki-places";
import { Button, cx, Icon, type IconName, MenuItem, MenuSeparator, MoreMenu, SearchField } from "@agenteschat/ui";
import { type CSSProperties, Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MenuEntries } from "@/components/DesktopMenus";
import { LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { entityMenu } from "@/lib/entity-menu";
import { useWiki, WikiLink, type WikiPlace } from "./WikiActions";
import { WikiGitSyncStatus } from "./WikiGitSync";
import { FolderMark, PageMark } from "./WikiMark";
import { PageOutline } from "./WikiReader";

/** Imported in the last day and not edited since: marked "novo" in the tree. */
const isFresh = (p: WikiPageSummary) =>
  isImportedPage(p.sourceType) && (p.version ?? 1) === 1 && Date.now() - Date.parse(p.updatedAt) < 86_400_000;

/** How deep a row is, for its indent. */
const depthOf = (depth: number) => ({ "--depth": depth }) as CSSProperties;

/** One row that opens a place: its icon, its name (in a search, where it is under it) and what ends it. */
function Row({
  to,
  on,
  icon,
  sub,
  depth,
  end,
  children,
  ...rest
}: {
  to: WikiPlace;
  on: boolean;
  icon: IconName;
  sub?: string;
  /** In a folder, how deep: under its name, past its arrow. */
  depth?: number;
  end?: ReactNode;
  children: ReactNode;
} & Partial<ReturnType<typeof entityMenu>>) {
  return (
    <WikiLink
      to={to}
      className="wiki-tree__row"
      data-on={on || undefined}
      data-inside={depth === undefined ? undefined : ""}
      style={depth === undefined ? undefined : depthOf(depth)}
      {...rest}
    >
      <Icon name={icon} size={14} tone="faint" />
      <span className="wiki-tree__t">
        {children}
        {sub && <small>{sub}</small>}
      </span>
      {end}
    </WikiLink>
  );
}

function PageRow({ page, ...row }: { page: WikiPageSummary; on: boolean; sub?: string; depth?: number }) {
  const { t } = useTranslation();
  const { pageMenu } = useWiki();
  return (
    <Row
      to={{ at: "page", slug: page.slug }}
      icon="document"
      end={
        <>
          {isFresh(page) && <span className="wiki-tree__new">{t("wiki.fresh")}</span>}
          <PageMark page={page} />
        </>
      }
      {...row}
      {...entityMenu(() => [{ kind: "header", label: page.title }, ...pageMenu(page)])}
    >
      {page.title}
    </Row>
  );
}

/**
 * The wiki's list: a search over pages and folders, the wiki's places, the pinned pages and the folders with what is
 * in them. A folder's name opens its page, its arrow only folds it here; folders start folded, but for the way down to
 * where one is, and one that was opened stays open. The Git sync and the trash stay in sight at its foot.
 */
export function WikiTree({
  pages,
  loading,
  place,
  outline,
  open,
  query,
  onQuery,
  onImport,
  onConnect,
}: {
  pages: WikiPageSummary[];
  loading: boolean;
  place: WikiPlace;
  /** The open page's headings, under its row. */
  outline: { level: number; text: string; id: string }[];
  /** Over the page, in a narrow window. */
  open: boolean;
  query: string;
  onQuery: (query: string) => void;
  onImport: () => void;
  /** Connecting it to Git, for whoever may. */
  onConnect?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { writes, shares, root, newPage, open: act } = useWiki();
  const trashed = useWikiTrash(org.id, writes).data?.length ?? 0;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const scroller = useRef<HTMLDivElement>(null);
  const current = place.at === "page" ? pages.find((p) => p.slug === place.slug) : undefined;
  const folder = place.at === "folder" ? place.folder : (current?.folder ?? "");
  const here = place.at === "folder" ? `folder:${place.folder}` : (current?.slug ?? place.at);

  // The way down to where one is opens by itself; nothing is folded for it.
  useEffect(() => {
    const way = folderChain(folder);
    if (way.length > 0) setOpened((was) => (way.every((f) => was.has(f)) ? was : new Set([...was, ...way])));
  }, [folder]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the place changes, once its row is drawn
  useEffect(() => {
    scroller.current?.querySelector("[data-on]")?.scrollIntoView?.({ block: "nearest" });
  }, [here, opened]);
  const fold = (path: string) =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const searching = query.trim() !== "";
  const found = useMemo(() => searchWiki(pages, query), [pages, query]);
  const places = useMemo(() => searchFolders(root, query), [root, query]);
  const pinned = pages.filter((p) => p.pinned);
  const has = (path: string) => folderAt(root, path) !== undefined;
  const isHere = (p: WikiPageSummary) => p.slug === current?.slug;

  const pageRows = (list: WikiPageSummary[], depth: number) =>
    list.map((p) => (
      <Fragment key={p.slug}>
        <PageRow page={p} on={isHere(p)} depth={depth} />
        {isHere(p) && outline.length > 0 && (
          <div className="wiki-tree__outline" style={depthOf(depth)}>
            <PageOutline items={outline} />
          </div>
        )}
      </Fragment>
    ));
  const folderRows = (list: WikiFolder<WikiPageSummary>[], depth: number): ReactNode =>
    list.map((f) => (
      <Fragment key={f.path}>
        <FolderRow
          folder={f}
          depth={depth}
          on={place.at === "folder" && place.folder === f.path}
          open={opened.has(f.path)}
          onFold={() => fold(f.path)}
        />
        {opened.has(f.path) && (
          <>
            {folderRows(f.folders, depth + 1)}
            {pageRows(f.pages, depth + 1)}
          </>
        )}
      </Fragment>
    ));

  return (
    <aside className="wiki-tree" data-open={open || undefined} aria-label={t("wiki.nav")}>
      <div className="wiki-tree__head">
        <b>{t("wiki.title")}</b>
        {writes && (
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="plus"
            aria-label={t("wiki.new")}
            title={`${t("wiki.new")} (N)`}
            onClick={() => newPage()}
          />
        )}
        {/* The list's own "…", named apart from the open page's: "Mais ações: Wiki". */}
        <MoreMenu label={t("artifacts.more", { title: t("wiki.title") })} title={t("wiki.more")}>
          {writes && (
            <>
              <MenuItem
                icon="drive"
                onSelect={() => act({ what: "place", placing: { kind: "new", parent: has(folder) ? folder : "" } })}
              >
                {t("wiki.newFolder")}
              </MenuItem>
              <MenuItem icon="upload" onSelect={onImport}>
                {t("wiki.import.cta")}
              </MenuItem>
              {shares && (
                <MenuItem icon="audiencePeople" onSelect={() => act({ what: "access", of: { folder: "" } })}>
                  {t("wiki.audienceRootTitle")}
                </MenuItem>
              )}
              <MenuSeparator />
            </>
          )}
          <MenuItem icon="book" onSelect={() => window.open(helpUrl("wiki", i18n.language), "_blank", "noopener")}>
            {t("wiki.how")}
          </MenuItem>
        </MoreMenu>
      </div>
      <SearchField
        size="sm"
        className="wiki-tree__search"
        aria-label={t("wiki.search")}
        placeholder={t("wiki.searchPlaceholder")}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onClear={() => onQuery("")}
        clearLabel={t("filters.clearSearch")}
      />
      <div className="wiki-tree__scroll" ref={scroller} data-scroll-restoration-id="wiki-tree">
        {searching ? (
          <nav className="wiki-tree__list" aria-label={t("wiki.tree")}>
            <span className="wiki-tree__label" role="status">
              {t("wiki.results", { count: places.length + found.length })}
            </span>
            {places.map((f) => (
              <Row
                key={f.path}
                to={{ at: "folder", folder: f.path }}
                on={place.at === "folder" && place.folder === f.path}
                icon="drive"
                sub={pathSaid(f.path) === f.name ? undefined : pathSaid(f.path)}
              >
                {f.name}
              </Row>
            ))}
            {found.map((p) => (
              <PageRow key={p.slug} page={p} on={isHere(p)} sub={pathSaid(p.folder) || t("wiki.outside")} />
            ))}
          </nav>
        ) : (
          <>
            <div className="wiki-tree__list">
              <Row to={{ at: "home" }} on={place.at === "home"} icon="home">
                {t("wiki.home")}
              </Row>
              {pages.length > 0 && (
                <Row to={{ at: "all" }} on={place.at === "all"} icon="list">
                  {t("wiki.everyPage")}
                </Row>
              )}
              <Row to={{ at: "graph" }} on={place.at === "graph"} icon="diagram">
                {t("wiki.graph")}
              </Row>
            </div>
            {pinned.length > 0 && (
              <section className="wiki-tree__list" aria-label={t("wiki.pinnedPages")}>
                <h2 className="wiki-tree__label">{t("wiki.pinnedPages")}</h2>
                {pinned.map((p) => (
                  <Row key={p.slug} to={{ at: "page", slug: p.slug }} on={false} icon="pin">
                    {p.title}
                  </Row>
                ))}
              </section>
            )}
            {/* An empty wiki has no list to show: its page says so and how to start. */}
            {(loading || pages.length > 0 || root.folders.length > 0) && (
              <nav className="wiki-tree__list" aria-label={t("wiki.tree")}>
                <span className="wiki-tree__label">{t("wiki.folders")}</span>
                {loading ? (
                  <LoadingList count={5} avatar={false} />
                ) : (
                  <>
                    {folderRows(root.folders, 0)}
                    {pageRows(root.pages, 0)}
                  </>
                )}
              </nav>
            )}
          </>
        )}
      </div>
      {writes && (
        <div className="wiki-tree__foot">
          {onConnect && <WikiGitSyncStatus on={place.at === "git"} onConnect={onConnect} />}
          <Row
            to={{ at: "trash" }}
            on={place.at === "trash"}
            icon="trash"
            end={trashed > 0 && <span className="wiki-tree__n ac-num">{trashed}</span>}
          >
            {t("wiki.trash.title")}
          </Row>
        </div>
      )}
    </aside>
  );
}

function FolderRow({
  folder,
  depth,
  on,
  open,
  onFold,
}: {
  folder: WikiFolder<WikiPageSummary>;
  depth: number;
  on: boolean;
  open: boolean;
  onFold: () => void;
}) {
  const { t } = useTranslation();
  const { writes, newPage, folderMenu } = useWiki();
  const menu = folderMenu(folder.path);
  // Open or not, there is nothing in it: with a chevron, the pages listed after it read as its own.
  const empty = folder.pages.length + folder.folders.length === 0;
  return (
    <div
      className={cx("wiki-tree__folder", writes && "wiki-tree__folder--acts")}
      data-on={on || undefined}
      style={depthOf(depth)}
      {...entityMenu(() => [{ kind: "header", label: folder.name }, ...menu])}
    >
      {empty ? (
        <span className="wiki-tree__fold wiki-tree__fold--empty" />
      ) : (
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="chevronRight"
          className="wiki-tree__fold"
          aria-expanded={open}
          aria-label={t("wiki.folderInside", { folder: folder.name })}
          onClick={onFold}
        />
      )}
      <WikiLink to={{ at: "folder", folder: folder.path }} className="wiki-tree__name">
        <Icon name="drive" size={14} tone="faint" />
        <span className="wiki-tree__t">{folder.name}</span>
        <FolderMark folder={folder.path} />
      </WikiLink>
      <span className="wiki-tree__n ac-num">{pagesIn(folder).length}</span>
      {writes && (
        <span className="wiki-tree__acts">
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            icon="plus"
            className="wiki-tree__act"
            aria-label={t("wiki.newPageIn", { folder: folder.name })}
            title={t("wiki.newPageHere")}
            onClick={() => newPage(folder.path)}
          />
          <MoreMenu
            label={t("artifacts.more", { title: folder.name })}
            title={t("wiki.more")}
            className="wiki-tree__act"
          >
            <MenuEntries entries={menu} />
          </MoreMenu>
        </span>
      )}
    </div>
  );
}
