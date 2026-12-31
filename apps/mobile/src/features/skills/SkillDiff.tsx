import type { SkillText } from "@agenteschat/client/lib/skills";
import { diffLines } from "@agenteschat/ui/diff";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Text } from "@/ui";
import { SHEET_GAP, SPACE } from "@/ui/rhythm";
import { ProseDiff } from "../shared/ProseDiff";

/** What changes in a skill's text: when it is for and how it is done, each only where it changed. */
export function SkillDiff({ before, after }: { before: SkillText; after: SkillText }) {
  const { t } = useTranslation();
  const when = useMemo(
    () => (before.description === after.description ? null : diffLines([before.description], [after.description])),
    [before.description, after.description],
  );
  const how = useMemo(
    () => (before.body === after.body ? null : diffLines(before.body.split("\n"), after.body.split("\n"))),
    [before.body, after.body],
  );
  if (!when) return how ? <ProseDiff lines={how} /> : <Quiet>{t("skills.diff.same")}</Quiet>;
  return (
    <View style={styles.parts}>
      <View style={styles.part}>
        <Quiet>{t("skills.description")}</Quiet>
        <ProseDiff lines={when} />
      </View>
      {how ? (
        <View style={styles.part}>
          <Quiet>{t("skills.one.text")}</Quiet>
          <ProseDiff lines={how} />
        </View>
      ) : null}
    </View>
  );
}

const Quiet = ({ children }: { children: string }) => (
  <Text variant="small" tone="muted">
    {children}
  </Text>
);

const styles = StyleSheet.create({ parts: { gap: SHEET_GAP }, part: { gap: SPACE[2] } });
