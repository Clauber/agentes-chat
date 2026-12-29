import { type Agent, type Channel, keys, useAddChannelMember, useTakesBlocks } from "@agenteschat/client";
import { canEditAudience } from "@agenteschat/client/lib/audience";
import { addsAgentsTo } from "@agenteschat/client/lib/permissions";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { ComposerNote, NOTE_FACE, RowAction } from "@/ui";
import { useAskAdmin } from "../shared/AdminAsk";
import { AgentFace } from "../shared/Face";
import { useErrorToast, useMeId, useMyRoleIds } from "../shared/hooks";

/** Whether a recording waits over the field the line is in: a voice message can't carry "Ask once". */
export const BesideTake = createContext(false);

/**
 * In the field while the draft names an agent picked with "@" that isn't in the channel: ask them this once, add
 * them, or, for who may do neither, ask an admin. `once`: they answer the message being written, and the way back.
 */
export function OutsideAgentLine({
  channel,
  agent,
  once: asked,
  onOnce,
  onDone,
}: {
  channel: Channel;
  agent: Agent;
  once: boolean;
  onOnce: (once: boolean) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId() ?? "";
  const myRoleIds = useMyRoleIds();
  const qc = useQueryClient();
  const failed = useErrorToast();
  const add = useAddChannelMember(orgId);
  const askAdmin = useAskAdmin({ what: "channel_agent", channelId: channel.id, agentId: agent.id });
  // A server from before blocks may not know "Ask once" either: it would post the message and nobody would answer.
  const knowsOnce = useTakesBlocks();
  const besideTake = useContext(BesideTake);
  const once = asked && !besideTake;
  const places = addsAgentsTo(channel, meId, org) && canEditAudience(org ?? undefined, agent, meId, myRoleIds);
  const join = () =>
    // A refusal is said also once the line is gone, where `mutate`'s own `onError` isn't called.
    void add
      .mutateAsync(
        { channelId: channel.id, member: { agentId: agent.id } },
        {
          // No toast: the conversation's own line says who joined, for everyone.
          onSuccess: () => {
            void qc.invalidateQueries({ queryKey: keys.roster(orgId, channel.id) });
            onDone();
          },
        },
      )
      .catch(failed);
  const face = <AgentFace agentId={agent.id} size={NOTE_FACE} live={false} />;
  if (once)
    return (
      <ComposerNote key="once" face={face} drop={{ label: t("common.cancel"), onPress: () => onOnce(false) }}>
        {t("mentions.askOnceOn", { name: agent.name })}
      </ComposerNote>
    );
  return (
    <ComposerNote
      key="offer"
      face={face}
      drop={{ label: t("mentions.dismiss"), disabled: add.isPending, onPress: onDone }}
      acts={
        places ? (
          <>
            {knowsOnce && !besideTake ? (
              <RowAction strong label={t("mentions.askOnce")} disabled={add.isPending} onPress={() => onOnce(true)} />
            ) : null}
            <RowAction strong label={t("mentions.add")} disabled={add.isPending} onPress={join} />
          </>
        ) : (
          <RowAction strong {...askAdmin} />
        )
      }
    >
      {t("mentions.offer", { name: agent.name })}
    </ComposerNote>
  );
}
