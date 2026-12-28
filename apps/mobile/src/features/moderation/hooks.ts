import { useBlockedPeople, useSetPersonBlock } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { useOrgId } from "../shared/hooks";

/** The people I blocked here, and undoing it: a failure is said where it was asked. */
export function useBlocks() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const orgId = useOrgId();
  const set = useSetPersonBlock(orgId);
  return {
    blocked: useBlockedPeople(orgId),
    pending: set.isPending,
    unblock: (userId: string) =>
      set.mutate(
        { userId, on: false },
        { onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }) },
      ),
  };
}
