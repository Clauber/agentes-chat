import { gradientOf, mixHex } from "@agenteschat/ui/agent/engine";
import { memo, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { css, steps } from "react-native-reanimated";
import { useLivePaused } from "@/agent/live";
import { loopStyle } from "@/agent/loop";
import { SkyField, type SkyLook } from "@/sky/PixelSky";
import { AgentAvatar, type AgentLookInput, useReducedMotion } from "@/ui";
import { bodyBox } from "./head";

/** The night every agent's color tints. */
const DARK = "#070912";
/** How much of its color the night's two ends take: at the ground, and far over it. */
const TINT = { low: 0.16, high: 0.68 } as const;
/** How far over the frame the night goes on: what shows is its lower part. */
const OVER = 40;
/** The agent's body, across, and how far its feet stand from the frame's foot. */
const BODY = 64;
const FEET = 30;

/** Where its stars stand, in hundredths of the frame. Every third is a bright one, which twinkles. */
const STARS = [
  [12, 18],
  [24, 40],
  [38, 14],
  [57, 26],
  [71, 12],
  [83, 34],
  [91, 16],
  [47, 44],
  [6, 52],
  [94, 56],
] as const;
const TWINKLE_MS = 3600;
const TWINKLE = css.keyframes({ 0: { opacity: 0.75 }, 0.5: { opacity: 0.2 }, 1: { opacity: 0.75 } });
const STAR = 4;

/**
 * An agent's computer with nothing on it: the night in the agent's own color, dark in both themes as a screen that rests
 * is, and the agent at its foot, asleep or only waiting.
 */
export const AgentNight = memo(function AgentNight({
  agent,
  asleep,
  width,
  height,
}: {
  agent: AgentLookInput;
  asleep: boolean;
  width: number;
  height: number;
}) {
  const look = useNight(agent.color);
  const reduced = useReducedMotion();
  const paused = useLivePaused();
  return (
    <View style={[styles.night, { backgroundColor: look.surface }]}>
      <SkyField look={look} width={width} height={height + OVER} melt={0} style={styles.field} />
      {STARS.map(([x, y], i) => {
        const bright = i % 3 === 0;
        return (
          <Animated.View
            key={x}
            style={[
              styles.star,
              { left: `${x}%`, top: `${y}%`, opacity: bright ? 0.75 : 0.35 },
              bright && !reduced ? loopStyle(TWINKLE, TWINKLE_MS, steps(4), -i * 730, paused) : null,
            ]}
          />
        );
      })}
      <View style={styles.feet}>
        <AgentAvatar
          agent={agent}
          size={bodyBox(BODY, Boolean(agent.accessory && agent.accessory !== "none"))}
          mode={asleep ? "sleep" : "idle"}
          framed={false}
          ground="dark"
        />
      </View>
    </View>
  );
});

function useNight(color: AgentLookInput["color"]): SkyLook {
  const [, deep] = gradientOf(color);
  return useMemo(
    () => ({
      hour: "day",
      surface: mixHex(DARK, deep, TINT.low),
      dark: true,
      deepest: mixHex(DARK, deep, TINT.high),
    }),
    [deep],
  );
}

const styles = StyleSheet.create({
  night: { flex: 1, overflow: "hidden" },
  field: { position: "absolute", left: 0, top: 0 },
  star: { position: "absolute", width: STAR, height: STAR, backgroundColor: "#ffffff" },
  feet: { position: "absolute", left: 0, right: 0, bottom: FEET, alignItems: "center" },
});
