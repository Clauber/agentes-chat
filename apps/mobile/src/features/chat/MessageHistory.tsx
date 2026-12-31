import { type Message, useMessageVersions } from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { dayAndTime } from "@agenteschat/client/lib/format";
import { namedMentions } from "@agenteschat/client/lib/markdown";
import { foldedChange, versionLines } from "@agenteschat/client/lib/message-history";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, DiffView, Pressable, SheetTitle, SkeletonList, slopOf, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { useSheetIfAny } from "../shared/SheetHost";
import { agentsByHandleIn } from "./logic";
import { useRowEnv } from "./row-env";

/** The line a caption stands on. */
const LINE = 16;
/** The author's face on the line over the versions. */
const FACE = 28;

/** Beside a message's time, or under its words where they hold none: its writer changed it. A tap shows every version. */
export function EditedMark({ message, ink }: { message: Message; ink?: string | undefined }) {
  const { t } = useRowEnv();
  const sheet = useSheetIfAny();
  const words = (
    <Text variant="caption" tone="muted" style={ink ? { color: ink } : undefined}>
      {t("channel.edited")}
    </Text>
  );
  if (!sheet) return words;
  return (
    <Pressable
      onPress={() => sheet.open(<MessageHistorySheet message={message} />)}
      accessibilityRole="button"
      accessibilityLabel={`${t("channel.edited")}. ${t("channel.editHistory")}`}
      hitSlop={slopOf(LINE)}
      style={({ pressed }) => pressed && styles.pressed}
    >
      {words}
    </Pressable>
  );
}

/** What a message said before each edit: its words now first, each version marked with what it changed. */
export function MessageHistorySheet({ message }: { message: Message }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const versions = useMessageVersions(orgId, message.id);
  const list = useMemo(() => {
    const agents = agentsByHandleIn(dir.agentById);
    const nameOf = (handle: string) => {
      const key = handle.toLowerCase();
      return agents.get(key)?.name ?? dir.memberByHandle.get(key)?.name;
    };
    return (versions.data ?? []).map((v) => ({ ...v, body: namedMentions(v.body, nameOf) }));
  }, [versions.data, dir]);
  return (
    <>
      <SheetTitle title={t("channel.editHistory")} />
      <View style={styles.author}>
        <Face who={message.author} size={FACE} live={false} />
        <Text variant="cardTitle" style={styles.name}>
          {dir.nameOf(message.author) || t("mobile.chat.someone")}
        </Text>
      </View>
      {versions.data && !isGone(versions.error) ? (
        list.map((v, i) => (
          <View key={v.at} style={styles.version}>
            <Text variant="footnote" tone="muted">
              {[dayAndTime(t, i18n.language, v.at), i === list.length - 1 && t("channel.original")]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            <Version text={v.body} before={list[i + 1]?.body ?? null} />
          </View>
        ))
      ) : versions.isError ? (
        <LoadFailed error={versions.error} onRetry={() => void versions.refetch()} />
      ) : (
        <SkeletonList rows={2} />
      )}
    </>
  );
}

/** One version: its words with what changed from the one before (`before` null: the first). A long one opens on it. */
function Version({ text, before }: { text: string; before: string | null }) {
  const { t } = useTranslation();
  const [whole, setWhole] = useState(false);
  const lines = useMemo(() => versionLines(before, text), [before, text]);
  const short = useMemo(() => (whole ? null : foldedChange(lines)), [lines, whole]);
  return (
    <>
      <DiffView lines={short ?? lines} words={{ added: t("proposals.added"), removed: t("proposals.removed") }} />
      {short ? (
        <View style={styles.more}>
          <Button variant="secondary" size="sm" label={t("channel.long.more")} onPress={() => setWhole(true)} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  author: { flexDirection: "row", alignItems: "center", gap: SPACE[3] },
  name: { flexShrink: 1 },
  version: { gap: SPACE[1] },
  more: { alignItems: "flex-start", marginTop: SPACE[1] },
  pressed: { opacity: 0.6 },
});
