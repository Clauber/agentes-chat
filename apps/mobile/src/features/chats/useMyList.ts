import { useSetSidebarView, useSidebarViewQuery } from "@agenteschat/client";
import { hideAgent, showAgent } from "@agenteschat/client/lib/sidebar-view";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useErrorToast, useOrgId } from "../shared/hooks";

/**
 * The agents the person took off their own list (ADR 0260's addendum), the web sidebar's on the phone: nobody else's
 * list changes, and the agent stays in Agentes and in search. `hides`: false on a server from before it.
 */
export function useMyList(enabled = true) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const ids = useSidebarViewQuery(orgId, enabled).data?.hiddenAgents;
  const setView = useSetSidebarView(orgId);
  const hidden: ReadonlySet<string> = useMemo(() => new Set(ids), [ids]);
  const show = (agentId: string) => setView((now) => showAgent(now, agentId), failed);
  const hide = (agentId: string) =>
    setView(
      (now) => hideAgent(now, agentId),
      failed,
      () =>
        toast({
          title: t("contextMenu.hiddenFromList"),
          icon: "eyeoff",
          action: { label: t("mobile.activity.undo"), onPress: () => show(agentId) },
        }),
    );
  return { hidden, hides: ids !== undefined, hide, show };
}
