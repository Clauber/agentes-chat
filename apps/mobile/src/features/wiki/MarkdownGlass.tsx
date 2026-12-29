import { useTranslation } from "react-i18next";
import { Keyboard, StyleSheet, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { type DockShape, Icon, Locked, OPTION_ROW, RowPressable, Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { GlassRows, GlassTool, GlassTools, TOOLS_H, toolsShape } from "../live-files/shared/GlassTools";
import { pathSaid } from "./logic";
import { type LinkTo, MARKS } from "./marks";

/**
 * The glass at the foot of a page written in Markdown (ADR 0339): its marks, and over them the pages a link being typed
 * may lead to. It stands there from the start, so nothing comes in while the keyboard moves.
 */
export function markdownShape({
  links,
  saving,
  onMark,
  onLink,
}: {
  links: LinkTo[];
  saving: boolean;
  onMark: (mark: (typeof MARKS)[number]) => void;
  onLink: (title: string) => void;
}): DockShape {
  const tall = links.length * OPTION_ROW.height;
  return {
    ...toolsShape(
      "markdown",
      <GlassRows over={tall ? <Links links={links} onLink={onLink} /> : null} tall={tall}>
        <Locked when={saving} style={styles.tools}>
          <Marks onMark={onMark} />
        </Locked>
      </GlassRows>,
    ),
    height: TOOLS_H + tall,
  };
}

function Marks({ onMark }: { onMark: (mark: (typeof MARKS)[number]) => void }) {
  const { t } = useTranslation();
  const up = useKeyboardState((state) => state.isVisible);
  return (
    <GlassTools>
      {MARKS.map((mark) => (
        <GlassTool key={mark.icon} icon={mark.icon} label={t(mark.label)} onPress={() => onMark(mark)} />
      ))}
      <GlassTool
        icon="keyboard"
        label={t("mobile.wiki.hideKeyboard")}
        disabled={!up}
        onPress={() => Keyboard.dismiss()}
      />
    </GlassTools>
  );
}

function Links({ links, onLink }: { links: LinkTo[]; onLink: (title: string) => void }) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  return links.map(({ key, title, folder }) => {
    const says = folder === null ? t("mobile.wiki.createLink", { title }) : title;
    const where = pathSaid(folder ?? "");
    return (
      <RowPressable
        key={key}
        accessibilityRole="button"
        accessibilityLabel={[says, where].filter(Boolean).join(", ")}
        onPress={() => onLink(title)}
        lit={{ inset: SPACE[1], corner: LIT_CORNER }}
        style={styles.link}
      >
        <Icon name={folder === null ? "plus" : "doc"} size={20} color={c.muted} />
        <Text variant="body" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.title}>
          {says}
        </Text>
        {where ? (
          <View style={styles.folder}>
            <Text variant="footnote" tone="muted" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
              {where}
            </Text>
          </View>
        ) : null}
      </RowPressable>
    );
  });
}

/** The glass's own corner, less how far in the lit box is. */
const LIT_CORNER = 23;

const styles = StyleSheet.create({
  tools: { height: TOOLS_H },
  link: {
    height: OPTION_ROW.height,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    paddingHorizontal: SPACE[4],
  },
  title: { flexShrink: 1 },
  // The page's name keeps its room before the folder's.
  folder: { flex: 1, minWidth: 0, alignItems: "flex-end" },
});
