import type { Approval, useApprovals } from "@agenteschat/client";
import { approvalLines, approvalPhase } from "@agenteschat/client/lib/approval-card";
import { approvalTitle } from "@agenteschat/client/lib/approval-words";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ListRow, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { useRowSize } from "@/ui/RoomyPage";
import { latestFirst } from "../chats/logic";
import { useWarm } from "../links/warm";
import { AgentFace } from "../shared/Face";
import { LoadFailed, NoneHere } from "../shared/FirstUse";
import { useDirectory, useOrgId, useWhen } from "../shared/hooks";
import { onlyKept } from "../shared/queries";

/**
 * "Pedidos decididos": the requests already approved, refused or expired, newest first, each opening the request
 * with how it ended.
 */
export function DecidedRequests({
  approvals,
  most,
}: {
  approvals: ReturnType<typeof useApprovals>;
  /** How many of them are drawn so far. */
  most: number;
}) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const when = useWhen();
  const warm = useWarm();
  const { avatar } = useRowSize();
  const decided = useMemo(
    () =>
      (approvals.data ?? [])
        .filter((a) => a.status !== "pending")
        .sort((a, b) => latestFirst(a.decidedAt ?? a.expiresAt, b.decidedAt ?? b.expiresAt)),
    [approvals.data],
  );
  // Approved and waiting for a request asked before it, or for the agents to go on: "Na fila", as the web's rows say.
  const lines = useMemo(() => approvalLines(approvals.data ?? []), [approvals.data]);
  const stateOf = (a: Approval) =>
    lines.get(a.id)?.waitsOn || approvalPhase(a) === "queued"
      ? "queued"
      : a.status === "pending"
        ? "expired"
        : a.status;
  const orgId = useOrgId();
  // The phone keeps only some of the decided ones: the list is the server's or none.
  const partial = onlyKept(orgId, approvals);
  const failed = approvals.isError && !approvals.isFetching;
  if (approvals.isPending || (partial && !failed)) return <SkeletonList rows={3} />;
  if (failed && (partial || !approvals.data))
    return <LoadFailed error={approvals.error} onRetry={() => void approvals.refetch()} size="page" />;
  if (decided.length === 0) return <NoneHere title={t("notifications.noneRequests")} />;
  return (
    <>
      {decided.slice(0, most).map((a, i) => (
        <ListRow
          key={a.id}
          onPress={() => router.push(`/approval/${a.id}`)}
          onTouchStart={() => warm(`/approval/${a.id}`)}
          accessibilityRole="button"
          divider={i > 0}
          leading={<AgentFace agentId={a.agentId} size={avatar} live={false} />}
          title={dir.agentById.get(a.agentId)?.name ?? t("channel.unknownAgent")}
          titleLines={2}
          time={when.short(a.decidedAt ?? a.expiresAt)}
          // How it ended, in one word after what it was.
          sub={[approvalTitle(t, a), t(`approvals.status.${stateOf(a)}`)].join(" · ")}
        />
      ))}
    </>
  );
}
