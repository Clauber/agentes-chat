import { bodyTones } from "@agenteschat/ui/agent/engine";
import { useContext } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { Icon, type IconName } from "./Icon";
import { TILE_TINTS, type TileTint } from "./icons.sf";
import { MarkIcon } from "./MarkIcon";
import { OnCard } from "./on-card";
import { ditherPaths, roleMarkFit } from "./role-mark";
import { useTheme } from "./theme";

/** A mark or a small face leading a list row, in the row's 36 column (`GROUPED_ROW.lead`). */
export const ROW_TILE = 30;

const ON_TILE = "#ffffff";
/** The glyph's one-point shadow, as a role's mark has it (`RoleMark`): white reads on the dither's light cells too. */
const SHADOW = "rgba(0,0,0,0.22)";

/**
 * Each subject's color in the agents' own palette (`AGENT_GRADIENTS`), so a tile is a sibling of the faces beside it.
 * Red (alerts, removing) and brown (pages) have no agent color and keep their own hue, dithered the same way; "agent"
 * is `sky`, the workspace's accent when it has one.
 */
const TILE_COLORS: Record<TileTint, string> = {
  red: "#e0453a",
  orange: "amber",
  yellow: "amber",
  green: "green",
  teal: "teal",
  cyan: "#1a9bd6",
  blue: "#0a72e0",
  indigo: "indigo",
  purple: "violet",
  pink: "rose",
  brown: "#9a6b3f",
  gray: "graphite",
  agent: "sky",
};

/**
 * An icon in a rounded square. On a screen's paper (ADR 0339) color belongs to people, agents and files, so it is the
 * line icon in ink on a soft plate. In a conversation it is the subject's color (`TILE_TINTS`, graphite where it has
 * none, red for a destructive row) in the agents' body dither, as a role's mark draws it (`RoleMark`, `ditherPaths`),
 * cornered like a face (30%), with our line icon in white over its one-point shadow.
 */
export function IconTile(props: IconTileProps) {
  return useTheme().paper ? <PlainTile {...props} /> : <DitheredTile {...props} />;
}

function PlainTile({ icon, size = ROW_TILE, danger = false, mark = null }: IconTileProps) {
  const { colors } = useTheme();
  const ground = useContext(OnCard) ? colors.sunken : colors.raised;
  const color = danger ? colors.danger : colors.ink2;
  const glyph = Math.round(size * 0.58);
  return (
    <View
      style={[
        styles.tile,
        styles.center,
        { width: size, height: size, borderRadius: Math.round(size * 0.3), backgroundColor: ground },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {mark ? (
        <MarkIcon uri={mark} fallback={icon} size={glyph} color={color} />
      ) : (
        <Icon name={icon} size={glyph} color={color} />
      )}
    </View>
  );
}

interface IconTileProps {
  icon: IconName;
  size?: number;
  danger?: boolean;
  /** Its color when the subject's isn't the icon's own (what always asks for approval: orange). */
  tint?: TileTint;
  /** A one-color brand logo's address, drawn in the symbol's box and color: `icon` while it has none or fails to load. */
  mark?: string | null;
}

function DitheredTile({ icon, size = ROW_TILE, danger = false, mark = null, tint }: IconTileProps) {
  const color = TILE_COLORS[danger ? "red" : (tint ?? TILE_TINTS[icon] ?? "gray")];
  const { cells, icon: glyph } = roleMarkFit(size);
  const tones = bodyTones(color);
  const drawn = (ink: string) =>
    mark ? (
      <MarkIcon uri={mark} fallback={icon} size={glyph} color={ink} own />
    ) : (
      <Icon name={icon} size={glyph} color={ink} own />
    );
  return (
    <View
      style={[styles.tile, { width: size, height: size, borderRadius: Math.round(size * 0.3) }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size} viewBox={`0 0 ${cells} ${cells}`} style={StyleSheet.absoluteFill}>
        {/* The middle tone under the runs: no light seam where two rows meet on a fractional point. */}
        <Rect x={0} y={0} width={cells} height={cells} fill={tones[2]} />
        {ditherPaths(color, cells).map((p) => (
          <Path key={p.fill} d={p.d} fill={p.fill} />
        ))}
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.center, styles.shadow]}>{drawn(SHADOW)}</View>
      <View style={[StyleSheet.absoluteFill, styles.center]}>{drawn(ON_TILE)}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { overflow: "hidden", borderCurve: "continuous" },
  center: { alignItems: "center", justifyContent: "center" },
  shadow: { top: 1, bottom: -1 },
});
