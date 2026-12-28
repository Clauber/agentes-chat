import { type AiStatus, type AppNotification, useNotificationAction } from "@agenteschat/client";
import { useMemo } from "react";
import { notificationHref, notificationWebPath, waitingHref } from "../links/logic";
import { useOrgId } from "../shared/hooks";
import { useLatest } from "../shared/parts";
import { openActivityLink } from "./open-link";
import type { WaitingDoors } from "./WaitingCards";

/**
 * Where notifications lead, for whatever screen holds their cards: opening one reads it. `whole`: where what waits is
 * read down the page. `ai`: what the "computer ready" ones open by.
 */
export function useNoticeDoors(whole: () => void, ai?: Pick<AiStatus, "any" | "agents">): WaitingDoors {
  const orgId = useOrgId();
  const { mutateAsync: act } = useNotificationAction(orgId);
  const read = useLatest((n: AppNotification) => {
    if (!n.readAt) void act({ type: "read", item: n, read: true }).catch(() => {});
  });
  const leads = useLatest((n: AppNotification) => Boolean(waitingHref(n, ai) ?? notificationWebPath(n, orgId)));
  const open = useLatest((n: AppNotification) => {
    read(n);
    const href = n.waiting ? waitingHref(n, ai) : notificationHref(n, ai);
    openActivityLink(href, href ? null : notificationWebPath(n, orgId));
  });
  return useMemo(() => ({ leads, open, read, whole }), [leads, open, read, whole]);
}
