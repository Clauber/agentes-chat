import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { Image } from "expo-image";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { CARD_PAD, ComputerSky, Glass, type IconName, LineIcon, PixelOrbit, Text, useFontScale, useTheme } from "@/ui";
import { withAlpha } from "@/ui/palette";
import { DOCK_HANG, EdgeDock } from "./EdgeDock";
import { coverFrame } from "./logic";

/** The agent's screen switched off: a device's dark glass, whatever the app's theme. */
const SCREEN_OFF = "#101010";
const ON_SCREEN = { ink: "#f1f1f3", muted: "#9d9da4" };

/** The last picture of the agent's computer (base64 JPEG) while its full screen is open: what its covers stand on. */
export const LastPictureContext = createContext<string | null>(null);

/** That picture filling its box, `dim` where the computer can't be reached. */
export function LastPicture({ data, dim = false }: { data: string; dim?: boolean }) {
  const source = useMemo(() => ({ uri: `data:image/jpeg;base64,${data}` }), [data]);
  return (
    <Image
      source={source}
      cachePolicy="none"
      contentFit="cover"
      contentPosition="left top"
      style={[StyleSheet.absoluteFill, { opacity: dim ? 0.2 : 0.6 }]}
      accessible={false}
    />
  );
}

/** Words over a picture stand on a card of glass, so they read whatever is under them. */
function OnGlass({ children }: { children: ReactNode }) {
  const { shadows } = useTheme();
  return (
    <View style={[styles.lift, { boxShadow: shadows.e2 }]}>
      <Glass style={styles.card}>{children}</Glass>
    </View>
  );
}

/**
 * The stage with nothing live on it: the screen itself says what it is and why, in the screen's shape. Switched off it
 * is dark; on its way, the agent's sky with its pixel spinner; over either, the last picture of it
 * (`LastPictureContext`) when there is one. Its one action rides the screen's capsule (`EdgeDock`): across the bottom
 * edge, or inside it when it fills the live screen's box. `clear` dims the live picture instead of covering it (a switch
 * between watching and control, a question). Over a picture in sight the words sit on glass.
 */
export function Cover({
  icon,
  art,
  spinner = false,
  sky = false,
  color = "sky",
  text,
  help,
  action,
  fill = false,
  clear = false,
}: {
  icon?: IconName;
  art?: ReactNode;
  spinner?: boolean;
  /** The agent's sky behind it, at the screen's shape (a screen opening). */
  sky?: boolean;
  color?: AgentColorName;
  text: string;
  help?: string;
  /** Dimmed: buttons on its glass. Otherwise one of the capsule's (`DockText`). */
  action?: ReactNode;
  /** Over the live screen's box, filling it. */
  fill?: boolean;
  /** Dimmed, not covered: the picture under it stays in sight (a switch between watching and control, a question). */
  clear?: boolean;
}) {
  const { colors: c, scheme } = useTheme();
  const last = useContext(LastPictureContext);
  const [stageWidth, setStageWidth] = useState(0);
  // Keep the same reading width as type grows, up to the available space inside the cover.
  const textWidth = 300 * Math.max(1, useFontScale());
  // The screen switched off is dark in both themes.
  const off = !clear && !sky;
  // On the words' first line, however many a long name makes them.
  const lead = spinner ? (
    <LineIcon variant="subhead" size={16} mark>
      <PixelOrbit color={color} size={16} />
    </LineIcon>
  ) : icon ? (
    <LineIcon variant="subhead" name={icon} size={16} color={off ? ON_SCREEN.ink : c.ink} />
  ) : null;

  const words = (
    <>
      {art}
      <View style={styles.row}>
        {lead}
        <Text variant="subhead" style={[styles.text, { color: off ? ON_SCREEN.ink : c.ink }]}>
          {text}
        </Text>
      </View>
      {help ? (
        <Text variant="small" style={[styles.center, { color: off ? ON_SCREEN.muted : c.muted }]}>
          {help}
        </Text>
      ) : null}
    </>
  );

  if (clear) {
    return (
      <View style={[styles.cover, StyleSheet.absoluteFill, { backgroundColor: withAlpha(c.bg, 0.3) }]}>
        <OnGlass>
          {words}
          {/* A button keeps to its own start; its box is what the card centers. */}
          {action ? <View>{action}</View> : null}
        </OnGlass>
      </View>
    );
  }

  const screen = (
    <View
      onLayout={fill ? undefined : (e) => setStageWidth(e.nativeEvent.layout.width)}
      style={[
        styles.cover,
        fill ? StyleSheet.absoluteFill : styles.stage,
        !fill && coverFrame(stageWidth),
        !fill && Boolean(action) && styles.aboveDock,
        { backgroundColor: sky ? c.sunken : SCREEN_OFF },
        // The switched-off glass is nearly the dark page's own color: its edge drawn, so the screen keeps its shape.
        !fill && !sky && scheme === "dark" ? { borderWidth: 1, borderColor: c.line2 } : null,
      ]}
    >
      {last ? (
        <LastPicture data={last} dim={!sky} />
      ) : sky ? (
        <ComputerSky color={color} style={StyleSheet.absoluteFill} />
      ) : null}
      {last && sky ? <OnGlass>{words}</OnGlass> : <View style={[styles.say, { maxWidth: textWidth }]}>{words}</View>}
      {fill && action ? <EdgeDock inside>{action}</EdgeDock> : null}
    </View>
  );
  if (fill || !action) return screen;
  return (
    <View style={styles.docked}>
      {screen}
      <EdgeDock>{action}</EdgeDock>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: "center" },
  // One that fills the live screen's box is clipped by it, whatever its corners.
  cover: {
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    padding: CARD_PAD,
  },
  stage: { borderRadius: 20 },
  aboveDock: { paddingBottom: CARD_PAD + DOCK_HANG },
  // The capsule's hang and a little air, as the live screen's.
  docked: { marginBottom: DOCK_HANG + 12 },
  say: { alignItems: "center", gap: 8, width: "100%" },
  lift: { maxWidth: "100%", borderRadius: 14 },
  card: { alignItems: "center", gap: 10, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 8, flexShrink: 1 },
  text: { flexShrink: 1, fontWeight: "600", textAlign: "center" },
});
