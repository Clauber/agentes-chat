import { statusEndNote } from "@agenteschat/client/lib/presence";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { GroupedList, GroupedRow, Text } from "@/ui";
import { useInCallText } from "../calls/entry";
import { usePresenceOf } from "./hooks";

/**
 * How another person is (ADR 0084), over the options of a DM with them: the call they are in, then their line whole,
 * led by their emoji, and when it clears; nothing without either.
 */
export function PersonStatus({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const status = usePresenceOf().person(userId)?.status;
  const inCall = useInCallText("person", userId);
  if (!status && !inCall) return null;
  const ends = status ? statusEndNote(t, i18n.language || "en", status.until, false) : null;
  return (
    <GroupedList>
      {inCall ? <GroupedRow icon="call" label={inCall} labelLines={0} /> : null}
      {status ? (
        <GroupedRow
          {...(status.emoji
            ? { logo: <Text style={styles.emoji}>{status.emoji}</Text> }
            : { icon: "message" as const })}
          label={status.text}
          labelLines={0}
          {...(ends ? { sub: ends, subLines: 0 } : {})}
        />
      ) : null}
    </GroupedList>
  );
}

const styles = StyleSheet.create({ emoji: { fontSize: 20, lineHeight: 24 } });
