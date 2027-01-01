import type { DriveFolder } from "@agenteschat/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { Button, Icon, PAGE_X, PressScale, Text, useReducedMotion } from "@/ui";
import { AMONG_OTHERS } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { useOpenBeside } from "../columns/store";
import { useColors } from "../shared/hooks";
import { useCardGrid } from "./card-grid";
import { folderRoute, openFolder } from "./folders";
import { foldersShown } from "./logic";

/**
 * The folders of where the person is, side by side over its files: a press opens one, a hold brings its menu. Past the
 * first few a quiet line under them unfolds the rest, so the files stay in sight.
 */
export function FolderCards({
  folders,
  onHold,
}: {
  folders: readonly DriveFolder[];
  onHold: (folder: DriveFolder) => void;
}) {
  const { t } = useTranslation();
  const { width, gap, across } = useCardGrid("folder");
  const [whole, setWhole] = useState(false);
  const moves = useReducedMotion() ? null : AMONG_OTHERS;
  if (folders.length === 0) return null;
  const shown = whole ? folders : foldersShown(folders);
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <View collapsable={false} style={styles.folders}>
        <View style={[styles.cards, { gap, width: across }]}>
          {shown.map((folder) => (
            <Animated.View key={folder.id} {...moves} style={{ width }}>
              <FolderCard folder={folder} onHold={onHold} />
            </Animated.View>
          ))}
        </View>
        {shown.length < folders.length ? (
          <View style={styles.rest}>
            <Button
              variant="text"
              size="sm"
              label={t("mobile.drive.allFolders", { count: folders.length })}
              onPress={() => setWhole(true)}
            />
          </View>
        ) : null}
      </View>
    </LayoutAnimationConfig>
  );
}

/** One of them. The folder open beside the list (ADR 0212) has an edge in ink, as a file's card has. */
function FolderCard({ folder, onHold }: { folder: DriveFolder; onHold: (folder: DriveFolder) => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const open = useOpenBeside(folderRoute(folder.id));
  return (
    <PressScale
      haptic={false}
      onPress={() => openFolder(folder.id)}
      onLongPress={() => onHold(folder)}
      accessibilityRole="button"
      accessibilityLabel={folder.name}
      accessibilityActions={[{ name: "menu", label: t("drive.folderMore", { name: folder.name }) }]}
      onAccessibilityAction={() => onHold(folder)}
      accessibilityState={{ selected: open }}
      style={[styles.card, { backgroundColor: c.raised }, open ? { boxShadow: `0px 0px 0px 2px ${c.ink}` } : null]}
      contentStyle={styles.inside}
    >
      <Icon name="drive" size={21} color={c.ink2} />
      <Text variant="cardTitle" numberOfLines={2} style={styles.name}>
        {folder.name}
      </Text>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  folders: { paddingTop: SPACE[2], paddingBottom: SPACE[1], paddingHorizontal: PAGE_X },
  // Two names side by side, one of them on two lines: both cards are as tall.
  cards: { flexDirection: "row", flexWrap: "wrap", alignItems: "stretch" },
  card: { flexGrow: 1, minHeight: 52, borderRadius: 18, borderCurve: "continuous" },
  inside: {
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    paddingVertical: SPACE[2],
    paddingHorizontal: SPACE[4],
  },
  name: { flex: 1, minWidth: 0 },
  rest: { alignItems: "center", paddingTop: SPACE[1] },
});
