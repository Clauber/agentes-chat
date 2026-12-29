import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { DOCK, type DockShape, Icon, type IconName, PressScale, useReducedMotion, useTheme } from "@/ui";
import { FADE_IN } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { AgentFace } from "../../shared/Face";

/** Whom the glass asks about what is in one's hands: the file's agent (`useFileDock`), by its face. */
export interface GlassAsk {
  agentId: string;
  /** "Ask Flor for a change". */
  label: string;
  onPress: () => void;
}

/** The glass while it holds tools: as tall as the conversation's field with one line in it. */
export const TOOLS_H = 52;
/** A tool, and what lights in it: two lit side by side stay two. */
const TOOL = 42;
const PLATE = 38;
/** The agent's face among them. */
const FACE = 28;

/**
 * The glass at a file's foot (`Dock`, ADR 0339) holding tools for what is in one's hands, over the keyboard or alone.
 * `key` says which tools: under another one, the glass turns into them where it stands.
 */
export const toolsShape = (key: string, content: ReactNode): DockShape => ({
  key,
  height: TOOLS_H,
  side: DOCK.keys.side,
  content,
});

/** The row over the glass's own while there is one. */
export const ROW_H = 50;

/**
 * The glass's own row (`children`) with another over it for the tool in use or for what is chosen: inks, colours.
 * `tall`: how tall that is, when it isn't one row (`ROW_H`).
 */
export function GlassRows({ over, tall = ROW_H, children }: { over: ReactNode; tall?: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <View style={styles.rows}>
      {over ? (
        <Animated.View entering={reduced ? undefined : FADE_IN} style={{ height: tall }}>
          {over}
        </Animated.View>
      ) : null}
      {children}
    </View>
  );
}

/** The tools, along the whole glass. */
export function GlassTools({ children }: { children: ReactNode }) {
  return (
    <View accessibilityRole="toolbar" style={styles.row}>
      {children}
    </View>
  );
}

/**
 * One tool: its mark in the middle, lit while it is in effect. `disabled`: it does nothing to what is in one's hands,
 * and keeps its place for when it does. `children`: a drawing of its own (letters, a face).
 */
export function GlassTool({
  icon,
  label,
  on = false,
  disabled = false,
  onPress,
  children,
}: {
  icon?: IconName;
  label: string;
  on?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <PressScale
      to={0.9}
      haptic={false}
      // Nothing scrolls here: it answers as the finger lands.
      unstable_pressDelay={0}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on, disabled }}
      hitSlop={SLOP}
      style={styles.tool}
      contentStyle={styles.middle}
    >
      {on ? <View style={[styles.plate, { backgroundColor: colors.tonal }]} /> : null}
      {icon ? <Icon name={icon} size={22} color={disabled ? colors.label3 : colors.ink} /> : children}
    </PressScale>
  );
}

/** The file's agent among the tools. */
export function GlassAsks({ agentId, label, onPress }: GlassAsk) {
  return (
    <GlassTool label={label} onPress={onPress}>
      <AgentFace agentId={agentId} size={FACE} live={false} />
    </GlassTool>
  );
}

/** The file's agent at the start of the glass, beside words. `reach`: how far around the face its touch goes. */
export function AskFace({ agentId, label, size, reach, onPress }: GlassAsk & { size: number; reach: number }) {
  return (
    <PressScale
      to={0.9}
      haptic={false}
      unstable_pressDelay={0}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={reach}
      ripple={{ borderless: true, radius: size / 2 + reach }}
      fill={false}
    >
      <AgentFace agentId={agentId} size={size} live={false} />
    </PressScale>
  );
}

interface GlassInkProps {
  label: string;
  /** Beside words, a field's own button. */
  size?: number;
  onPress: () => void;
}

/** What ends it, in ink at the glass's end. */
export const GlassDone = (props: GlassInkProps) => <GlassInk {...props} icon="check" />;

/** The one strong button in the glass, in ink at its end. */
export function GlassInk({ icon, label, size = PLATE, onPress }: GlassInkProps & { icon: IconName }) {
  const { colors } = useTheme();
  return (
    <PressScale
      to={0.9}
      haptic={false}
      unstable_pressDelay={0}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={SLOP}
      ripple={{ color: colors.bg }}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.ink }}
      contentStyle={styles.middle}
    >
      <Icon name={icon} size={18} color={colors.bg} weight="semibold" />
    </PressScale>
  );
}

/** A tool reaches the glass's edges, up and down. */
const SLOP = { top: (TOOLS_H - TOOL) / 2, bottom: (TOOLS_H - TOOL) / 2 };
const styles = StyleSheet.create({
  // Its own row stands at its foot, where it was before the other came over it.
  rows: { flex: 1, justifyContent: "flex-end" },
  row: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACE[2],
  },
  // On a narrow phone they give way together, never one of them past the edge.
  tool: { flex: 1, maxWidth: TOOL, height: TOOL, borderRadius: TOOL / 2 },
  middle: { alignItems: "center", justifyContent: "center" },
  plate: {
    position: "absolute",
    top: (TOOL - PLATE) / 2,
    alignSelf: "center",
    width: PLATE,
    height: PLATE,
    borderRadius: PLATE / 2,
  },
});
