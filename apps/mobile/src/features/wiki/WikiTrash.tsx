import { useWikiBulk, useWikiTrash, type WikiPageSummary } from "@agenteschat/client";
import { purgeAtOf } from "@agenteschat/client/lib/drive";
import { formatShortDate } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { memo, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { confirmAction, DOCK, Dock, type HeaderAction, ListRow, SkeletonList, useRowSize, useToast } from "@/ui";
import { RoomyPage } from "@/ui/RoomyPage";
import { useFailed } from "../routines/hooks";
import { moreAction } from "../settings/parts";
import { LoadFailed, NoneHere } from "../shared/FirstUse";
import { useGrowingList, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { picksShape } from "../shared/PicksGlass";
import { PickMark } from "../shared/parts";
import { SheetHostProvider } from "../shared/SheetHost";
import { pathSaid } from "./logic";
import { useWikiRestore } from "./useWikiActs";
import { WikiThumb } from "./WikiThumb";

/** The rows drawn as the page opens, and as many more each time its end comes near. */
const FIRST = 16;

/**
 * The wiki's trash (ADR 0339): the pages taken out in the last thirty days, each with where it was and when it goes for
 * good. There is nothing to open here, so a press picks one, and the glass holds what is picked: bring it back, or take
 * it out for good. Emptying it all is in the bar's menu.
 */
export function WikiTrashScreen() {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Trash />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Trash() {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const toast = useToast();
  const failed = useFailed();
  const trash = useWikiTrash(orgId);
  const pages = trash.data;
  const all = pages ?? [];
  const pull = usePullRefresh(trash.refetch);
  const bulk = useWikiBulk(orgId);
  const { restore, restoring } = useWikiRestore();
  const writes = can(org, "edit_wiki");
  const [picks, setPicks] = useState<ReadonlySet<string>>(new Set());
  const { rows, more } = useGrowingList("", FIRST);
  // One brought back meanwhile, by somebody else too, isn't picked any more.
  const chosen = all.filter((p) => picks.has(p.id)).map((p) => p.id);
  const busy = bulk.isPending || restoring;
  const none = () => setPicks(new Set());
  const pick = useCallback(
    (id: string) =>
      setPicks((was) => {
        const next = new Set(was);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  const purge = (count: number, ids?: string[]) =>
    confirmAction({
      title: t("wiki.trash.emptyTitle", { count }),
      text: t("wiki.trash.emptyText"),
      action: ids ? t("drive.purge") : t("wiki.trash.empty"),
      onConfirm: () =>
        void bulk.mutateAsync({ type: "purge", ...(ids ? { ids } : {}) }).then((r) => {
          none();
          toast({ title: t("wiki.trash.purged", { count: r.count }) });
        }, failed),
    });
  const picking = chosen.length > 0;
  const pickAll: HeaderAction = {
    icon: "checks",
    sf: "checkmark.circle",
    text: true,
    label: t("mobile.picks.all"),
    onPress: () => setPicks(new Set(all.map((p) => p.id))),
  };
  const menu =
    writes && all.length > 0
      ? moreAction(
          t("wiki.trash.title"),
          [
            {
              icon: "trash",
              sf: "trash",
              label: t("wiki.trash.empty"),
              destructive: true,
              disabled: busy,
              onPress: () => purge(all.length),
            },
          ],
          { label: t("common.more"), cancel: t("common.cancel") },
        )
      : null;
  const inBar = picking ? (chosen.length === all.length ? null : pickAll) : menu;
  const glass = picking
    ? picksShape({
        count: chosen.length,
        said: t("wiki.bulk.selected", { count: chosen.length }),
        hint: t("wiki.bulk.select"),
        act: { label: t("artifacts.restore"), onPress: () => restore(chosen, (left) => setPicks(new Set(left))) },
        others: [{ icon: "trash", label: t("drive.purge"), onPress: () => purge(chosen.length, chosen) }],
        busy,
        onClose: none,
      })
    : null;
  return (
    <PaperScreen
      title={t("wiki.trash.title")}
      subtitle={t("wiki.trash.text")}
      {...(inBar ? { actions: [inBar] } : {})}
      pull={pull}
      {...(all.length > rows ? { grows: { of: String(rows), more } } : {})}
      dock={<Dock shape={glass} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      {!pages ? (
        trash.isError ? (
          <LoadFailed error={trash.error} onRetry={() => void trash.refetch()} size="page" />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : all.length === 0 ? (
        <NoneHere title={t("wiki.trash.none")} />
      ) : (
        all
          .slice(0, rows)
          .map((p) => <TrashRow key={p.id} page={p} picked={picks.has(p.id)} onPick={writes ? pick : undefined} />)
      )}
    </PaperScreen>
  );
}

/** A page in the trash: where it was, and the day it goes for good. */
const TrashRow = memo(function TrashRow({
  page: p,
  picked,
  onPick,
}: {
  page: WikiPageSummary;
  picked: boolean;
  onPick: ((id: string) => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const { avatar, portrait } = useRowSize();
  const goes = p.deletedAt ? t("drive.goneOn", { date: formatShortDate(i18n.language, purgeAtOf(p.deletedAt)) }) : "";
  const line = [pathSaid(p.folder), goes].filter(Boolean).join(" · ");
  return (
    <ListRow
      leading={<WikiThumb title={p.title} excerpt={p.excerpt} size={avatar} radius={portrait.borderRadius} />}
      title={p.title}
      titleLines={2}
      sub={line}
      opens={false}
      {...(onPick
        ? {
            onPress: () => onPick(p.id),
            accessibilityRole: "checkbox" as const,
            accessibilityLabel: `${p.title}, ${line}`,
            accessibilityState: { checked: picked },
            trailing: <PickMark on={picked} />,
          }
        : { disabled: true })}
    />
  );
});
