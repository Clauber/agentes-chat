import type { WikiFolderState, WikiGitSync, WikiPageSummary } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import type { WikiFolder } from "@agenteschat/client/lib/wiki";
import { useWikiGitSyncs } from "@agenteschat/client/lib/wiki-git-sync";
import { folderAt, inFolder, pagesIn } from "@agenteschat/client/lib/wiki-places";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ComponentProps, createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { copyText, type MenuEntry } from "@/lib/context-menu";
import { useToast } from "@/lib/toast";
import { type AccessOf, WikiAccessDialog } from "./WikiAccess";
import { WikiBulkDeleteDialog } from "./WikiBulk";
import { type Placing, WikiPlaceDialog } from "./WikiFolders";
import { WikiReplaceDialog } from "./WikiReplace";

/** Where one is in the wiki: a page, a folder ("" = the pages in none), a view, or a page not saved yet. */
export type WikiPlace =
  | { at: "page"; slug: string }
  | { at: "folder"; folder: string }
  /** The Git connections, or one of them. */
  | { at: "git"; sync?: string }
  | { at: "home" | "all" | "graph" | "trash" | "new" };

/** A place without a page of its own, in the address of `/wiki`. */
const searchOf = (to: WikiPlace) =>
  to.at === "folder"
    ? { folder: to.folder }
    : to.at === "home" || to.at === "new" || to.at === "page"
      ? {}
      : { view: to.at, ...(to.at === "git" && to.sync ? { sync: to.sync } : {}) };

type Open =
  | { what: "place"; placing: Placing }
  | { what: "access"; of: AccessOf }
  | { what: "replace"; page: WikiPageSummary }
  | { what: "delete"; folder: string }
  | { what: "delete-page"; page: WikiPageSummary };

const NO_SYNCS: WikiGitSync[] = [];

/** One dialog per place: from a page's to its folder's, it starts over. */
const accessKey = (of: AccessOf) => ("page" in of ? of.page.id : "folder" in of ? `/${of.folder}` : "pages");

interface WikiActs {
  /** Whether this person writes the wiki (`edit_wiki`, ADR 0085): makes, moves and deletes pages and folders. */
  writes: boolean;
  /** Whether they also choose who opens a folder (`manage_roles`; the server checks the same). */
  shares: boolean;
  folders: readonly WikiFolderState[];
  root: WikiFolder<WikiPageSummary>;
  /** The folders with a Git repository of their own, for whoever may connect one. */
  syncs: readonly WikiGitSync[];
  /** A new page being written, in `folder`; without one, where the person is. */
  newPage: (folder?: string) => void;
  /** Ends what is being written and closes the list over the page (a narrow window). */
  leave: () => void;
  open: (what: Open) => void;
  /** What can be done with a folder and with a page, for their ⋯ and their right click. */
  folderMenu: (folder: string) => MenuEntry[];
  pageMenu: (page: WikiPageSummary) => MenuEntry[];
}

const Context = createContext<WikiActs | null>(null);
export function useWiki() {
  const acts = useContext(Context);
  if (!acts) throw new Error("useWiki outside the wiki");
  return acts;
}

/** What is done to the wiki's folders and pages from its list, its places and a page, each dialog drawn once. */
export function WikiActions({
  pages,
  folders,
  root,
  place,
  newPage,
  leave,
  onConnect,
  children,
}: Pick<WikiActs, "folders" | "root" | "newPage" | "leave"> & {
  pages: WikiPageSummary[];
  /** Connecting a folder to Git, for whoever may. */
  onConnect?: (folder: string) => void;
  place: WikiPlace;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState<Open | null>(null);
  const writes = can(org, "edit_wiki");
  const shares = writes && can(org, "manage_roles");
  const { data: syncs = NO_SYNCS } = useWikiGitSyncs(org.id, !!onConnect);
  const close = () => setOpen(null);
  const go = useCallback(
    (to: WikiPlace) =>
      to.at === "page"
        ? navigate({ to: "/org/$orgId/wiki/$slug", params: { orgId: org.id, slug: to.slug } })
        : navigate({ to: "/org/$orgId/wiki", params: { orgId: org.id }, search: searchOf(to) }),
    [navigate, org.id],
  );

  const acts = useMemo<WikiActs>(() => {
    const item = (
      id: string,
      label: string,
      icon: "document" | "drive" | "edit" | "link" | "gitPull" | "swap",
      run: () => void,
    ) => ({ kind: "item", id, label, icon, run }) satisfies MenuEntry;
    const trash = (run: () => void) =>
      ({ kind: "item", id: "delete", label: t("wiki.delete"), icon: "trash", danger: true, run }) satisfies MenuEntry;
    const access = (of: AccessOf) =>
      ({
        kind: "item",
        id: "access",
        label: t("wiki.audience"),
        icon: "audiencePeople",
        run: () => setOpen({ what: "access", of }),
      }) satisfies MenuEntry;
    const line = { kind: "separator" } satisfies MenuEntry;
    const gitOf = (folder: string) => {
      const sync = syncs.find((one) => one.folder === folder);
      if (sync) return [item("git", t("wiki.gitSync.see"), "gitPull", () => void go({ at: "git", sync: sync.id }))];
      return onConnect ? [item("git", t("wiki.gitSync.connectGit"), "gitPull", () => onConnect(folder))] : [];
    };
    return {
      writes,
      shares,
      folders,
      root,
      syncs,
      newPage,
      leave,
      open: setOpen,
      folderMenu: (folder) =>
        writes
          ? [
              item("new-page", t("wiki.newPageHere"), "document", () => newPage(folder)),
              item("new-folder", t("wiki.newFolderHere"), "drive", () =>
                setOpen({ what: "place", placing: { kind: "new", parent: folder } }),
              ),
              line,
              ...(shares ? [access({ folder })] : []),
              item("move", t("wiki.renameOrMove"), "edit", () =>
                setOpen({ what: "place", placing: { kind: "folder", folder } }),
              ),
              ...gitOf(folder),
              line,
              trash(() => setOpen({ what: "delete", folder })),
            ]
          : [],
      pageMenu: (page) => [
        item(
          "copy-link",
          t("wiki.copyLink"),
          "link",
          () => void copyText(`[[${page.title}]]`, () => toast.show(t("wiki.linkCopied", { title: page.title }))),
        ),
        ...(writes
          ? [
              ...(shares ? [access({ page })] : []),
              item("move", t("wiki.renameOrMove"), "edit", () =>
                setOpen({ what: "place", placing: { kind: "page", page } }),
              ),
              item("replace", t("wiki.replaced.menu"), "swap", () => setOpen({ what: "replace", page })),
              line,
              trash(() => setOpen({ what: "delete-page", page })),
            ]
          : []),
      ],
    };
  }, [writes, shares, folders, root, syncs, newPage, leave, onConnect, go, t, toast]);

  /** A deleted folder's place, or a page in it, is gone: one goes to the wiki's home. */
  const inside = (folder: string) =>
    place.at === "folder"
      ? inFolder(place, folder)
      : place.at === "page" && pages.some((p) => p.slug === place.slug && inFolder(p, folder));
  const count = open?.what === "delete" ? pagesIn(folderAt(root, open.folder) ?? root).length : 0;
  return (
    <Context value={acts}>
      {children}
      {open?.what === "place" && (
        <WikiPlaceDialog
          placing={open.placing}
          place={place}
          onGo={(to) => {
            leave();
            void go(to);
          }}
          onClose={close}
        />
      )}
      {open?.what === "access" && <WikiAccessDialog key={accessKey(open.of)} of={open.of} onClose={close} />}
      {open?.what === "replace" && (
        <WikiReplaceDialog key={open.page.id} page={open.page} pages={pages} onClose={close} />
      )}
      {open?.what === "delete" && (
        <WikiBulkDeleteDialog
          target={{ folder: open.folder }}
          count={count}
          what={{ kind: "folder", name: open.folder }}
          onClose={close}
          onDone={() => inside(open.folder) && void go({ at: "home" })}
        />
      )}
      {open?.what === "delete-page" && (
        <WikiBulkDeleteDialog
          target={{ ids: [open.page.id] }}
          count={1}
          what={{ kind: "page", name: open.page.title }}
          onClose={close}
          onDone={() => place.at === "page" && place.slug === open.page.slug && void go({ at: "home" })}
        />
      )}
    </Context>
  );
}

type Rest = Omit<ComponentProps<"a">, "href" | "ref" | "onClick">;

/**
 * A link to a place in the wiki. Pressed, it also ends what is being written and closes the list, being there already
 * or not.
 */
export function WikiLink({ to, ...rest }: { to: WikiPlace } & Rest) {
  const { org } = useOrg();
  const { leave } = useWiki();
  if (to.at === "page") {
    return <Link to="/org/$orgId/wiki/$slug" params={{ orgId: org.id, slug: to.slug }} onClick={leave} {...rest} />;
  }
  return (
    <Link
      to="/org/$orgId/wiki"
      params={{ orgId: org.id }}
      search={searchOf(to)}
      activeOptions={{ exact: true, includeSearch: true }}
      onClick={leave}
      {...rest}
    />
  );
}
