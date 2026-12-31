import { ApiError, useWikiBulk, useWikiTrash, type WikiBulkFailed, type WikiBulkTarget } from "@agenteschat/client";
import { purgeAtOf } from "@agenteschat/client/lib/drive";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatShortDate, relativeTime } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { pathSaid } from "@agenteschat/client/lib/wiki-places";
import { Button, Dialog, DialogFooter, EmptyState, PageHeader } from "@agenteschat/ui";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { TrashList } from "@/components/TrashList";
import { useToast } from "@/lib/toast";

/** What a bulk delete reaches, for its confirmation: a folder, an import or a selection. */
export type WikiBulkWhat =
  | { kind: "folder"; name: string }
  | { kind: "import"; name: string }
  | { kind: "page"; name: string }
  | { kind: "pages" };

/** "N ficaram": pages a bulk change left as they were, and why. */
const keptLine = (t: TFunction, kept: number) => (kept > 0 ? ` ${t("wiki.bulk.kept", { count: kept })}` : "");

/** Pages a bulk change couldn't reach, by title, with the first reason. */
const failedLine = (t: TFunction, failed: WikiBulkFailed) =>
  failed.length
    ? t("wiki.bulk.failed", {
        count: failed.length,
        titles: failed
          .slice(0, 4)
          .map((f) => f.title)
          .join(", "),
        reason: errorText(t, new ApiError(409, failed[0]?.code ?? "", t("common.unknownError"))),
      })
    : "";

/** What a bulk change left behind, in one sentence or none. */
export const bulkLine = (t: TFunction, { kept, failed }: { kept: number; failed: WikiBulkFailed }) =>
  [failedLine(t, failed), keptLine(t, kept).trim()].filter(Boolean).join(" ");

/**
 * "Apagar" for many pages: the confirmation says how many and where they go (the Lixeira, for 30 days), and the
 * button waits for the answer.
 */
export function WikiBulkDeleteDialog({
  target,
  count,
  what,
  onClose,
  onDone,
}: {
  target: WikiBulkTarget;
  count: number;
  what: WikiBulkWhat;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const bulk = useWikiBulk(org.id);
  // A folder made and never filled: nothing goes to the trash, only the folder leaves the list.
  const empty = what.kind === "folder" && count === 0;
  const folder = what.kind === "folder" ? pathSaid(what.name) : "";
  const title = empty
    ? t("wiki.bulk.deleteEmptyTitle", { folder })
    : what.kind === "folder"
      ? t("wiki.bulk.deleteFolderTitle", { folder, count })
      : what.kind === "import"
        ? t("wiki.bulk.deleteImportTitle", { name: what.name, count })
        : what.kind === "page"
          ? t("wiki.deleteTitle", { title: what.name })
          : t("wiki.bulk.deleteTitle", { count });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !bulk.isPending && onClose()}
      title={title}
      description={t(empty ? "wiki.bulk.deleteEmptyText" : "wiki.bulk.deleteText")}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogFooter>
        <Button disabled={bulk.isPending} onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="danger"
          icon="trash"
          loading={bulk.isPending}
          disabled={bulk.isPending || (count === 0 && !empty)}
          onClick={() =>
            bulk.mutate(
              { type: "delete", target },
              {
                onSuccess: (r) => {
                  toast.show(
                    empty && r.kept === 0
                      ? t("wiki.bulk.deletedEmpty", { folder })
                      : [
                          r.count > 0 ? t("wiki.bulk.deleted", { count: r.count }) : "",
                          bulkLine(t, { ...r, failed: [] }),
                        ]
                          .filter(Boolean)
                          .join(" "),
                  );
                  onDone?.();
                  onClose();
                },
                onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
              },
            )
          }
        >
          {empty
            ? t("wiki.bulk.deleteEmptyGo")
            : what.kind === "page"
              ? t("wiki.delete")
              : t("wiki.bulk.deleteGo", { count })}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * The wiki's Lixeira: pages deleted in the last 30 days, newest first. Restore one or many, delete some for good, or
 * empty it (with a confirmation).
 */
export function WikiTrash() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const trash = useWikiTrash(org.id);
  const bulk = useWikiBulk(org.id);
  // Deleting for good always asks first: the chosen pages, or the whole trash.
  const [purging, setPurging] = useState<string[] | "all" | null>(null);
  const writes = can(org, "edit_wiki");
  const pages = trash.data ?? [];
  const busy = bulk.isPending;
  const restore = (ids: string[]) =>
    bulk.mutate(
      { type: "restore", ids },
      {
        onSuccess: (r) => {
          const done = r.count;
          toast.show(
            [done ? t("wiki.trash.restored", { count: done }) : "", failedLine(t, r.failed), keptLine(t, r.kept).trim()]
              .filter(Boolean)
              .join(" "),
            r.failed.length ? "error" : undefined,
          );
        },
        onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
      },
    );
  const purge = (ids?: string[]) =>
    bulk.mutate(
      { type: "purge", ids },
      {
        onSuccess: (r) => {
          setPurging(null);
          toast.show(`${t("wiki.trash.purged", { count: r.count })}${keptLine(t, r.kept)}`);
        },
        onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
      },
    );
  return (
    <div className="wiki-view">
      <PageHeader
        title={t("wiki.trash.title")}
        meta={t("wiki.trash.text")}
        actions={
          writes && pages.length > 0 ? (
            <Button variant="ghost" icon="trash" disabled={busy} onClick={() => setPurging("all")}>
              {t("wiki.trash.empty")}
            </Button>
          ) : null
        }
      />
      {trash.isError && !trash.data ? (
        <ErrorState error={trash.error} onRetry={() => void trash.refetch()} />
      ) : trash.isLoading ? (
        <LoadingList count={4} avatar={false} />
      ) : pages.length === 0 ? (
        <EmptyState size="panel" icon="trash" title={t("wiki.trash.none")} />
      ) : (
        <TrashList
          items={pages.map((p) => ({
            id: p.id,
            title: p.title,
            icon: "document",
            meta: [
              pathSaid(p.folder) || t("wiki.outside"),
              p.deletedAt ? t("wiki.trash.deletedWhen", { when: relativeTime(t, i18n.language, p.deletedAt) }) : "",
              p.deletedAt ? t("drive.goneOn", { date: formatShortDate(i18n.language, purgeAtOf(p.deletedAt)) }) : "",
            ]
              .filter(Boolean)
              .join(" · "),
          }))}
          busy={busy}
          barClass="wiki-bulk"
          {...(writes ? { onRestore: restore, onPurge: setPurging } : {})}
        />
      )}
      {purging && (
        <Dialog
          open
          onOpenChange={(o) => !o && !busy && setPurging(null)}
          title={t("wiki.trash.emptyTitle", { count: purging === "all" ? pages.length : purging.length })}
          description={t("wiki.trash.emptyText")}
          closeLabel={t("common.close")}
          size="sm"
        >
          <DialogFooter>
            <Button disabled={busy} onClick={() => setPurging(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={busy}
              onClick={() => purge(purging === "all" ? undefined : purging)}
            >
              {purging === "all" ? t("wiki.trash.empty") : t("drive.purge")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </div>
  );
}
