import {
  ApiError,
  keys,
  useApi,
  useWikiAction,
  useWikiBulk,
  type WikiBulkFailed,
  type WikiBulkTarget,
  type WikiPage,
  type WikiPageSummary,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import { wikiImportOf } from "@agenteschat/client/lib/wiki";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { confirmAction, type HeaderMenuItem, useToast } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useMeId, useMyRoleIds, useOrgId } from "../shared/hooks";
import { copyText, errorHaptic, successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { onEditors } from "./logic";
import { openWikiHistory } from "./open";
import { WikiNameTray } from "./WikiNameTray";
import { WikiReplaceTray } from "./WikiReplaceTray";
import { WikiWhoSees } from "./WikiWhoSees";

/** A page as a list has it, or as its own page does, which knows for certain whether I edit it. */
type Known = WikiPageSummary & Partial<Pick<WikiPage, "canEdit">>;

/**
 * What is done to a page of the wiki, the same from its row and from the page itself: its link, its name and folder, how
 * it stands in the wiki, who sees it, and the trash, with the way back in what is said. `gone`: it left the wiki.
 */
export function useWikiActs() {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId();
  const roleIds = useMyRoleIds();
  const api = useApi();
  const qc = useQueryClient();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const action = useWikiAction(orgId);
  const { restore } = useWikiRestore();
  const bulkDelete = useWikiBulkDelete();

  const writes = can(org, "edit_wiki");
  const admin = can(org, "configure");
  /** Whether I say how a page stands in the wiki: its pin, who sees it, whether agents always read it. */
  const keeps = (p: Known) => writes && (p.canEdit ?? (can(org, "administrator") || onEditors(p, meId, roleIds)));
  /** Whether I change the page itself. A locked one is for who runs the workspace. */
  const edits = (p: Known) => keeps(p) && (!p.locked || admin);

  const copy = (p: Known) =>
    void copyText(`[[${p.title}]]`, {
      confirm: () => toast({ title: t("wiki.linkCopied", { title: p.title }) }),
    }).then((ok) => ok || toast({ title: t("mobile.app.failed"), icon: "x" }));
  const remove = (p: Known, gone?: () => void) =>
    confirmAction({
      title: t("wiki.deleteTitle", { title: p.title }),
      text: t("wiki.deleteText"),
      action: t("wiki.delete"),
      onConfirm: () =>
        void api.wiki.remove(orgId, p.slug).then(() => {
          successHaptic();
          void qc.invalidateQueries({ queryKey: keys.wiki(orgId) });
          toast({
            title: t("wiki.deleted", { title: p.title }),
            action: { label: t("skills.undo"), onPress: () => restore([p.id]) },
          });
          gone?.();
        }, failed),
    });

  /** A page another one had replaced, whole ("") or in a part, is the one to go by again. */
  const holdsAgain = (p: Known, part: string) =>
    void action.mutateAsync({ type: "replaced", slug: p.slug, by: null, part: part || undefined }).then(() => {
      successHaptic();
      toast({ title: t("wiki.replaced.undone") });
    }, failed);

  /** Each as an item of a menu. */
  const items = (p: Known, gone?: () => void) =>
    ({
      copy: { icon: "copy", sf: "link", label: t("wiki.copyLink"), onPress: () => copy(p) },
      history: { icon: "clock", sf: "clock", label: t("wiki.history"), onPress: () => openWikiHistory(p.slug) },
      name: {
        icon: "drive",
        sf: "folder",
        label: t("wiki.renameOrMove"),
        section: "page",
        onPress: () => sheet.open(<WikiNameTray page={p} />),
      },
      pin: {
        icon: "pin",
        sf: p.pinned ? "pin.slash" : "pin",
        label: p.pinned ? t("wiki.unpin") : t("wiki.pin"),
        section: "page",
        onPress: () =>
          void action
            .mutateAsync({ type: "pin", slug: p.slug, pinned: !p.pinned })
            .then((x) => toast({ title: x.pinned ? t("wiki.pinned") : t("wiki.unpinned") }), failed),
      },
      context: {
        icon: "agent",
        sf: "sparkles",
        label: p.agentContext ? t("wiki.context.off") : t("wiki.context.on"),
        section: "page",
        onPress: () =>
          void action
            .mutateAsync({ type: "context", slug: p.slug, on: !p.agentContext })
            .then(
              (x) => toast({ title: x.agentContext ? t("wiki.context.added") : t("wiki.context.removed") }),
              failed,
            ),
      },
      sees: {
        icon: "eye",
        sf: "eye",
        label: t("whoSees.label"),
        section: "access",
        onPress: () => sheet.open(<WikiWhoSees page={p} />),
      },
      lock: {
        icon: "lock",
        sf: p.locked ? "lock.open" : "lock",
        label: p.locked ? t("wiki.unlock") : t("wiki.lock"),
        section: "access",
        onPress: () =>
          void action
            .mutateAsync({ type: "lock", slug: p.slug, locked: !p.locked })
            .then((x) => toast({ title: x.locked ? t("wiki.lockedDone") : t("wiki.unlockedDone") }), failed),
      },
      remove: {
        icon: "trash",
        sf: "trash",
        label: t("wiki.delete"),
        destructive: true,
        section: "out",
        onPress: () => remove(p, gone),
      },
    }) satisfies Record<string, HeaderMenuItem>;

  /** What this person may do to it, from its row in a list. `select`: it is the first of several. */
  const rowMenu = (p: Known, select: () => void): HeaderMenuItem[] => {
    const its = items(p);
    return [
      its.copy,
      ...(writes
        ? [{ icon: "checkc", sf: "checklist", label: t("wiki.bulk.select"), onPress: select } satisfies HeaderMenuItem]
        : []),
      ...(edits(p) ? [its.name] : []),
      ...(keeps(p) ? [its.pin, its.sees] : []),
      ...(edits(p) ? [its.remove] : []),
    ];
  };
  /** And from its own page, among all of the wiki's (`pages`), which tell what came along with it. */
  const pageMenu = (p: Known, pages: WikiPageSummary[], gone: () => void): HeaderMenuItem[] => {
    const its = items(p, gone);
    const replace: HeaderMenuItem = {
      icon: "swap",
      sf: "arrow.left.arrow.right",
      label: t("wiki.replaced.menu"),
      section: "page",
      onPress: () => sheet.open(<WikiReplaceTray page={p} pages={pages} />),
    };
    const imported = writes ? wikiImportOf(pages, p) : null;
    return [
      its.copy,
      its.history,
      ...(edits(p) ? [its.name, ...(pages.length > 1 ? [replace] : [])] : []),
      ...(keeps(p) ? [its.pin, its.context, its.sees] : []),
      ...(admin ? [its.lock] : []),
      ...(edits(p) ? [its.remove] : []),
      ...(imported
        ? [
            {
              icon: "trash",
              sf: "trash",
              label: t("wiki.bulk.deleteImport", { name: imported.name, count: imported.pages.length }),
              destructive: true,
              section: "out",
              onPress: () =>
                bulkDelete.ask(
                  imported.target,
                  imported.pages.length,
                  t("wiki.bulk.deleteImportTitle", { name: imported.name, count: imported.pages.length }),
                  gone,
                ),
            } satisfies HeaderMenuItem,
          ]
        : []),
    ];
  };
  return { writes, edits, keeps, rowMenu, pageMenu, holdsAgain };
}

/**
 * What a change of many pages says once it is answered: how many changed (`done`) and why the others stayed as they
 * were, or that alone when none did.
 */
export function useBulkSaid() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  return ({ count, kept, failed }: { count: number; kept: number; failed: WikiBulkFailed }, done: string) => {
    const [first] = failed;
    const why = first
      ? errorText(t, new ApiError(409, first.code, ""), i18n.language)
      : kept > 0
        ? t("wiki.bulk.kept", { count: kept })
        : "";
    if (count > 0) {
      successHaptic();
      toast({ title: done, ...(why ? { subtitle: why } : {}) });
    } else {
      errorHaptic();
      toast({ title: why || t("mobile.app.failed"), icon: "x" });
    }
  };
}

/**
 * Many pages to the trash at once (a folder, an import, the ones picked): asked first, with how many they are and where
 * they go (`title` is the question). What this person couldn't take out stays, and is said.
 */
export function useWikiBulkDelete() {
  const { t } = useTranslation();
  const said = useBulkSaid();
  const failed = useFailed();
  const bulk = useWikiBulk(useOrgId());
  const ask = (target: WikiBulkTarget, count: number, title: string, onDone?: () => void) =>
    confirmAction({
      title,
      text: t("wiki.bulk.deleteText"),
      action: t("wiki.bulk.deleteGo", { count }),
      onConfirm: () =>
        void bulk.mutateAsync({ type: "delete", target }).then((r) => {
          said(r, t("wiki.bulk.deleted", { count: r.count }));
          onDone?.();
        }, failed),
    });
  return { ask, pending: bulk.isPending };
}

/**
 * Brings pages back from the trash. One whose address another page took meanwhile stays there, and that is said:
 * `onDone` gets the ones that stayed.
 */
export function useWikiRestore() {
  const { t } = useTranslation();
  const said = useBulkSaid();
  const failed = useFailed();
  const bulk = useWikiBulk(useOrgId());
  const restore = (ids: string[], onDone?: (left: string[]) => void) =>
    void bulk.mutateAsync({ type: "restore", ids }).then((r) => {
      said(r, t("wiki.trash.restored", { count: r.count }));
      onDone?.(r.failed.map((p) => p.id));
    }, failed);
  return { restore, restoring: bulk.isPending };
}
