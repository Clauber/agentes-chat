import type { ReplyRef } from "@agenteschat/client";
import { clockAt } from "@agenteschat/client/lib/format";
import { quoteText } from "@agenteschat/client/lib/media";
import type { DraftQuote } from "@agenteschat/client/lib/quotes";
import { postedIso } from "@agenteschat/client/lib/timeline";
import { useContext } from "react";
import { type AccessibilityActionEvent, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { Icon, PersonAvatar, Pressable, Text } from "@/ui";
import { RADIUS } from "@/ui/radius";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { openLink } from "../links/open-link";
import { Face } from "../shared/Face";
import { useColors } from "../shared/hooks";
import { MyTintContext } from "./look";
import { useRowDirectory, useRowFolds } from "./row-data";
import { useRowEnv } from "./row-env";
import { withOpacity } from "./turn";

/** Where a quoted message is: what going to it needs. */
export type QuotedMessage = Pick<ReplyRef, "messageId" | "threadId">;

/** Another message's author inside one: their face and name. `onPress`: the name opens their page elsewhere. */
export function OriginalAuthor({
  author,
  name,
  ink,
  lines,
  onPress,
}: {
  author: ReplyRef["author"];
  name: string;
  ink?: string | undefined;
  lines?: number | undefined;
  onPress?: (() => void) | undefined;
}) {
  return (
    <View style={original.who}>
      {author.id ? (
        <Face who={author} size={16} live={false} />
      ) : (
        <PersonAvatar name={name.replace(/^@/, "")} size={16} />
      )}
      <Text
        variant="caption"
        tone="ink2"
        numberOfLines={lines}
        style={[original.name, ink ? { color: ink } : null]}
        {...(onPress ? { onPress, accessibilityRole: "link" as const } : {})}
      >
        {name}
      </Text>
    </View>
  );
}

/** What stands for an original that was deleted, by the mark of how it came here. */
export function Gone({ icon, ink }: { icon: "quote" | "replyTo" | "forward"; ink?: string | undefined }) {
  const { t } = useRowEnv();
  const c = useColors();
  return (
    <View style={original.who}>
      <Icon name={icon} size={14} color={ink ?? c.muted} />
      <Text variant="footnote" tone="muted" style={[styles.shrinks, ink ? { color: ink } : null]}>
        {t("channel.quoteGone")}
      </Text>
    </View>
  );
}

/** The card's ground: a step off what is around it, on my bubble of a light tint the page's color over it. */
function usePlate(ink: string | undefined) {
  const c = useColors();
  const onTint = useContext(MyTintContext);
  return { backgroundColor: ink ? `${ink}26` : onTint ? withOpacity(c.bg, 0.72) : c.plate };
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
  const dir = useRowDirectory();
  const color = ink ? { color: ink } : undefined;
  const from = source?.kind === "message" ? source : null;
  const gone = from?.deleted === true;
  const author = gone ? undefined : from?.author;
  const name = author ? dir.nameOf(author) || from?.authorName || t("mobile.chat.someone") : "";
  const at = from && author ? postedIso(from.messageId) : "";
  const facts = [at && clockAt(language, at), author && from?.editedSince && t("channel.edited")].filter(Boolean);
  const said = gone ? t("channel.quoteGone") : brief(text);
  const plate = [original.block, usePlate(ink), style];
  const inside = (
    <>
      {gone ? (
        <Gone icon="quote" ink={ink} />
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

/** What stands over a message's words: the message it answers, or words of its own said whole ("You asked: …"). */
export type Quoted = ReplyRef | string;

/**
 * What a message answers (the web's `ReplyCard`): who wrote it, when, and two lines of it. A tap goes to it, or opens
 * someone else's post where it is, whose author's name opens their profile there. `answering`: in the field, what the
 * message being written answers.
 */
export function ReplyCard({
  reply,
  onJump,
  ink,
  answering = false,
  style,
}: {
  reply: Quoted;
  onJump?: ((reply: ReplyRef) => void) | undefined;
  /** The words' colour on my solid bubble. */
  ink?: string | undefined;
  answering?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t, language } = useRowEnv();
  const dir = useRowDirectory();
  const answered = typeof reply === "string" ? null : reply;
  // Of somebody I blocked, the card says only that, as their message does (`FoldedMessage`).
  const folds = useRowFolds(answered?.author);
  const color = ink ? { color: ink } : undefined;
  const plate = [original.block, styles.reply, usePlate(ink), style];
  const words = (text: string, lines?: number) => (
    <Text variant="footnote" tone="muted" numberOfLines={lines} style={color}>
      {text}
    </Text>
  );
  if (!answered) return <View style={plate}>{words(reply as string)}</View>;
  if (answered.deleted) {
    return (
      <View style={plate}>
        <Gone icon="replyTo" ink={ink} />
      </View>
    );
  }
  const { url, authorUrl, messageId } = answered;
  // Someone else's post from an outside surface (`outsideQuotesOf`) has no message of ours: its author goes by handle.
  const name = messageId
    ? dir.nameOf(answered.author) || answered.authorName || t("mobile.chat.someone")
    : `@${answered.authorName}`;
  const profile = authorUrl ? () => openLink(authorUrl) : undefined;
  const at = messageId ? postedIso(messageId) : "";
  const excerpt = quoteText(t, answered);
  const label = folds
    ? t("moderation.block.foldedLine")
    : answering
      ? [t("channel.replyingTo", { name }), excerpt].filter(Boolean).join(". ")
      : t("channel.quoteOf", { name, excerpt });
  return (
    <Pressable
      onPress={() => (url ? openLink(url) : onJump?.(answered))}
      disabled={!url && !(messageId && onJump)}
      accessibilityRole={messageId ? "button" : url ? "link" : "text"}
      accessibilityLabel={label}
      // A screen reader reads the card as one link: the profile, a nested press, is reachable only as an action.
      {...(profile
        ? {
            accessibilityActions: [{ name: "profile", label: t("channel.openProfile", { name }) }],
            onAccessibilityAction: (e: AccessibilityActionEvent) => {
              if (e.nativeEvent.actionName === "profile") profile();
            },
          }
        : {})}
      style={({ pressed }) => [plate, styles.target, pressed && styles.pressed]}
    >
      {folds ? (
        words(label)
      ) : (
        <>
          <View style={[original.from, styles.oneLine]}>
            <OriginalAuthor author={answered.author} name={name} ink={ink} lines={1} onPress={profile} />
            {at ? (
              <Text variant="caption" tone="muted" style={color}>
                {clockAt(language, at)}
              </Text>
            ) : null}
          </View>
          {words(excerpt, 2)}
        </>
      )}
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
  // One line stands in the middle of its target.
  reply: { justifyContent: "center" },
  target: { minHeight: TOUCH },
  pressed: { opacity: 0.6 },
});
