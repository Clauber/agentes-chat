import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { DOCK, type DockShape, IconButton, type IconName, PixelOrbit, SOFT_BUTTON, Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { CHOSEN_H, ChosenGlass, type ChosenWords } from "../shared/ChosenGlass";
import { type GlassAsk, GlassDone, GlassRows, GlassTool, GlassTools, ROW_H } from "../shared/GlassTools";
import type { Paints, Tone } from "./acts";
import { Dot, lookOf, ToneRow } from "./GlassRow";

/*
 * A canvas's glass (ADR 0196 §2, ADR 0339), in place of a bar of tools that never left: the tools while one draws and
 * puts things there, or what is chosen with what may be done to it.
 */

/** The tools, in the order they stand. The first of them stay on; the others put one thing there. */
export type Tool = "pointer" | "pen" | "forms" | "arrow";
export type Puts = "text" | "note" | "photo";
const TOOLS = [
  { key: "pointer", icon: "pointer", name: "select" },
  { key: "pen", icon: "draw", name: "pen" },
  { key: "forms", icon: "rect", name: "shapes" },
  { key: "arrow", icon: "arrowTool", name: "arrow" },
] as const satisfies readonly { key: Tool; icon: IconName; name: string }[];
const PUTS = [
  { key: "text", icon: "textTool" },
  { key: "note", icon: "note" },
  { key: "photo", icon: "photos" },
] as const satisfies readonly { key: Puts; icon: IconName }[];

/** The glass while it holds the tools, and `over` them what the one in use is set to. */
export const toolsShape = (over: ReactNode, tools: ReactNode): DockShape => ({
  key: "tools",
  height: CHOSEN_H + (over ? ROW_H : 0),
  side: SPACE[3],
  content: <GlassRows over={over}>{tools}</GlassRows>,
});

export function ToolsGlass({
  tool,
  sending,
  onTool,
  onPut,
  onClose,
}: {
  tool: Tool;
  /** A photo is on its way to the canvas. */
  sending: boolean;
  onTool: (tool: Tool) => void;
  onPut: (what: Puts) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <GlassTools>
      {TOOLS.map(({ key, icon, name }) => (
        <GlassTool
          key={key}
          icon={icon}
          label={t(`mobile.live.canvas.tools.${name}`)}
          on={key === tool}
          onPress={() => onTool(key)}
        />
      ))}
      {PUTS.map(({ key, icon }) =>
        key === "photo" && sending ? (
          <GlassTool key={key} disabled label={t("mobile.live.slides.tools.sending")} onPress={() => {}}>
            <PixelOrbit color="graphite" size={14} />
          </GlassTool>
        ) : (
          <GlassTool key={key} icon={icon} label={t(`mobile.live.canvas.tools.${key}`)} onPress={() => onPut(key)} />
        ),
      )}
      <IconButton soft icon="x" label={t("mobile.common.close")} onPress={onClose} />
    </GlassTools>
  );
}

/** The glass with things of the canvas chosen, the colours they may take over it while `tones` is open. */
export const thingShape = (over: ReactNode, content: ReactNode): DockShape => ({
  key: "thing",
  height: CHOSEN_H + (over ? ROW_H : 0),
  content: <GlassRows over={over}>{content}</GlassRows>,
});

/** What the glass paints: which part of the things, in which colour they are. */
export interface Painting {
  paint: Paints;
  tone: string | null;
  tones: readonly Tone[];
  onTone: (tone: string | null) => void;
}

/** What a colour is given to, in words. */
const PAINTS = {
  note: "live.canvas.bar.color",
  fill: "live.canvas.bar.fill",
  line: "live.canvas.bar.lineColor",
} as const satisfies Record<Paints, string>;

export function ThingTones({ paint, tone, tones, onTone }: Painting) {
  const { t } = useTranslation();
  return <ToneRow label={t(PAINTS[paint])} paint={paint} tones={tones} value={tone} onTone={onTone} />;
}

export function ThingGlass({
  words,
  ask,
  into,
  painting,
  onPaint,
  act,
  onMore,
  onDone,
}: {
  words: ChosenWords;
  ask: GlassAsk | null;
  /** What a tap on its words does: they are written, its file opens. */
  into: { hint: string; run: () => void } | null;
  painting: Painting | null;
  /** Opens its colours, or closes them. */
  onPaint: () => void;
  /** The one thing most done to it, besides. */
  act: { icon: IconName; label: string; run: () => void } | null;
  onMore: () => void;
  /** While one chooses one thing after another: that is all of them. */
  onDone: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const { over, shown, empty } = words;
  // Of one that says nothing yet, `shown` is what may be written there.
  const name = empty && over ? over : shown;
  return (
    <ChosenGlass words={words} ask={ask} onPress={into?.run ?? null} hint={into?.hint}>
      {painting ? (
        <IconButton
          soft
          icon="palette"
          mark={<Dot color={lookOf(painting.paint, painting.tone, c)} size={20} />}
          label={t(PAINTS[painting.paint])}
          onPress={onPaint}
        />
      ) : null}
      {act ? <IconButton soft icon={act.icon} label={act.label} onPress={act.run} /> : null}
      <IconButton soft icon="more" label={t("drive.folderMore", { name })} onPress={onMore} />
      {onDone ? <GlassDone label={t("mobile.common.done")} onPress={onDone} /> : null}
    </ChosenGlass>
  );
}

/** The glass while a touch on the canvas is waited for, and what for: a button at its end, and maybe one before it. */
export const waitsShape = (key: string, content: ReactNode): DockShape => ({ key, height: DOCK.height, content });

export function WaitsGlass({ says, start, end }: { says: string; start?: ReactNode; end: ReactNode }) {
  return (
    <View style={styles.waits}>
      {start ?? <View style={styles.none} />}
      <Text variant="cardTitle" numberOfLines={2} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.says}>
        {says}
      </Text>
      {end}
    </View>
  );
}

const styles = StyleSheet.create({
  waits: { flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE[3], paddingHorizontal: SPACE[2] },
  // The words stand in the middle of the glass, not of what the button leaves of it.
  none: { width: SOFT_BUTTON },
  says: { flex: 1, minWidth: 0, fontWeight: "500", textAlign: "center" },
});
