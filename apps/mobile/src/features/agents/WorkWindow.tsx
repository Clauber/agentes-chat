import { useDesktopPicture } from "@agenteschat/client";
import type { Activity } from "@agenteschat/client/lib/activity";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { gradientOf } from "@agenteschat/ui/agent/engine";
import { agentTones, softTones } from "@agenteschat/ui/sky/math";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { Dither } from "@/sky/Dither";
import { fonts, Icon, PixelOrbit, TakesOver, Text, useChanges, useTheme, weights } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { TextCap } from "@/ui/text-scale";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { useCallLogo } from "../chat/ToolCalls";
import { ScreenPicture } from "../computer/ScreenPicture";
import { useOrgId } from "../shared/hooks";
import { SiteIcon } from "../shared/SiteIcon";
import type { WindowShown } from "./at-work";
import { useBeat } from "./WorkSteps";

/** A card's window in the strip: how tall it is, whatever it shows (what an agent opens never moves its card). */
const WINDOW = 86;
const CORNER = 12;
/** The mark of what is in its hands. */
const MARK = 20;

/** A terminal is dark whatever the theme, as the agent's own is. */
const TERMINAL = { ground: "#101014", ink: "#e6e6ea" };

/** What an agent at work has open, as its card says it (`WorkCardFacts`), in its color. */
export interface WorkOpen {
  color: AgentColorName;
  window: WindowShown;
  /** What its open tool does now ("Reading GitHub"). */
  doing: string;
  /** At work: what beats beats, and an empty desk says it thinks. */
  on: boolean;
  /** When this work began: a picture from before it is of something else. */
  since: string | null;
}

/** The last picture of an agent's computer, where the person may watch it. */
export type Shot = ReturnType<typeof useDesktopPicture>;

/** What it has open is on its computer's screen: a picture of that screen shows it. */
export const isOnScreen = (window: WindowShown) => window.kind === "page" || window.kind === "screen";

/** One agent's window in the strip of who is at work. `pictured`: its picture may be asked for. */
export function WorkWindow({ agentId, pictured, open }: { agentId: string; pictured: boolean; open: WorkOpen }) {
  const shot = useDesktopPicture(useOrgId(), agentId, { enabled: isOnScreen(open.window) && pictured });
  const [what, is] = workShown(open, shot);
  return (
    <Window height={WINDOW} corner={CORNER} is={is}>
      {what}
    </Window>
  );
}

/** What stands in a window, and what makes it another thing (`Window`'s `is`). */
export type InWindow = [what: ReactNode, is: string];

/**
 * A window on what an agent has open, its height the caller's: what comes takes the place of what was there. Decorative:
 * what it stands in says the same in words.
 */
export function Window({
  height,
  corner,
  is,
  children,
}: {
  height: number;
  corner: number;
  is: InWindow[1];
  children: ReactNode;
}) {
  const { colors: c } = useTheme();
  const changes = useChanges(is);
  // Of its own height: what comes in stands in a view of its own.
  const whole = <View style={{ width: "100%", height }}>{children}</View>;
  return (
    <TextCap max={CHROME_MAX_SCALE}>
      <View
        style={[styles.window, { height, borderRadius: corner, borderColor: c.line2, backgroundColor: c.bg }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {changes === 0 ? whole : <TakesOver key={changes}>{whole}</TakesOver>}
      </View>
    </TextCap>
  );
}

/**
 * What an agent at work has open: the last picture of its screen when the person may watch it (`shot`), else a drawing
 * of what the server says of it, its terminal by its command, or its desk with what is in its hands, a site, an app or a
 * tool of ours. No window is drawn around any of it.
 */
export function workShown({ window: shown, doing, on, color, since }: WorkOpen, shot: Shot): InWindow {
  if (isOnScreen(shown) && shot && since && Date.parse(shot.capturedAt) >= Date.parse(since))
    return [<ScreenPicture key="picture" picture={shot} />, "picture"];
  switch (shown.kind) {
    case "page":
      return [
        <Desk key="desk" color={color}>
          <Held mark={<SiteMark address={shown.address} />} doing={doing} detail={shown.address} />
        </Desk>,
        `page ${shown.address}`,
      ];
    case "screen":
      return [
        <Desk key="desk" color={color}>
          <Held mark={<Laptop />} doing={doing} detail={null} />
        </Desk>,
        "screen",
      ];
    case "terminal":
      return [
        <Terminal key="terminal" says={shown.command ?? doing} color={color} on={on} />,
        `terminal ${shown.command ?? doing}`,
      ];
    default:
      return [
        <Desk key="desk" color={color}>
          {shown.activity ? (
            <Held mark={<ToolMark activity={shown.activity} />} doing={doing} detail={shown.detail} />
          ) : // Nothing in its hands and no longer at work: only its sky.
          on ? (
            <Held mark={<PixelOrbit color={color} />} doing={doing} detail={null} />
          ) : null}
        </Desk>,
        `desk ${shown.activity ? doing : on} ${shown.detail}`,
      ];
  }
}

/** Its terminal: what it runs, and the place where the answer will come. */
function Terminal({ says, color, on }: { says: string; color: AgentColorName; on: boolean }) {
  const [light] = gradientOf(color);
  const beat = useBeat(on);
  return (
    <View style={[styles.fill, styles.terminal, { backgroundColor: TERMINAL.ground }]}>
      <Text variant="caption" numberOfLines={2} style={[styles.mono, { color: TERMINAL.ink }]}>
        <Text variant="caption" style={[styles.mono, { color: light }]}>
          {"› "}
        </Text>
        {says}
      </Text>
      <Animated.View style={[styles.caret, { backgroundColor: light }, beat]} />
    </View>
  );
}

/** The tone nearest to what the desk's sky reads as from afar, of the ones it is drawn in. */
const GROUND = 3;

/** Its desk under its own sky, with what is in its hands (`Held`), or nothing. */
function Desk({ color, children }: { color: AgentColorName; children: ReactNode }) {
  const { colors: c, scheme } = useTheme();
  const tones = scheme === "dark" ? softTones(color, c.raised) : agentTones(color);
  // On its color from the first frame: the sky is drawn a moment after, and white stood there until then.
  return (
    <View style={[styles.fill, styles.centred, { backgroundColor: tones[GROUND] }]}>
      <Dither kind="computer" tones={tones} pixel={4} animated={false} style={StyleSheet.absoluteFill} />
      {children}
    </View>
  );
}

/** What is in its hands: its mark, what it does with it, and which page, file or project. */
function Held({ mark, doing, detail }: { mark: ReactNode; doing: string; detail: string | null }) {
  const { colors: c, shadows } = useTheme();
  return (
    <View style={[styles.held, { backgroundColor: c.lift, boxShadow: shadows.e1 }]}>
      {mark}
      <View style={styles.shrink}>
        <Text variant="footnote" tone="ink" numberOfLines={1} style={styles.doing}>
          {doing}
        </Text>
        {detail ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Whose site it is on; a globe while nobody knows. */
function SiteMark({ address }: { address: string | null }) {
  const { colors: c } = useTheme();
  const globe = <Icon name="globe" size={MARK} color={c.ink2} />;
  return address ? <SiteIcon host={address.split("/")[0] ?? address} size={MARK} fallback={globe} /> : globe;
}

function Laptop() {
  const { colors: c } = useTheme();
  return <Icon name="laptop" size={MARK} color={c.ink2} />;
}

function ToolMark({ activity }: { activity: Activity }) {
  return useCallLogo()(activity, MARK);
}

const styles = StyleSheet.create({
  window: { borderCurve: "continuous", borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  fill: { flex: 1 },
  centred: { alignItems: "center", justifyContent: "center" },
  terminal: { padding: SPACE[3], gap: SPACE[1] },
  mono: { fontFamily: fonts.mono },
  caret: { width: 7, height: 14 },
  held: {
    maxWidth: "88%",
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[2],
    paddingVertical: SPACE[2],
    paddingHorizontal: SPACE[3],
    borderRadius: CORNER,
    borderCurve: "continuous",
  },
  doing: { fontWeight: weights.semibold },
  shrink: { flexShrink: 1 },
});
