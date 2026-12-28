import {
  dark as darkTokens,
  light as lightTokens,
  type ShadowLayer,
  type ShadowName,
  type ThemeColors,
  shadows as tokenShadows,
} from "@agenteschat/tokens";
import { accentPalette, accentSky, isAccentHex } from "@agenteschat/tokens/accent";
import { mixHex, setSkyColors } from "@agenteschat/ui/agent/engine";
import type { OS } from "./type-scale";

/**
 * The phone app's colors (pure: no React Native import, so it is unit-tested). The design system's tokens, made native
 * in both themes (ADR 0035, addendum of 2026-12-22): a bare page, white in light and black in dark, as the screen's own
 * glass; what stands on it one quiet, cool step away; the ink a hair off pure black or white; and color left to faces,
 * to what is mine (`bubble`) and to links. Every ground is that one paper (ADR 0339): a conversation's, where a card is
 * the page's own white inside a hairline, and a screen's, where a card is one soft step with no edge (`pageColors`); a
 * sheet is the same paper on glass (`sheetColors`). On Android, Material 3's roles where iOS's system colors and edges
 * would be (`appColors`, `appShadows` with the `os`).
 */
export type Scheme = "light" | "dark";

export interface AppColors extends ThemeColors {
  /** The ground of a screen of groups (Settings-like screens, sheets): the page's own white or black. */
  grouped: string;
  /** A plate standing on a soft card (a button that isn't the main one, a field): white in light, a step up in dark. */
  lift: string;
  /** What slides along a tonal track (a segmented control's choice): white in light, the lightest gray in dark. */
  thumb: string;
  /** My own message's bubble where the others' words stand on the page: a whisper of the workspace's color (`myBubble`). */
  bubble: string;
  /** The only color for "waits on you" (requests, questions, what expires). */
  amber: string;
  /** Words in amber on an amber-tinted fill (a "Needs you" chip): darker in light, so they keep 4.5:1. */
  amberInk: string;
  /** A small tag's fill (chips, states). */
  chip: string;
  /** The system's red (on Android the theme's danger, Material 3's Error): the calendar's line of now. */
  badge: string;
  /** A sheet's grabber where we draw it (Android; iOS draws its own), the system's tone for it. */
  grabber: string;
  /**
   * A field's edge where one is drawn (Android: Material 3's Outline, around a text field) and a mark that says a
   * state (an open step's ring): 3:1 on the page and on a sheet, as a control's boundary needs.
   */
  outline: string;
  /** The hairline between a list's rows, the system's own (`separator`): a step darker than `line2`. */
  separator: string;
  /**
   * The system's secondary words (`secondaryLabel`): a row's value, beside the label. On Android the muted ink
   * (Material 3's OnSurfaceVariant), which keeps 4.5:1.
   */
  label2: string;
  /** The quietest marks: a row's chevron and its menu's up-down mark, as light as the system's tertiary label. */
  label3: string;
  /** A list row under the finger, the system's own (`systemGray4`). */
  rowLit: string;
  /** A tonal fill a finger presses: a secondary button's, a segmented control's track (the system's gray, stronger in dark). */
  tonal: string;
  /**
   * Android's bars, one tone a step off the page (Material 3's SurfaceContainer): the navigation bar, the top bar
   * once content scrolls under it, docked action bars.
   */
  chrome: string;
  /** Android's press (Material 3's state layer, which the system draws as a ripple at about half this strength). */
  ripple: string;
}

/**
 * What tells one kind of thing from another where many stand together (a calendar's day): `tone` for a mark, `tint` for
 * the ground of a block and `word` for the words on it, which read at 4.5:1 there in both themes.
 */
export interface HueTones {
  tone: string;
  tint: string;
  word: string;
}
export type Hue = "violet" | "amber" | "sky" | "rose" | "green" | "indigo";

export const HUES: Record<Scheme, Record<Hue, HueTones>> = {
  light: {
    violet: { tone: "#8a63e4", tint: "#efe8fd", word: "#4b2a9d" },
    amber: { tone: "#dc9c1f", tint: "#fdf1d8", word: "#7c4f04" },
    sky: { tone: "#3d8ff0", tint: "#e2effe", word: "#064a9e" },
    rose: { tone: "#e2597f", tint: "#fde6ec", word: "#97254a" },
    green: { tone: "#37a968", tint: "#e0f5e8", word: "#14643a" },
    indigo: { tone: "#5f6eea", tint: "#e8ebfe", word: "#2f3cab" },
  },
  dark: {
    violet: { tone: "#8a63e4", tint: "#271c44", word: "#cdbafb" },
    amber: { tone: "#dc9c1f", tint: "#35270b", word: "#f6d28a" },
    sky: { tone: "#3d8ff0", tint: "#0b2748", word: "#a9d1ff" },
    rose: { tone: "#e2597f", tint: "#3e1624", word: "#ffb7ca" },
    green: { tone: "#37a968", tint: "#0f301e", word: "#9fe6bd" },
    indigo: { tone: "#5f6eea", tint: "#1c2150", word: "#bcc4ff" },
  },
};

/** Light, native: what changes from the tokens. */
const NATIVE_LIGHT: Partial<ThemeColors> = {
  bg: "#ffffff",
  raised: "#ffffff",
  raised2: "#ffffff",
  sunken: "#f5f5f7",
  glass: "rgba(255, 255, 255, 0.78)",
  glassSolid: "#f9f9fa",
  line: "rgba(13, 13, 15, 0.07)",
  line2: "rgba(13, 13, 15, 0.12)",
  ink: "#0d0d0f",
  ink2: "#26262b",
  muted: "#64646b",
  faint: "#6c6c73",
  plate: "rgba(120, 120, 128, 0.1)",
  plateSoft: "rgba(120, 120, 128, 0.06)",
  surface: "#ffffff",
  surfaceRaised: "#ffffff",
  surfaceSunken: "#f5f5f7",
  inkMuted: "#64646b",
  action: "#0d0d0f",
  onAction: "#ffffff",
  success: "#0d0d0f",
};

/**
 * Dark, native: a black page (an iPhone's and most Android phones' pixels are off there, so the screen has no edge of
 * its own) and cool grays a step apart on it. `sunken` is what holds something on the page or inside a card (a
 * picture's place while it loads, a code plate): off the page and off a card alike, never a hole in either.
 */
const NATIVE_DARK: Partial<ThemeColors> = {
  bg: "#000000",
  raised: "#18181b",
  raised2: "#202024",
  sunken: "#0e0e10",
  pane: "#121214",
  glass: "rgba(27, 27, 29, 0.84)",
  glassSolid: "#1c1c1f",
  line: "rgba(255, 255, 255, 0.11)",
  line2: "rgba(255, 255, 255, 0.17)",
  lineStrong: "#7c7c83",
  ink: "#f1f1f3",
  ink2: "#cdcdd3",
  muted: "#9d9da4",
  faint: "#8e8e95",
  plate: "rgba(120, 120, 128, 0.16)",
  plateSoft: "rgba(120, 120, 128, 0.1)",
  msgBubble: "#202024",
  surface: "#000000",
  surfaceRaised: "#18181b",
  surfaceSunken: "#0e0e10",
  inkMuted: "#9d9da4",
  action: "#f1f1f3",
  onAction: "#0b0b0c",
  success: "#f1f1f3",
  focusColor: "#7c7c83",
  msgCardFace: "#202024",
  msgCardWell: "#000000",
};

/**
 * My own bubble on a bare page: the workspace's soft color (`agentSoft`, ADR 0193) quieted, so a long message of mine
 * is a tint and never a block of color.
 */
const myBubble = (agentSoft: string, scheme: Scheme) =>
  scheme === "dark" ? mixHex(agentSoft, "#242426", 0.4) : mixHex(agentSoft, "#ffffff", 0.2);

/**
 * The app's colors in `scheme` on `os`. On Android, Material 3's roles where iOS's system colors stood
 * (ColorLightTokens, ColorDarkTokens): secondary words in the muted ink (OnSurfaceVariant; iOS's secondary label is
 * 3.4:1 on white, under the 4.5:1 small words need), a badge in the theme's danger (Error) for the system red, and in
 * light, in a conversation, a tonal fill that stands apart from the white page (Material 3's containers).
 */
export function appColors(scheme: Scheme, os: OS = "ios"): AppColors {
  const colors = systemColors(scheme);
  if (os !== "android") return colors;
  return {
    ...colors,
    label2: colors.muted,
    badge: colors.danger,
    ...(scheme === "light" ? { tonal: ANDROID_LIGHT_TONAL } : null),
  };
}

/**
 * Disabled filled actions use a quiet face and solid words. Fading the whole button fades text and fill separately
 * on Android. A busy button keeps its normal colors under the spinner, even when its form is locked.
 */
export function disabledButton(colors: Pick<AppColors, "muted" | "plate">, disabled: boolean, loading = false) {
  return disabled && !loading ? { fill: colors.plate, text: colors.muted } : null;
}

/** Android's tonal fill in light: the system gray at 28%, about 1.4:1 on white. */
const ANDROID_LIGHT_TONAL = "rgba(120, 120, 128, 0.28)";

function systemColors(scheme: Scheme): AppColors {
  if (scheme === "dark") {
    const base = { ...darkTokens, ...NATIVE_DARK };
    return {
      ...base,
      grouped: base.bg,
      lift: "#29292c",
      thumb: "#5a5a61",
      bubble: myBubble(base.agentSoft, scheme),
      amber: "#e8ac4c",
      amberInk: "#e8ac4c",
      // The web's tray (the ink at 10%): a step up from whatever it stands on, where a chip in the sunken tone vanished
      // inside a card.
      chip: withAlpha(base.ink, 0.1),
      badge: "#ff453a",
      grabber: "rgba(235, 235, 245, 0.3)",
      outline: "#7c7c80",
      separator: "rgba(84, 84, 88, 0.65)",
      label2: "rgba(235, 235, 245, 0.6)",
      label3: "rgba(235, 235, 245, 0.3)",
      rowLit: "#3a3a3c",
      tonal: "rgba(120, 120, 128, 0.26)",
      chrome: base.raised,
      ripple: "rgba(241, 241, 243, 0.2)",
    };
  }
  const base = { ...lightTokens, ...NATIVE_LIGHT };
  return {
    ...base,
    grouped: base.bg,
    lift: "#ffffff",
    thumb: "#ffffff",
    bubble: myBubble(base.agentSoft, scheme),
    // 4.5:1 on the white page and on a soft card, as small words need (#b26a00 came to 4.2 on white).
    amber: "#a05f00",
    amberInk: "#8a5200",
    chip: "rgba(120, 120, 128, 0.1)",
    badge: "#ff3b30",
    grabber: "rgba(60, 60, 67, 0.3)",
    outline: "#86868b",
    separator: "rgba(60, 60, 67, 0.29)",
    label2: "rgba(60, 60, 67, 0.6)",
    label3: "rgba(60, 60, 67, 0.3)",
    rowLit: "#d1d1d6",
    tonal: "rgba(120, 120, 128, 0.14)",
    chrome: "#f5f5f7",
    ripple: "rgba(0, 0, 0, 0.2)",
  };
}

/** The workspace's accent (ADR 0193) in place of the agent colors, my bubble in it too; the theme's own without one. */
export function withAccent(colors: AppColors, scheme: Scheme, accent: string | null | undefined): AppColors {
  if (!isAccentHex(accent)) return colors;
  const tokens = accentPalette(accent)[scheme];
  return { ...colors, ...tokens, bubble: myBubble(tokens.agentSoft, scheme) };
}

let sky: string | null = null;

/** Which accent the engine's `sky` is now (null: the default). */
export const skyAccent = () => sky;

/** Makes a workspace's accent the engine's `sky` (ADR 0193), or the default again with null. */
export function paintSky(color: string | null) {
  sky = color;
  setSkyColors(color ? accentSky(color) : null);
}

/**
 * What changes on a screen's paper (ADR 0339): one soft card, a step off the page and with no edge, where there is
 * something to act on; what stands in it a step deeper (`sunken`); a hairline and a press that only tint what is under
 * them, the same on the page, on a card and on glass.
 */
const PAPER: Record<Scheme, Partial<AppColors>> = {
  light: {
    raised: "#f5f5f7",
    raised2: "#f5f5f7",
    surfaceRaised: "#f5f5f7",
    sunken: "#ebebef",
    surfaceSunken: "#ebebef",
    // 4.5:1 on that deeper step too.
    faint: "#67676e",
    label3: "#a8a8af",
    separator: "rgba(13, 13, 15, 0.09)",
    rowLit: "rgba(13, 13, 15, 0.055)",
    tonal: "rgba(120, 120, 128, 0.14)",
  },
  dark: {
    raised: "#151517",
    raised2: "#1e1e21",
    surfaceRaised: "#151517",
    sunken: "#1e1e21",
    surfaceSunken: "#1e1e21",
    label3: "#5f5f66",
    separator: "rgba(255, 255, 255, 0.1)",
    rowLit: "rgba(255, 255, 255, 0.07)",
    tonal: "rgba(120, 120, 128, 0.26)",
  },
};

/**
 * The colors of a screen that isn't a conversation (`Paper`): the soft card in place of the white one in a hairline,
 * which is a message's.
 */
export const pageColors = (colors: AppColors, scheme: Scheme): AppColors => ({ ...colors, ...PAPER[scheme] });

/**
 * A sheet's paper in dark: a step above the screen behind it (the page's own black made the two read as one), its
 * cards one more, its quiet words as much lighter as its grounds are.
 */
const DARK_SHEET: Partial<AppColors> = {
  bg: "#1e1e21",
  grouped: "#1e1e21",
  surface: "#1e1e21",
  raised: "#29292c",
  raised2: "#303034",
  surfaceRaised: "#29292c",
  sunken: "#323237",
  surfaceSunken: "#323237",
  label3: "#74747b",
  muted: "#a6a6ad",
  inkMuted: "#a6a6ad",
  faint: "#9a9aa1",
  lift: "#3a3a3f",
  thumb: "#66666d",
  // Android's "glass" plates (round buttons) are opaque: a card's tone, so they don't vanish into the sheet.
  glassSolid: "#29292c",
};

/** The colors inside a sheet: a screen's paper, in dark lifted over the screen behind it. */
export const sheetColors = (colors: AppColors, scheme: Scheme): AppColors =>
  scheme === "dark" ? { ...pageColors(colors, scheme), ...DARK_SHEET } : pageColors(colors, scheme);

/**
 * The sheet's paper as glass (iOS 26 on), over the system's own: what is behind only hints through it, so words read on
 * it as on the paper, whatever the sheet came up over.
 */
export const SHEET_GLASS: Readonly<Record<Scheme, string>> = {
  light: "rgba(255, 255, 255, 0.93)",
  dark: "rgba(30, 30, 33, 0.86)",
};

/**
 * A conversation lifted off what is behind it (the iPhone's peek, `PeekPlate`): in dark the page a card's step up and
 * its cards one more; in light the page is white already, apart from the dimmed list behind it.
 */
export function liftedColors(colors: AppColors, scheme: Scheme): AppColors {
  if (scheme !== "dark") return colors;
  const card = "#26262a";
  return {
    ...colors,
    bg: colors.raised,
    grouped: colors.raised,
    surface: colors.raised,
    raised: card,
    raised2: card,
    surfaceRaised: card,
    glassSolid: card,
  };
}

/**
 * Elevations softer than the tokens': a hairline and a short shadow in light, like iOS; in dark, where a shadow reads
 * on nothing, the hairline alone does the work, so it is as thin as the system's own.
 */
const NATIVE_SHADOWS: Record<Scheme, Partial<Record<ShadowName, ShadowLayer[]>>> = {
  light: {
    e1: [
      { x: 0, y: 1, blur: 2, spread: 0, color: "rgba(0, 0, 0, 0.04)" },
      { x: 0, y: 0, blur: 0, spread: 0.5, color: "rgba(60, 60, 67, 0.12)" },
    ],
    e2: [
      { x: 0, y: 4, blur: 14, spread: -6, color: "rgba(0, 0, 0, 0.12)" },
      { x: 0, y: 0, blur: 0, spread: 0.5, color: "rgba(60, 60, 67, 0.14)" },
    ],
  },
  dark: {
    e1: [
      { x: 0, y: 1, blur: 2, spread: 0, color: "rgba(0, 0, 0, 0.5)" },
      { x: 0, y: 0, blur: 0, spread: 0.5, color: "rgba(255, 255, 255, 0.14)" },
    ],
    e2: [
      { x: 0, y: 8, blur: 20, spread: -6, color: "rgba(0, 0, 0, 0.6)" },
      { x: 0, y: 0, blur: 0, spread: 0.5, color: "rgba(255, 255, 255, 0.16)" },
    ],
  },
};

/** A layer that only spreads, with no blur: a ring, the hairline edge iOS draws around a raised surface. */
const isRing = (layer: ShadowLayer) => layer.blur === 0 && layer.spread > 0;

/**
 * The elevations in `scheme` on `os`. Android's are Material 3's (ElevationTokens): the shadows alone, without the
 * ring around them or the inset highlight along their top (`top`, none there), which are iOS's; Material 3 marks an
 * edge with a 1 dp outline where a component needs one.
 */
export function appShadows(scheme: Scheme, os: OS = "ios"): Record<ShadowName, ShadowLayer[]> {
  const shadows = { ...tokenShadows[scheme], ...NATIVE_SHADOWS[scheme] };
  if (os !== "android") return shadows;
  const flat = (layers: ShadowLayer[]) => layers.filter((layer) => !isRing(layer));
  return { e1: flat(shadows.e1), e2: flat(shadows.e2), e3: flat(shadows.e3), top: [] };
}

/** An outline drawn outside a view (React Native's `outline*`), so nothing inside it moves. */
export interface Edge {
  readonly outlineWidth: number;
  readonly outlineColor: string;
  readonly outlineStyle: "solid";
}

/** `cardEdge` per scheme, made once. */
const cardEdges = new Map<Scheme, Edge | null>();

/**
 * The cards' light edge: the ring of their `e1` shadow (its layer with no blur), as an outline. A grouped list carries
 * it too, so lists and cards read as one family, and so does a bubble over a background. None on Android, whose
 * elevations have no ring (`appShadows`).
 */
export function cardEdge(scheme: Scheme, os: OS = "ios"): Edge | null {
  if (os === "android") return null;
  let edge = cardEdges.get(scheme);
  if (edge === undefined) {
    const ring = appShadows(scheme).e1.find((l) => l.blur === 0 && l.spread > 0);
    edge = ring ? { outlineWidth: ring.spread, outlineColor: ring.color, outlineStyle: "solid" } : null;
    cardEdges.set(scheme, edge);
  }
  return edge;
}

/** A `#rrggbb` color at `alpha` (0–1), as `#rrggbbaa`. */
export const withAlpha = (hex: string, alpha: number) =>
  `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;

/** A see-through fill ("rgba(…)") over an opaque ground as the one color it reads as; an opaque fill as it is. */
export function solidOver(fill: string, ground: string): string {
  if (fill.startsWith("#")) return fill;
  const [r = 0, g = 0, b = 0, a = 1] = (fill.match(/[\d.]+/g) ?? []).map(Number);
  const under = [1, 3, 5].map((i) => Number.parseInt(ground.slice(i, i + 2), 16));
  return `#${[r, g, b]
    .map((c, i) =>
      Math.round(c * a + (under[i] ?? 0) * (1 - a))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * Words that keep their room and aren't drawn (a button's while it works, a bubble's time at the end of its last line).
 * Never "transparent": all zeros, which a text on Android reads as no color of its own, so it drew them in black, or in
 * the color of the words around them.
 */
export const UNDRAWN = "#ffffff00";

export type ToastTone = "success" | "info" | "warning" | "danger" | "neutral";

/**
 * A toast's tone: a failure (`x`, `alert`) is danger, a done check (or no icon) success, any other icon neutral.
 */
export const toastToneOf = (icon: string | undefined): ToastTone =>
  icon === "x" || icon === "alert" ? "danger" : icon === undefined || icon === "check" ? "success" : "neutral";

/** A tone's color: its toast's icon. */
export const toneColor = (colors: AppColors, tone: ToastTone) =>
  ({ success: colors.ok, info: colors.agent, warning: colors.warn, danger: colors.danger, neutral: colors.ink2 })[tone];
