import { writesDm } from "@agenteschat/client/lib/audience";
import { memo, useMemo, useState } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import { Pressable, useTheme } from "@/ui";
import { type GlassBox, GlassShape } from "@/ui/GlassShape";
import { withAlpha } from "@/ui/palette";
import { SPACE } from "@/ui/rhythm";
import { useLeaving } from "@/ui/useLeaving";
import { type CreateItem, talkTargets } from "../new/logic";
import { MakeGrid } from "../new/MakeGrid";
import { useMakes } from "../new/useMakes";
import { useOpenDm } from "../new/useOpenDm";
import { useDirectory } from "../shared/hooks";
import { useConversations } from "../shared/queries";
import { BarField } from "./BarField";
import { BAR, type BarParts } from "./bar";
import { type BarControl, type MakeItem, useBarState } from "./control";
import { type BarMotion, SEARCH_MOVES } from "./use-bar-motion";

/** The glass with what there is to start: its foot this far under the field's, which stands on it. */
const GRID = { side: SPACE[3], under: SPACE[3] / 2, corner: 32 } as const;
/** How tall it is, until it is laid out once: the app's own things and faces, and a root's. */
const TALL = { app: 352, own: 268 } as const;
/** What the app has to start, a tile each. */
const MAKES = [
  "task",
  "event",
  "routine",
  "channel",
  "agent",
  "document",
  "spreadsheet",
  "canvas",
] as const satisfies readonly CreateItem[];
/** The faces to talk to: a screen of them and a little more. */
const FACES = 12;
/** What shows of the place under it. */
const VEIL = 0.66;

/**
 * The glass at the tabs' foot (ADR 0339): the search's field, which grows into what there is to start as its "+" is
 * pressed, and back. The field stands on it and never moves, so nothing under the finger does. On iOS 26 it is the
 * system's Liquid Glass, the list passing behind it; elsewhere the app's lifted fill.
 */
export const BarGlass = memo(function BarGlass({
  control,
  motion,
  parts,
  glass,
}: {
  control: BarControl;
  motion: BarMotion;
  parts: BarParts;
  glass: boolean;
}) {
  const { width } = useWindowDimensions();
  const all = useBarState(control, (s) => s.make === "all");
  const whose = useBarState(control, (s) => (s.create ? "own" : "app"));
  const [tall, setTall] = useState<Record<keyof typeof TALL, number>>(TALL);
  const box: GlassBox = all
    ? {
        left: GRID.side,
        right: GRID.side,
        bottom: parts.field - GRID.under,
        height: tall[whose],
        corner: GRID.corner,
      }
    : { left: BAR.side, right: BAR.side, bottom: parts.field, height: BAR.field, corner: BAR.field / 2 };
  const Things = whose === "own" ? OwnThings : AppThings;
  return (
    <>
      <GlassShape name={all ? "make" : "field"} box={box} width={width} glass={glass}>
        {all ? (
          <Things
            control={control}
            onHeight={(height) => setTall((now) => (now[whose] === height ? now : { ...now, [whose]: height }))}
          />
        ) : null}
      </GlassShape>
      <BarField control={control} motion={motion} foot={parts.field} away={false} />
    </>
  );
});

interface ThingsProps {
  control: BarControl;
  onHeight: (height: number) => void;
}

/** What the root in front makes (a file in the Drive), as it had it when its "+" was pressed. */
function OwnThings({ control, onHeight }: ThingsProps) {
  const [items] = useState<readonly MakeItem[]>(() => control.makes() ?? []);
  return (
    <MakeGrid
      items={items}
      talk={NOBODY}
      foot={BAR.field + GRID.under + SPACE[4] + SPACE[1]}
      onPicked={control.picked}
      onTalk={nothing}
      onHeight={onHeight}
    />
  );
}

/** What the app has to start, for who may, and who to talk to: the last ones first. */
function AppThings({ control, onHeight }: ThingsProps) {
  const { org } = useOrg();
  const dir = useDirectory();
  const { rows } = useConversations();
  const { makes } = useMakes(MAKES);
  const openDm = useOpenDm();
  const agents = useMemo(() => dir.agents.filter((a) => writesDm(org, a)), [dir.agents, org]);
  // As they were when it opened: a message that comes in moves no face under a finger.
  const [last] = useState(rows);
  const talk = useMemo(() => talkTargets(agents, dir.memberById, last, FACES), [agents, dir.memberById, last]);
  return (
    <MakeGrid
      items={makes}
      talk={talk}
      foot={BAR.field + GRID.under + SPACE[3]}
      onPicked={control.picked}
      onTalk={({ type, id }) => {
        control.picked();
        void openDm(type === "agent" ? { agentId: id } : { userId: id }, { push: true });
      }}
      onHeight={onHeight}
    />
  );
}

const NOBODY = [] as const;
const nothing = () => {};

/** The place under what "New" opened, still seen, and a press on it is the way back. */
export function BarVeil({ control, motion }: { control: BarControl; motion: BarMotion }) {
  const { colors, reducedMotion } = useTheme();
  const on = useBarState(control, (s) => s.make !== null);
  const { shown } = useLeaving(on ? true : null, reducedMotion ? 0 : SEARCH_MOVES.duration);
  const { made } = motion;
  const veil = useAnimatedStyle(() => ({ opacity: made.get() }));
  if (!shown) return null;
  return (
    <Animated.View
      pointerEvents={on ? "auto" : "none"}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.bg, VEIL) }, veil]}
    >
      <Pressable onPress={control.leave} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}
