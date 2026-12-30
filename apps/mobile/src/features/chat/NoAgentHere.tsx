import type { Channel, RosterMember } from "@agenteschat/client";
import { managesChannel } from "@agenteschat/client/lib/permissions";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, EmptyState } from "@/ui";
import { router } from "@/ui/navigation";
import { useOpenDm } from "../new/useOpenDm";
import { AgentFace } from "../shared/Face";
import { useEmptyLook } from "../shared/FirstUse";
import { useDirectory, useMeId } from "../shared/hooks";
import { channelMembersHrefs } from "./members";

/**
 * An empty channel with no agent in it, as on the web: that no agent is there yet (alone in it, the title; with other
 * people, who can say hi back, the line), "Add an agent" for who may add one, and the right hand's own conversation.
 */
export function NoAgentHere({ channel, members }: { channel: Channel; members: RosterMember[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const meId = useMeId();
  const rightHand = rightHandOf(useDirectory().agents);
  const openDm = useOpenDm();
  const look = useEmptyLook();
  const alone = members.every((m) => m.id === meId);
  const adds = org ? managesChannel(channel, meId, org) : false;
  return (
    <EmptyState
      size="panel"
      agent={look}
      title={t(alone ? "chat.noAgentChannel" : "chat.sayHiChannel", { channel: channel.name })}
      {...(adds ? { subtitle: t("chat.noAgentText") } : {})}
      {...(adds || rightHand
        ? {
            action: (
              <View style={styles.actions}>
                {adds ? (
                  <Button
                    variant="primary"
                    size="md"
                    label={t("invites.addAgent")}
                    onPress={() => router.push(channelMembersHrefs.add(channel.id))}
                  />
                ) : null}
                {rightHand ? (
                  <Button
                    variant="secondary"
                    size="md"
                    label={t("members.arrival.talkTo", { name: rightHand.name })}
                    leading={() => <AgentFace agentId={rightHand.id} size={20} />}
                    onPress={() => void openDm({ agentId: rightHand.id })}
                  />
                ) : null}
              </View>
            ),
          }
        : {})}
    />
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
});
