import type { Agent } from "@agenteschat/client";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { CHROME_MAX_SCALE, haptics, Icon, PressScale, SHEET_X, SideScroll, Text, useTheme } from "@/ui";
import { POP_IN } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { AgentFace } from "./Face";

const FACE = 52;
/** A face's column: a short name's room under it. */
const ROOM = 68;
/** The check on a chosen one's corner, how far it stands past the face, and the ring that parts it from the face. */
const CHECK = 20;
const PAST = SPACE[1];
const RING = 2;

/**
 * Agents to choose in a tray, several at once, as faces side by side: a tap checks one and the next takes them off, so
 * there is nothing to open and nothing to confirm. It runs past the tray's sides, and the last one in sight is cut there
 * when more wait.
 */
export function AgentStrip({
  agents,
  picked,
  onPick,
  label,
}: {
  agents: readonly Pick<Agent, "id" | "name">[];
  picked: readonly string[];
  /** The agent touched, and whether they are chosen from now on. */
  onPick: (agentId: string, on: boolean) => void;
  /** What they are chosen for, to a screen reader. */
  label: string;
}) {
  const { colors, reducedMotion } = useTheme();
  return (
    <SideScroll fade={null} accessibilityLabel={label} style={styles.strip} contentContainerStyle={styles.faces}>
      {agents.map((a) => {
        const on = picked.includes(a.id);
        return (
          <PressScale
            key={a.id}
            fill={false}
            // Its own tick, felt once.
            haptic={false}
            onPress={() => {
              haptics.selection();
              onPick(a.id, !on);
            }}
            accessibilityRole="checkbox"
            accessibilityLabel={a.name}
            accessibilityState={{ checked: on }}
            style={styles.tile}
            contentStyle={styles.tileIn}
          >
            <View>
              <AgentFace agentId={a.id} size={FACE} live={false} />
              {on ? (
                <Animated.View
                  {...(reducedMotion ? {} : { entering: POP_IN })}
                  style={[styles.check, { backgroundColor: colors.ink, borderColor: colors.bg }]}
                >
                  <Icon name="check" size={12} color={colors.bg} weight="semibold" />
                </Animated.View>
              ) : null}
            </View>
            <Text
              variant="footnote"
              tone={on ? "ink" : "muted"}
              numberOfLines={2}
              maxFontSizeMultiplier={CHROME_MAX_SCALE}
              style={styles.name}
            >
              {a.name}
            </Text>
          </PressScale>
        );
      })}
    </SideScroll>
  );
}

const styles = StyleSheet.create({
  strip: { marginHorizontal: -SHEET_X },
  // The first face stands on the tray's own side: its column is wider than it is.
  faces: { paddingHorizontal: SHEET_X - (ROOM - FACE) / 2, gap: SPACE[1], paddingVertical: SPACE[1] },
  tile: { width: ROOM },
  tileIn: { alignItems: "center", gap: SPACE[2] },
  check: {
    position: "absolute",
    right: -PAST - RING,
    bottom: -PAST - RING,
    width: CHECK + 2 * RING,
    height: CHECK + 2 * RING,
    borderRadius: CHECK / 2 + RING,
    borderWidth: RING,
    alignItems: "center",
    justifyContent: "center",
  },
  name: { textAlign: "center" },
});
