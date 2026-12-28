import { useMachines } from "@agenteschat/client";
import { computerShape } from "@agenteschat/client/lib/machines";
import { COMPUTER_GRID } from "@agenteschat/ui/computer/portrait";
import {
  Canvas,
  createPicture,
  PaintStyle,
  Picture,
  Skia,
  type SkPaint,
  type SkPicture,
} from "@shopify/react-native-skia";
import { memo, useLayoutEffect } from "react";
import { View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { frameClock } from "@/agent/clock";
import { useLivePaused } from "@/agent/live";
import { Icon } from "@/ui/Icon";
import { useTheme } from "@/ui/theme";
import {
  type CellRun,
  type ComputerShape,
  type ComputerState,
  cellsToSvg,
  type PortraitKind,
  portraitFrame,
} from "./cells";

/** The design's pace (~11 frames a second): screens shimmer, agents bob, drive lights blink. */
const FPS = 11;
/** The still frame (reduced motion, off screen): eyes open, nothing mid-blink. */
const STILL_T = 2;

const paints = new Map<string, SkPaint>();
/** Pixel-crisp: no antialias, so neighboring cells never seam. */
function cellPaint(color: string): SkPaint {
  let p = paints.get(color);
  if (!p) {
    p = Skia.Paint();
    p.setAntiAlias(false);
    p.setStyle(PaintStyle.Fill);
    p.setColor(Skia.Color(color));
    paints.set(color, p);
  }
  return p;
}

/** One frame of a portrait as a picture: one path per tone, scaled from the 48 grid to `size`. */
function drawPortrait(kind: PortraitKind, state: ComputerState, dark: boolean, t: number, size: number): SkPicture {
  const runs: CellRun[] = portraitFrame(kind, state, dark, t);
  const k = size / COMPUTER_GRID;
  return createPicture(
    (canvas) => {
      canvas.scale(k, k);
      for (const run of runs) {
        const path = Skia.Path.MakeFromSVGString(cellsToSvg(run.cells));
        if (path) canvas.drawPath(path, cellPaint(run.color));
      }
    },
    { width: size, height: size },
  );
}

/** The motion's loop in frames: 12 s, whole turns of the lights and the blinks. */
const LOOP = 12 * FPS;
const stepOf = (now: number) => Math.floor(now * FPS) % LOOP;

const frames = new Map<string, SkPicture>();
/** One frame, drawn once for every portrait that shows it: its loop's steps, and the still one a list shares. */
function portraitPicture(kind: PortraitKind, state: ComputerState, dark: boolean, size: number, t: number): SkPicture {
  const key = `${kind}|${state}|${dark ? 1 : 0}|${size}|${t}`;
  let p = frames.get(key);
  if (!p) {
    p = drawPortrait(kind, state, dark, t, size);
    frames.set(key, p);
  }
  return p;
}

export interface ComputerPortraitProps {
  /** A computer, or a phone it reaches (`android`, `iphone`). */
  kind: PortraitKind;
  state: ComputerState;
  /** 48 (rows, default) or 96 points: whole-number scales of the 48 grid. */
  size?: 48 | 96;
  /** false: one still frame. Default true. */
  live?: boolean;
  /** For screen readers; without it the portrait is decorative (the text next to it names the computer). */
  label?: string;
}

function ComputerPortraitView({ kind, state, size = 48, live = true, label }: ComputerPortraitProps) {
  const { scheme, reducedMotion } = useTheme();
  const paused = useLivePaused();
  // Offline nothing in it moves (a dark screen, no agent, the lights off): it holds the still frame, off the clock.
  const running = live && !reducedMotion && state !== "offline" && !paused;
  const dark = scheme === "dark";
  const still = portraitPicture(kind, state, dark, size, STILL_T);
  // The frames go to the canvas without a render of the row around it.
  const moving = useSharedValue<SkPicture>(still);
  useLayoutEffect(() => {
    if (!running) return;
    let step = Number.NaN;
    const show = (now: number) => {
      const next = stepOf(now);
      if (next === step) return;
      step = next;
      moving.value = portraitPicture(kind, state, dark, size, next / FPS);
    };
    show(frameClock.time());
    return frameClock.subscribe(show);
  }, [running, kind, state, dark, size, moving]);
  return (
    <View
      accessible={Boolean(label)}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      aria-hidden={!label}
      style={{ width: size, height: size }}
    >
      <Canvas style={{ width: size, height: size }}>
        <Picture picture={running ? moving : still} />
      </Canvas>
    </View>
  );
}

/**
 * A computer's portrait, drawn by the shared engine
 * (`@agenteschat/ui/computer/portrait`) on a Skia canvas, the way agents are: a MacBook, a Mac desktop, a
 * Windows monitor, a PC laptop or a Linux tower, its screen lit, dimmed (paused) or dark (offline). It
 * sits directly on the surface, no tile. Living portraits share the app's clock; with reduced motion,
 * `live={false}` or an off-screen screen they hold a still frame. Below 48 points use `ComputerIcon`.
 */
export const ComputerPortrait = memo(ComputerPortraitView);

const ICONS = {
  mac: "computerMac",
  macMini: "computerMacMini",
  macStudio: "computerMacStudio",
  imac: "computerImac",
  windows: "computerWindows",
  windowsLaptop: "computerLaptop",
  linux: "computerLinux",
  linuxLaptop: "computerLaptop",
} as const satisfies Record<ComputerShape, string>;

/** A computer's line icon next to text (chips, small rows): pixels don't read that small. */
export function ComputerIcon({ kind, size = 16, color }: { kind: ComputerShape; size?: number; color?: string }) {
  return <Icon name={ICONS[kind]} size={size} color={color} />;
}

/**
 * Which portrait a machine gets, from the org's computers (the lists that name a machine carry only its
 * id, name and whether it's online). Linux, the server, until the list arrives.
 */
export function useComputerKind(orgId: string, machineId: string | null | undefined): ComputerShape {
  const machines = useMachines(orgId, Boolean(machineId));
  return computerShape(machineId ? machines.data?.find((m) => m.id === machineId) : undefined);
}
