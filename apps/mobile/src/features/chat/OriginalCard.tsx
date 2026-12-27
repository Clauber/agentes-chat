import type { ReplyRef } from "@agenteschat/client";
import { clockAt } from "@agenteschat/client/lib/format";
import type { DraftQuote } from "@agenteschat/client/lib/quotes";
import { postedIso } from "@agenteschat/client/lib/timeline";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { Icon, PersonAvatar, Pressable, Text } from "@/ui";
import { RADIUS } from "@/ui/radius";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { Face } from "../shared/Face";
import { useColors } from "../shared/hooks";
import { useRowDirectory } from "./row-data";
import { useRowEnv } from "./row-env";

/** Where a quoted message is: what going to it needs. */
export type QuotedMessage = Pick<ReplyRef, "messageId" | "threadId">;

/** Another message's author inside one: their face and name. */
export function OriginalAuthor({
  author,
  name,
  ink,
  lines,
}: {
  author: ReplyRef["author"];
  name: string;
  ink?: string | undefined;
  lines?: number | undefined;
}) {
  return (
    <View style={original.who}>
      {author.id ? <Face who={author} size={16} live={false} /> : <PersonAvatar name={name} size={16} />}
      <Text variant="caption" tone="ink2" numberOfLines={lines} style={[original.name, ink ? { color: ink } : null]}>
        {name}
      </Text>
    </View>
  );
}

/** Enough of a text to tell it from another by ear. */
const brief = (text: string) => {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > 100 ? `${line.slice(0, 100)}…` : line;
};

/**
 * A passage quoted from another message (the web's `PassageCard`): who wrote it, when, and its words, at most `lines`
 * of them; without the first two where only the words are known, and without any once the message is deleted
 * (ADR 0336). `note`: what is said about it, a line under it.
 */
export function PassageCard({
  source,
  text,
  lines,
  note = "",
  label = "",
  ink,
  onPress,
  style,
}: {
  source: DraftQuote["source"];
  text: string;
  /** Left out, the passage is whole, at the size of a message's words. */
  lines?: number;
  note?: string;
  /** What a screen reader hears before it. */
  label?: string;
  /** The words' colour on my solid bubble. */
  ink?: string | undefined;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { t, language } = useRowEnv();
  const c = useColors();
  const dir = useRowDirectory();
  const color = ink ? { color: ink } : undefined;
  const from = source?.kind === "message" ? source : null;
  const gone = from?.deleted === true;
  const author = gone ? undefined : from?.author;
  const name = author ? dir.nameOf(author) || from?.authorName || t("mobile.chat.someone") : "";
  const at = from && author ? postedIso(from.messageId) : "";
  const facts = [at && clockAt(language, at), author && from?.editedSince && t("channel.edited")].filter(Boolean);
  const said = gone ? t("channel.quoteGone") : brief(text);
  const plate = [original.block, { backgroundColor: ink ? `${ink}26` : c.plate }, style];
  const inside = (
    <>
      {gone ? (
        <View style={original.who}>
          <Icon name="quote" size={14} color={ink ?? c.muted} />
          <Text variant="footnote" tone="muted" style={[styles.shrinks, color]}>
            {said}
          </Text>
        </View>
      ) : (
        <>
          {author ? (
            <View style={[original.from, lines ? styles.oneLine : null]}>
              <OriginalAuthor author={author} name={name} ink={ink} lines={lines && 1} />
              {facts.map((fact) => (
                <Text key={String(fact)} variant="caption" tone="muted" style={color}>
                  {fact}
                </Text>
              ))}
            </View>
          ) : null}
          <Text
            variant={lines ? "footnote" : "body"}
            tone={lines ? "muted" : "ink"}
            numberOfLines={lines}
            selectable={!lines}
            style={color}
          >
            {lines ? text.replace(/\s+/g, " ") : text}
          </Text>
        </>
      )}
      {note ? (
        <Text variant="footnote" tone="ink" numberOfLines={1}>
          {note}
        </Text>
      ) : null}
    </>
  );
  if (!onPress) return <View style={plate}>{inside}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[label, name, ...facts, said, brief(note)].filter(Boolean).join(", ")}
      style={({ pressed }) => [plate, styles.target, pressed && styles.pressed]}
    >
      {inside}
    </Pressable>
  );
}

/** What another message's card is drawn with, whole (`ForwardedBlock`) or in a few lines. */
export const original = StyleSheet.create({
  from: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE[1] },
  who: { flexDirection: "row", alignItems: "center", gap: SPACE[1], flexShrink: 1 },
  name: { fontWeight: "600", flexShrink: 1 },
  block: {
    alignSelf: "stretch",
    gap: SPACE[1],
    paddingHorizontal: SPACE[3],
    paddingVertical: SPACE[2],
    borderRadius: RADIUS.md,
  },
});

const styles = StyleSheet.create({
  shrinks: { flexShrink: 1 },
  oneLine: { flexWrap: "nowrap" },
  target: { minHeight: TOUCH },
  pressed: { opacity: 0.6 },
});
