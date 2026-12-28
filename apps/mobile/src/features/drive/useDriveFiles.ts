import { useArtifacts } from "@agenteschat/client";
import { type DriveSort, sortArtifacts } from "@agenteschat/client/lib/drive";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { LIST_FIRST } from "../chats/logic";
import { useGrowingList, useNextPage, useOrgId } from "../shared/hooks";
import { type DriveType, driveListFilters, driveShows, keepsLooking, matchesType } from "./logic";

/**
 * The files of a Drive screen, whatever was asked of it: a folder's, or of the whole Drive those of a type or with some
 * words. It hides who does what. The server says which files there are, a hundred at a time; the phone keeps the ones
 * whose name says they are of the type, and reads on by itself until it has a screen of them. The phone puts them in
 * order while it has read them all, at once and with no network too; with more on the server, the server does.
 */
export function useDriveFiles({
  q,
  type,
  folderId,
  order,
}: {
  q: string;
  type: DriveType;
  folderId: string | null;
  order: DriveSort;
}) {
  const orgId = useOrgId();
  const { language } = useTranslation().i18n;
  const filters = useMemo(() => driveListFilters(q, type, folderId), [q, type, folderId]);
  const base = useArtifacts(orgId, filters);
  // The folder itself, kept read while a type is asked for: what is known of the type answers at once.
  const folder = useArtifacts(
    orgId,
    useMemo(() => driveListFilters("", "all", folderId), [folderId]),
  );
  const asks = order !== "recent" && !base.isPlaceholderData && Boolean(base.hasNextPage);
  const sorted = useArtifacts(
    orgId,
    useMemo(() => (asks ? { ...filters, sort: order } : filters), [asks, filters, order]),
  );
  const inOrder = asks && sorted.artifacts !== undefined && !sorted.isPlaceholderData;
  // The order on its way: the pages read so far, in the phone's own order, and no more of them.
  const ordering = asks && !inOrder && !sorted.isError;
  const list = inOrder ? sorted : base;

  const unread = base.artifacts === undefined || base.isPlaceholderData;
  const known = unread && q === "" && type !== "all" ? folder.artifacts : list.artifacts;
  const files = useMemo(() => {
    const matches = (known ?? []).filter((a) => matchesType(a, type));
    return inOrder ? matches : sortArtifacts(matches, order, language);
  }, [known, type, inOrder, order, language]);

  const of = [folderId, q, type, order].join("\n");
  const growing = useGrowingList(`${orgId}\n${of}`, LIST_FIRST);
  const hasNextPage = Boolean(list.hasNextPage) && !ordering;
  const { fetchNextPage } = list;
  const looking = keepsLooking({
    matched: files.length,
    wanted: growing.rows,
    hasNextPage,
    fetching: list.isFetching,
    placeholder: list.isPlaceholderData,
    failed: list.isError,
  });
  useEffect(() => {
    if (looking) void fetchNextPage();
  }, [looking, fetchNextPage]);
  const next = useNextPage(list);
  const failedOrder = asks && sorted.isError && !inOrder;
  return {
    /** What it lists, as a key: another one is another list. */
    of,
    files,
    /** The first of them, as many as are drawn. */
    drawn: useMemo(() => files.slice(0, growing.rows), [files, growing.rows]),
    shows: driveShows({
      loading: files.length === 0 && unread && !base.isError && !base.isPlaceholderData,
      // Nothing to show: a page didn't load before any file of the type turned up.
      failed: list.isError && files.length === 0,
      matched: files.length,
      hasNextPage,
      placeholder: base.isPlaceholderData,
      filtered: q !== "" || type !== "all",
    }),
    /** There is more than what is drawn. */
    goesOn: growing.rows < files.length || hasNextPage,
    /** More of it, as its end comes near: a page that failed is asked for again only by the person (`again`). */
    more: growing.more,
    asking: next.asking,
    /** Its last read failed, over what it already shows. */
    behind: files.length > 0 && (failedOrder || (list.isError && !list.isFetchNextPageError)),
    /** Its next page failed: what is under the ones shown never came. */
    cut: files.length > 0 && list.isFetchNextPageError,
    error: list.error ?? sorted.error,
    busy: list.isFetching,
    again: () => {
      if (list.isFetchNextPageError) next.ask();
      else void (failedOrder ? sorted : base).refetch();
    },
    isPlaceholderData: base.isPlaceholderData,
    refetch: list.refetch,
  };
}

export type DriveFilesRead = ReturnType<typeof useDriveFiles>;
