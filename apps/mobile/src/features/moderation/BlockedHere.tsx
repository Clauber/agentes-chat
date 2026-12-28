import { useTakesBlocks } from "@agenteschat/client";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EventPill, EventPillAction, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import type { OptionRow } from "../chat/sheets";
import { useDirectory, useMeId } from "../shared/hooks";
import { useBlocks } from "./hooks";

/** In the field's place, in the direct conversation with somebody I blocked: that, and the way back (ADR 0347). */
export function BlockedHere({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const name = useDirectory().nameOf({ type: "person", id: userId });
  const { unblock, pending } = useBlocks();
  return (
    <View style={styles.here}>
      <Text variant="small" tone="muted" style={styles.words}>
        {t("moderation.block.blocked", { name })}
      </Text>
      <Button
        variant="text"
        size="sm"
        centered
        label={t("moderation.block.undo")}
        disabled={pending}
        onPress={() => unblock(userId)}
      />
    </View>
  );
}

/** A message of somebody I blocked, among the others: one line, and the message itself for who asks for it. */
export function FoldedMessage({ onShow }: { onShow: () => void }) {
  const { t } = useTranslation();
  return (
    <EventPill mark="eyeoff" actions={<EventPillAction label={t("moderation.block.show")} onPress={onShow} />}>
      {t("moderation.block.foldedLine")}
    </EventPill>
  );
}

/** The last row of a person's direct conversation's options: blocking them, or undoing it. Null where neither is. */
export function useBlockRow(personId: string | null): OptionRow | null {
  const { t } = useTranslation();
  const meId = useMeId();
  const takes = useTakesBlocks();
  const name = useDirectory().nameOf({ type: "person", id: personId });
  const { blocked, unblock, pending } = useBlocks();
  if (!personId || personId === meId || !takes) return null;
  const is = blocked.has(personId);
  return {
    key: "block",
    icon: "hand",
    sf: "hand.raised",
    label: t(is ? "moderation.block.undoName" : "moderation.block.action", { name }),
    danger: !is,
    disabled: pending,
    onPress: () => (is ? unblock(personId) : router.push({ pathname: "/block-person", params: { userId: personId } })),
  };
}

const styles = StyleSheet.create({
  // One line while it fits, the button under the words where a long name fills it.
  here: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    columnGap: SPACE[2],
    paddingVertical: SPACE[2],
  },
  words: { textAlign: "center", flexShrink: 1 },
});
