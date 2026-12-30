import type { SkillDetail } from "@agenteschat/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedHeader, type IconName, LineIcon, Text } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { useColors } from "../shared/hooks";

/** As many as are named at first. */
const NAMED = 4;
/** Its own text, which the page already reads. */
const TEXT = "SKILL.md";

/**
 * The files a skill uses besides its own text: what it reads, and what runs on its agents' computers. One it can't
 * store is told only to who can do something about it.
 */
export function SkillFiles({ s, manages }: { s: SkillDetail; manages: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const [all, setAll] = useState(false);
  const files = s.files.filter((f) => f.path !== TEXT && f.status !== "ignored" && (manages || f.status === "stored"));
  if (files.length === 0) return null;
  const over = files.length - NAMED;
  return (
    <View>
      <View style={styles.heading}>
        <GroupedHeader>{t("skills.one.alsoUses")}</GroupedHeader>
      </View>
      <View style={styles.files}>
        {files.slice(0, all ? undefined : NAMED).map((f) => {
          const icon: IconName = f.status === "script" ? "code" : f.mime.startsWith("image/") ? "image" : "file";
          return (
            <View key={f.path} accessible style={styles.file}>
              <LineIcon name={icon} variant="small" size={18} color={c.muted} />
              <Text variant="small" style={styles.name}>
                {f.path}
                {f.status === "script" ? (
                  <Text variant="small" tone="muted">
                    {` · ${t("skills.runsOnPc")}`}
                  </Text>
                ) : null}
              </Text>
            </View>
          );
        })}
      </View>
      {over > 0 && !all ? (
        <View style={styles.more}>
          <Button
            variant="text"
            size="sm"
            muted
            label={t("skills.moreFiles", { count: over })}
            onPress={() => setAll(true)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { paddingHorizontal: SCREEN_X },
  files: { gap: SPACE[3], paddingHorizontal: PAGE_X },
  file: { flexDirection: "row", gap: SPACE[2] },
  name: { flex: 1, minWidth: 0 },
  more: { paddingHorizontal: PAGE_X, paddingTop: SPACE[1] },
});
