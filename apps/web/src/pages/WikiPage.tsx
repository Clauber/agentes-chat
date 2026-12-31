import {
  keys,
  useWikiFolders,
  useWikiPage,
  useWikiTree,
  type WikiFolderState,
  type WikiPageSummary,
} from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { outlineOf, wikiSlug } from "@agenteschat/client/lib/wiki";
import { folderName, wikiPlaces } from "@agenteschat/client/lib/wiki-places";
import { Button, EmptyState, PageHeader } from "@agenteschat/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { ErrorState, LoadingCards, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { WikiGraphView } from "@/components/WikiGraph";
import { useWiki, WikiActions, type WikiPlace } from "@/components/wiki/WikiActions";
import { WikiTrash } from "@/components/wiki/WikiBulk";
import { WikiGitPage } from "@/components/wiki/WikiGitPage";
import { WikiGitConnect } from "@/components/wiki/WikiGitSync";
import { useVaultDrop, VaultDropOverlay, WikiImportDialog } from "@/components/wiki/WikiImport";
import { WikiAllPages, WikiFolderPlace, WikiHome } from "@/components/wiki/WikiPlaces";
import { WikiReader } from "@/components/wiki/WikiReader";
import { WikiTree } from "@/components/wiki/WikiTree";
import { useRightHandLook } from "@/hooks/useRightHandLook";
import type { VaultFile } from "@/lib/obsidian";
import { usePageTitle } from "@/lib/page-title";
import { useToast } from "@/lib/toast";
import "./wiki.css";
import { typingInField } from "@/lib/keys";

/** The suggested start (Visão geral, Processos/Como trabalhamos, Glossário), in the UI language. */
export function starterPages(t: TFunction) {
  const overview = t("wiki.starterPages.overview");
  const how = t("wiki.starterPages.howWeWork");
  const glossary = t("wiki.starterPages.glossary");
  return [
    {
      title: overview,
      folder: "",
      body: `# ${overview}\n\n${t("wiki.starterPages.overviewBody")}\n\n- [[${how}]]\n- [[${glossary}]]\n`,
    },
    {
      title: how,
      folder: t("wiki.starterPages.processes"),
      body: `# ${how}\n\n${t("wiki.starterPages.howWeWorkBody")}\n`,
    },
    { title: glossary, folder: "", body: `# ${glossary}\n\n${t("wiki.starterPages.glossaryBody")}\n` },
  ];
}

const NO_PAGES: WikiPageSummary[] = [];
const NO_FOLDERS: WikiFolderState[] = [];

/**
 * The org's wiki: its list on the left (search, pinned pages, folders, the Git sync and the trash) and one place in the
 * middle: the home, a folder, every page, a page, the graph, the Git sync or the trash. A vault dropped anywhere opens the import.
 */
export function WikiPage({
  slug,
  newTitle,
  view,
  sync,
  folder,
}: {
  slug?: string;
  newTitle?: string;
  view?: "all" | "graph" | "git" | "trash";
  /** Which of the Git connections. */
  sync?: string;
  /** A folder's own page; "" = the pages in none. */
  folder?: string;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const tree = useWikiTree(org.id);
  const made = useWikiFolders(org.id);
  const pages = tree.data ?? NO_PAGES;
  const folders = made.data ?? NO_FOLDERS;
  const root = useMemo(() => wikiPlaces(pages, folders), [pages, folders]);
  const [writing, setWriting] = useState<{ title: string; folder: string } | null>(null);
  const [importing, setImporting] = useState<{ files?: Promise<VaultFile[]> } | null>(null);
  const [connecting, setConnecting] = useState<{ folder?: string } | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = pages.find((p) => p.slug === slug);
  // The open page's outline goes in the tree, under its row (the page itself reads in one column).
  const openPage = useWikiPage(org.id, slug ?? null).data;
  const outline = useMemo(() => {
    if (!openPage) return [];
    const title = openPage.title.trim();
    return outlineOf(openPage.body).filter((h) => !(h.level === 1 && h.text.trim() === title));
  }, [openPage]);

  // Another place: the list over the page closes and what was being written stops (its draft stays in this browser).
  // biome-ignore lint/correctness/useExhaustiveDependencies: every part of the address is a place
  useEffect(() => {
    setNavOpen(false);
    const parts = newTitle?.split("/");
    setWriting(parts ? { title: parts.pop()?.trim() ?? "", folder: parts.join("/") } : null);
  }, [newTitle, slug, view, sync, folder]);
  const leave = useCallback(() => {
    setWriting(null);
    setNavOpen(false);
  }, []);

  // Writing the wiki is a key (`edit_wiki`, ADR 0085): without it, new pages and imports don't start.
  const writes = can(org, "edit_wiki");
  const syncs = writes && can(org, "manage_connectors");
  const connect = useCallback((folder?: string) => {
    setNavOpen(false);
    setConnecting({ folder });
  }, []);
  const here = folder ?? current?.folder ?? "";
  const write = useCallback(
    (title: string, inFolder = here) => {
      if (!writes) return;
      setWriting({ title, folder: inFolder });
      setNavOpen(false);
    },
    [writes, here],
  );
  const newPage = useCallback((inFolder?: string) => write("", inFolder), [write]);
  // N: a new page (when not typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.metaKey || e.ctrlKey || e.altKey || typingInField(document.activeElement))
        return;
      if (writing || importing) return;
      e.preventDefault();
      newPage();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const drop = useVaultDrop((files) => setImporting({ files }), writes && importing === null && writing === null);
  const place: WikiPlace = writing
    ? { at: "new" }
    : slug
      ? { at: "page", slug }
      : view
        ? view === "git"
          ? { at: view, sync }
          : { at: view }
        : folder === undefined
          ? { at: "home" }
          : { at: "folder", folder };
  // What the middle shows names the tab: "Onboarding · Wiki · Acme".
  const named = {
    page: current?.title ?? openPage?.title,
    folder: folder ? folderName(folder) : t("wiki.outside"),
    new: writing?.title || t("wiki.newPage"),
    home: undefined,
    all: t("wiki.everyPage"),
    graph: t("wiki.graph"),
    git: t("wiki.gitSync.page"),
    trash: t("wiki.trash.title"),
  }[place.at];
  usePageTitle([named, t("shell.wiki")]);

  // A tag shows its pages in the list, beside what is being read.
  const showTag = (tag: string) => {
    setQuery(`#${tag}`);
    setNavOpen(true);
  };
  const startImport = () => setImporting({});
  let center: ReactNode;
  if (tree.isError && !tree.data) center = <ErrorState error={tree.error} onRetry={() => void tree.refetch()} />;
  else if (writing)
    center = (
      <WikiReader
        key={`new:${writing.folder}/${writing.title}`}
        initial={writing}
        pages={pages}
        onCreate={write}
        onDiscard={() => setWriting(null)}
        onTag={showTag}
      />
    );
  else if (view === "graph")
    center = <WikiGraphView onNew={() => newPage()} onImport={writes ? startImport : undefined} />;
  else if (view === "trash") center = <WikiTrash />;
  else if (view === "git" && syncs) center = <WikiGitPage at={sync} onConnect={connect} />;
  else if (slug) center = <WikiReader slug={slug} pages={pages} onCreate={write} onTag={showTag} />;
  else if (tree.isLoading || made.isLoading)
    center = folder === undefined ? <LoadingCards count={4} /> : <LoadingList count={6} avatar={false} />;
  else if (folder !== undefined) center = <WikiFolderPlace folder={folder} />;
  else if (pages.length === 0 && root.folders.length === 0) center = <WikiEmpty onImport={startImport} />;
  else if (view === "all" && pages.length > 0) center = <WikiAllPages pages={pages} />;
  else center = <WikiHome pages={pages} />;

  // Each place a scroll area of its own: a folder opened from far down the home starts at its title.
  const at =
    place.at === "page"
      ? slug
      : place.at === "folder"
        ? `folder:${folder}`
        : [place.at, sync].filter(Boolean).join(":");
  return (
    <div className="wiki" {...drop.props}>
      <WikiActions
        pages={pages}
        folders={folders}
        root={root}
        place={place}
        newPage={newPage}
        leave={leave}
        onConnect={syncs ? connect : undefined}
      >
        <WikiTree
          pages={pages}
          loading={tree.isLoading}
          place={place}
          outline={writing ? [] : outline}
          open={navOpen}
          query={query}
          onQuery={setQuery}
          onImport={startImport}
          onConnect={syncs ? connect : undefined}
        />
        {navOpen && (
          <button
            type="button"
            className="wiki__scrim"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setNavOpen(false)}
          />
        )}
        <div key={at} className="wiki__center" data-scroll-restoration-id={`wiki:${encodeURIComponent(at ?? "")}`}>
          <Button size="sm" variant="ghost" icon="menu" className="wiki__navbtn" onClick={() => setNavOpen(true)}>
            {t("wiki.tree")}
          </Button>
          {center}
        </div>
      </WikiActions>
      {drop.over && <VaultDropOverlay />}
      {importing && <WikiImportDialog files={importing.files} onClose={() => setImporting(null)} />}
      {connecting && (
        <WikiGitConnect
          folder={connecting.folder}
          root={root}
          folders={folders}
          onClose={() => setConnecting(null)}
          onDone={() => {
            setConnecting(null);
            void navigate({ to: "/org/$orgId/wiki", params: { orgId: org.id }, search: { view: "git" } });
          }}
        />
      )}
    </div>
  );
}

/** No pages yet: the suggested start, a blank page or what is already written elsewhere. */
function WikiEmpty({ onImport }: { onImport: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { writes, newPage } = useWiki();
  const toast = useToast();
  const api = useApi();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const look = useRightHandLook();
  return (
    <div className="wiki-view">
      <PageHeader title={t("wiki.homeTitle", { org: org.name })} />
      <EmptyState
        size="panel"
        agent={look}
        title={t("wiki.emptyTitle")}
        actions={
          writes && (
            <div className="wiki-empty__acts">
              <Button
                variant="primary"
                loading={busy}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    // Straight to the API: the empty state goes away as soon as the first page exists.
                    for (const p of starterPages(t)) {
                      await api.wiki.create(org.id, { title: p.title, folder: p.folder, body: p.body });
                    }
                    void qc.invalidateQueries({ queryKey: keys.wiki(org.id) });
                    toast.show(t("wiki.starterCreated"));
                    void navigate({
                      to: "/org/$orgId/wiki/$slug",
                      params: { orgId: org.id, slug: wikiSlug(t("wiki.starterPages.overview")) },
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t("wiki.useStarter")}
              </Button>
              <Button icon="plus" onClick={() => newPage("")}>
                {t("wiki.blankPage")}
              </Button>
              <Button icon="upload" onClick={onImport}>
                {t("wiki.import.short")}
              </Button>
            </div>
          )
        }
      >
        {t(writes ? "wiki.emptyText" : "wiki.emptyViewer")}
      </EmptyState>
    </div>
  );
}
