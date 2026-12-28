import { type Channel, keys, useApi } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { Button, Dialog, DialogFooter } from "@agenteschat/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

export interface RemovalTarget {
  kind: "agent" | "person";
  id: string;
  name: string;
}

export function useChannelMemberRemoval(channel: Channel) {
  const { org } = useOrg();
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<RemovalTarget | null>(null);
  const remove = useMutation({
    mutationFn: (who: RemovalTarget) =>
      api.chat.removeMember(org.id, channel.id, who.kind === "agent" ? { agentId: who.id } : { userId: who.id }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.roster(org.id, channel.id) }),
        qc.invalidateQueries({ queryKey: keys.channelMembers(org.id, channel.id) }),
      ]);
      setTarget(null);
    },
    onError: (error) => toast.show(errorText(t, error), "error"),
  });
  const ask = useCallback(
    (who: RemovalTarget) => {
      if (!remove.isPending) setTarget(who);
    },
    [remove.isPending],
  );
  return {
    target,
    pending: remove.isPending,
    ask,
    dismiss: () => {
      if (!remove.isPending) setTarget(null);
    },
    confirm: () => {
      if (target && !remove.isPending) remove.mutate(target);
    },
  };
}

export function RemoveChannelMemberDialog({
  channel,
  removal,
}: {
  channel: Channel;
  removal: ReturnType<typeof useChannelMemberRemoval>;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { target } = removal;
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => !open && removal.dismiss()}
      title={t(modeKey(org, "channelMembers.removeTitle"), { name: target?.name ?? "", channel: channel.name })}
      description={t(
        target?.kind === "agent" ? "channelMembers.removeAgentBody" : "channelMembers.removePersonBody",
        agentGrammar(target?.name ?? ""),
      )}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogFooter>
        <Button onClick={removal.dismiss}>{t("common.cancel")}</Button>
        <Button variant="danger" loading={removal.pending} onClick={removal.confirm}>
          {t("channelMembers.removeConfirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
