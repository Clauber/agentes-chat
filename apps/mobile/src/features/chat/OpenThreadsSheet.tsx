import { openConversationThreads, useConversationCoding, useThreadList } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { Button, EmptyState, GroupedList, GroupedRow, ProviderLogo, SheetTitle, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { openThreadLine } from "../coding/logic";
import { chatHref } from "../links/logic";
import { LoadFailed } from "../shared/FirstUse";
import { useNextPage, useOrgId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";

/** The thread list scoped to this conversation. A coding summary adds context without fetching each session. */
export function OpenThreadsSheet({ channelId }: { channelId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const list = useThreadList(orgId, { channelId, tab: "all", limit: 100 });
  const coding = useConversationCoding(orgId, channelId);
  const rows = openConversationThreads(
    list.data?.pages.flatMap((page) => page.threads) ?? [],
    coding.isSuccess ? coding.data : [],
    channelId,
  );
  const next = useNextPage(list);
  const failed = list.isError && !list.isFetchNextPageError;
  return (
    <>
      <SheetTitle title={t("coding.openThreads")} />
      {failed ? (
        <LoadFailed error={list.error} onRetry={() => void list.refetch()} />
      ) : list.isPending || list.isPlaceholderData || coding.isLoading ? (
        <SkeletonList rows={3} />
      ) : rows.length > 0 ? (
        <GroupedList>
          {rows.map((row) => {
            const line = openThreadLine(t, row);
            return (
              <GroupedRow
                key={row.id}
                {...(line.provider
                  ? { logo: <ProviderLogo id={line.provider} size="row" /> }
                  : { icon: "reply" as const })}
                label={line.label}
                sub={line.sub}
                subLines={0}
                subTone={line.attention ? "amber" : "faint"}
                chevron
                onPress={() => sheet.close(() => router.push(chatHref(channelId, row.id)))}
              />
            );
          })}
        </GroupedList>
      ) : !list.hasNextPage ? (
        <EmptyState size="inline" title={t("coding.noOpenThreads")} />
      ) : null}
      {!failed && list.hasNextPage ? (
        <Button
          variant="text"
          label={t(list.isFetchNextPageError ? "common.retry" : "threads.loadMore")}
          loading={next.asking}
          onPress={next.ask}
        />
      ) : null}
    </>
  );
}
