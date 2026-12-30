import { type ArtifactDetail, useFileUnread } from "@agenteschat/client";
import { activityText } from "@agenteschat/client/lib/activity";
import { textOrMedia } from "@agenteschat/client/lib/media";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet } from "react-native";
import { CHROME_MAX_SCALE, Count, Glass, Icon, PressScale, Text, TOUCH, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { nameInk, workingEntries } from "../../chat/logic";
import { Face } from "../../shared/Face";
import { useDirectory, useOrgId } from "../../shared/hooks";
import { agentLook } from "../../shared/logic";
import { MentionCount } from "../../shared/parts";
import { useFileRuns, useTalkMessages } from "./hooks";
import { talkKindOf, talkLine } from "./logic";

const FACE = 24;

/**
 * The way into a picture's or a video's conversation, in the viewer's bar at the foot (ADR 0208): the agent at work
 * there, else a bubble, the word and how many messages it holds, the ones that name this person in red. A screen reader
 * also hears what the agent is doing or the last thing said. On iOS a capsule of glass as tall as the buttons beside
 * it, on Android Material 3's tonal button in the floating toolbar.
 */
export function FileTalkButton({ file, onPress }: { file: ArtifactDetail | undefined; onPress: () => void }) {
  const { t } = useTranslation();
  const { colors: c, scheme } = useTheme();
  const dir = useDirectory();
  const talk = file?.conversation ?? null;
  const messages = useTalkMessages(talk);
  const runs = useFileRuns(file?.id ?? "", talk);
  const { mentions } = useFileUnread(useOrgId(), file?.id ?? "");
  const line = useMemo(() => {
    const entries = workingEntries(runs, [], (id) => dir.anyAgent(id)?.name ?? "");
    const agent = entries.find((e) => e.type === "agent");
    const last = messages.at(-1);
    return talkLine({
      count: talk?.count ?? messages.length,
      working: agent ? { agentId: agent.id, text: activityText(t, entries) } : null,
      last: last ? { name: dir.nameOf(last.author), text: textOrMedia(t, last.body, last.meta) } : null,
    });
  }, [runs, messages, talk?.count, dir, t]);

  const kind = talkKindOf(file);
  if (!kind) return null;
  const worker = line.state === "working" ? line.agentId : null;
  const agent = worker ? dir.agentById.get(worker) : undefined;
  const ink = agent ? nameInk(agentLook(agent).color, scheme === "dark") : c.agent;
  const words =
    line.state === "start" ? t("mobile.live.talk.start", { what: t(`live.conversation.this.${kind}`) }) : line.text;
  const said = [
    t(`live.conversation.title.${kind}`),
    words,
    line.count > 0 ? t("live.conversation.toggle", { count: line.count }) : null,
    mentions > 0 ? t("shell.unreadMentions", { count: mentions }) : null,
  ]
    .filter(Boolean)
    .join(", ");
  const pressing = {
    haptic: false,
    onPress,
    accessibilityRole: "button" as const,
    accessibilityLabel: said,
    accessibilityHint: t("mobile.live.talk.openHint"),
  };
  const content = (
    <>
      {worker ? (
        <Face who={{ type: "agent", id: worker }} size={FACE} live={false} mode="run" />
      ) : (
        <Icon name="chat" size={20} color={c.ink} />
      )}
      <Text
        variant={Platform.OS === "android" ? "label" : "title"}
        maxFontSizeMultiplier={CHROME_MAX_SCALE}
        numberOfLines={1}
        style={[styles.word, worker && { color: ink }]}
      >
        {t("live.conversation.button")}
      </Text>
      {mentions > 0 ? (
        <MentionCount count={mentions} />
      ) : line.count > 0 ? (
        <Count value={line.count} max={99} inverted fill={c.ink} color={c.bg} />
      ) : null}
    </>
  );
  return Platform.OS === "android" ? (
    <PressScale
      {...pressing}
      ripple={{ borderless: false }}
      style={[styles.tonal, { backgroundColor: c.tonal }]}
      contentStyle={styles.content}
    >
      {content}
    </PressScale>
  ) : (
    <PressScale {...pressing} style={styles.capsule}>
      <Glass liquid interactive={false} style={[styles.capsule, styles.content, styles.capsulePad]}>
        {content}
      </Glass>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  // iOS's capsule is as tall as the bar's buttons: 16 at its start, less past a count.
  capsule: { height: TOUCH, borderRadius: TOUCH / 2 },
  capsulePad: { paddingLeft: SPACE[4], paddingRight: SPACE[3] },
  // Material 3's tonal button: 48 tall, its icon 16 from its start and its word 24 from its end.
  tonal: { height: 48, borderRadius: 24, paddingLeft: SPACE[4], paddingRight: SPACE[6] },
  content: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: SPACE[2] },
  word: { flexShrink: 1 },
});
