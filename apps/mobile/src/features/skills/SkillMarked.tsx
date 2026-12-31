import type { SkillFileChange } from "@agenteschat/client";
import { type SkillText, skillBodyToRead } from "@agenteschat/client/lib/skills";
import { diffLines, diffWords } from "@agenteschat/ui/diff";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { DiffView, GroupedHeader, Text } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { MessageText } from "../chat/MessageText";
import { MarkedProse } from "../shared/ProseDiff";

/**
 * A skill's text with a change, or what a version changed, marked in it: when to use it (only while that changes), the
 * text whole, then the files that differ. `before` null: what came before is no longer kept, so the text as it was.
 */
export function SkillMarked({
  before,
  after,
  title,
  files = [],
}: {
  before: SkillText | null;
  after: SkillText;
  /** The skill's name, which its text often opens with and its page already says. */
  title: string;
  files?: readonly SkillFileChange[];
}) {
  const { t } = useTranslation();
  const body = skillBodyToRead(after.body, title);
  const when = useMemo(
    () =>
      before && before.description !== after.description ? diffWords(before.description, after.description) : null,
    [before, after.description],
  );
  return (
    <>
      {when ? (
        <>
          <View style={styles.heading}>
            <GroupedHeader>{t("skills.description")}</GroupedHeader>
          </View>
          <View style={styles.words}>
            <DiffView
              lines={when}
              words={{ added: t("skills.change.marksAdded"), removed: t("skills.change.marksRemoved") }}
            />
          </View>
        </>
      ) : null}
      <View style={[styles.words, styles.text]}>
        {before ? (
          <MarkedProse before={skillBodyToRead(before.body, title)} after={body} />
        ) : (
          <MessageText body={body} />
        )}
      </View>
      {files.length > 0 ? (
        <>
          <View style={styles.heading}>
            <GroupedHeader>{t("skills.files")}</GroupedHeader>
          </View>
          <View style={[styles.words, styles.files]}>
            {files.map((f) => (
              <FileChange key={f.path} {...f} />
            ))}
          </View>
        </>
      ) : null}
    </>
  );
}

/** A file a change leaves different: its lines, or why they aren't here. */
export function FileChange({ path, before, after, large }: Omit<SkillFileChange, "runs">) {
  const { t } = useTranslation();
  const what = large ? "changedFile" : before === null ? "newFile" : after === null ? "goneFile" : "changedFile";
  return (
    <View style={styles.file}>
      <Text variant="small">
        {path}
        <Text variant="small" tone="muted">
          {` · ${t(`skills.diff.${what}`)}`}
        </Text>
      </Text>
      {large ? (
        <Text variant="small" tone="muted">
          {t("skills.diff.tooLarge")}
        </Text>
      ) : (
        <DiffView lines={diffLines(before?.split("\n") ?? [], after?.split("\n") ?? [])} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { paddingHorizontal: SCREEN_X },
  words: { paddingHorizontal: PAGE_X },
  text: { paddingTop: SPACE[6] },
  files: { gap: SPACE[4] },
  file: { gap: SPACE[2] },
});
