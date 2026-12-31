import { type Issue, type IssueActivity, useIssueActivity, useIssueLive } from "@agenteschat/client";
import { whenAt } from "@agenteschat/client/lib/format";
import { issueEventText } from "@agenteschat/client/lib/issues";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { GroupedHeader, LineIcon, PAGE_X, SCREEN_X, SkeletonList, Text, useFontScale, useReducedMotion } from "@/ui";
import { SocialMark } from "@/ui/auth/SocialMarks";
import { AMONG_OTHERS } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { MessageText } from "../chat/MessageText";
import { MessageFiles } from "../files/MessageFiles";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useConnection, useDirectory, useOrgId } from "../shared/hooks";

/**
 * "Atividade": what happened to the task, the latest first, each with who did it and when, and the comments of before
 * its conversation among them. The page draws `rows` of them and more as its end comes near. One that couldn't load
 * says so with Retry (the task above it stays).
 */
export function IssueActivityFeed({ issue, rows }: { issue: Issue; rows: number }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const activity = useIssueActivity(orgId, issue.id);
  // A change from someone else (a person, an agent) shows up while the task is open.
  useIssueLive(orgId, useConnection(), issue);
  const latest = useMemo(() => [...(activity.data ?? [])].reverse(), [activity.data]);
  const reduced = useReducedMotion();
  return (
    <View>
      <View style={styles.head}>
        <GroupedHeader>{t("issues.activity")}</GroupedHeader>
      </View>
      {activity.isError && !activity.data ? (
        <LoadFailed error={activity.error} onRetry={() => void activity.refetch()} />
      ) : activity.isPending ? (
        <SkeletonList rows={2} />
      ) : latest.length === 0 ? (
        <Text variant="small" tone="muted" style={styles.none}>
          {t("issues.noActivity")}
        </Text>
      ) : null}
      {/* What comes while the task is open makes its room among the others; what was there when it loaded doesn't. */}
      <LayoutAnimationConfig skipEntering>
        {latest.slice(0, rows).map((a) => (
          <Animated.View key={a.id} {...(reduced ? {} : AMONG_OTHERS)}>
            {a.kind === "event" ? <Happened event={a} /> : <Comment said={a} />}
          </Animated.View>
        ))}
      </LayoutAnimationConfig>
    </View>
  );
}

const useWhenAt = () => {
  const { t, i18n } = useTranslation();
  return (iso: string) => whenAt(t, i18n.language, iso);
};

/** One change: who, what they did in the words the web has for it, and when at its end. */
function Happened({ event: a }: { event: IssueActivity }) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const c = useColors();
  const when = useWhenAt();
  // Done on GitHub by somebody with no account here: the author is only who linked the pull request.
  const login = a.textParams?.login;
  // Beside large letters the time takes too much of the line.
  const under = useFontScale() > CHROME_MAX_SCALE;
  return (
    <View accessible style={styles.row}>
      {login ? (
        <LineIcon variant="small" size={FACE}>
          <SocialMark provider="github" color={c.ink2} size={FACE - 4} />
        </LineIcon>
      ) : (
        <Doer who={a.author} />
      )}
      <View style={[styles.words, under ? null : styles.line]}>
        <Text variant="small" tone="muted" style={under ? null : styles.grow}>
          <Text variant="small" style={styles.name}>
            {login ?? dir.nameOf(a.author)}
          </Text>
          {` ${issueEventText(t, i18n.language, a, (who) => dir.nameOf(who))}`}
          {a.auto ? ` (${t("issues.auto")})` : ""}
        </Text>
        <Text variant="footnote" tone="muted">
          {when(a.createdAt)}
        </Text>
      </View>
    </View>
  );
}

/** What someone wrote on the task before it had a conversation, with its files as in the chat. */
function Comment({ said: a }: { said: IssueActivity }) {
  const dir = useDirectory();
  const when = useWhenAt();
  return (
    <View style={styles.row}>
      <Doer who={a.author} />
      <View style={styles.words}>
        <Text variant="small" tone="muted">
          <Text variant="small" style={styles.name}>
            {dir.nameOf(a.author)}
          </Text>
          {` ${when(a.createdAt)}`}
        </Text>
        {a.text ? <MessageText body={a.text} /> : null}
        {a.attachments?.length ? (
          <View style={styles.files}>
            <MessageFiles files={a.attachments.map((f) => ({ id: f.id, title: f.title, deleted: false }))} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Who did it, at the middle of the words' first line. */
function Doer({ who }: { who: IssueActivity["author"] }) {
  return (
    <LineIcon variant="small" size={FACE}>
      <Face who={who} size={FACE} live={false} />
    </LineIcon>
  );
}

const FACE = 24;
const styles = StyleSheet.create({
  head: { paddingHorizontal: SCREEN_X },
  none: { paddingHorizontal: PAGE_X },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACE[3],
    paddingHorizontal: PAGE_X,
    paddingVertical: SPACE[2] + 2,
  },
  words: { flex: 1, minWidth: 0 },
  line: { flexDirection: "row", alignItems: "baseline", gap: SPACE[3] },
  grow: { flex: 1, minWidth: 0 },
  name: { fontWeight: "600" },
  files: { marginTop: SPACE[2] },
});
