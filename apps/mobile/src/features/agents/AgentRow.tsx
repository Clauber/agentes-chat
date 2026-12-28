import type { Agent } from "@agenteschat/client";
import { opensDetails } from "@agenteschat/client/lib/audience";
import { memo, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from "react-native-reanimated";
import type { Gaze } from "@/agent/AgentAvatar";
import { ListRow, useReducedMotion, useRowSize } from "@/ui";
import { withAlpha } from "@/ui/palette";
import { chatPress } from "../chats/push";
import { SecondLine } from "../chats/SecondLine";
import { AgentFace } from "../shared/Face";
import { useColors } from "../shared/hooks";
import { saidOnce } from "../shared/logic";
import { PickMark } from "../shared/parts";
import { CHOSEN_TINT } from "../shared/SplitPanes";
import { type AgentDoors, FaceDoor, useDoorActions } from "./FaceDoor";
import { agentSplit, useAgentOpener } from "./split";
import type { TeamRowFacts } from "./team-row";

/** What a row's presses do. */
export interface RowDoors extends AgentDoors {
  /** What the row leads to (`rowOpens`), or the agent's page beside the list. */
  open: (agent: Agent) => void;
  /** A finger landed on it: what it leads to is asked for. */
  warm: (agent: Agent) => void;
  /** While agents are being picked: picks it, or puts it back. */
  pick: (agentId: string) => void;
}

/**
 * One agent of the team, in Conversas' own row: its living body at 50 with its presence (in its aura at work, dozing when
 * it can't work), its name, and one line that says one thing: what it waits on you for, what it is on, or what it is on
 * the team. A press opens what the row says (our conversation, or where it waits on you), one on its face its page, and
 * a hold its menu. Beside the list (ADR 0212) a press opens its page there, and the row stays lit while that page shows.
 * Drawn from plain values the screen worked out once: memoized, it draws again only when its own words change.
 */
export const AgentRow = memo(function AgentRow({
  agent: a,
  facts,
  live,
  pinned,
  arriving = null,
  gaze,
  pick,
  doors,
}: {
  agent: Agent;
  facts: TeamRowFacts;
  /** Its face moves (the first rows only); an aura turns on every row. */
  live: boolean;
  /** One of the person's favorites. */
  pinned: boolean;
  /** Just created on this phone: its row comes in, once the place is in front (`here`; its room is empty until then). */
  arriving?: "due" | "here" | null;
  /** Where its face looks while a newcomer comes in. */
  gaze?: Gaze | undefined;
  /** While agents are being picked: whether it is, or that it never can be; null: nothing is being picked. */
  pick: "on" | "off" | "never" | null;
  doors: RowDoors;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const { avatar } = useRowSize();
  const opener = useAgentOpener();
  const chosen = agentSplit.useIsShown(opener?.orgId ?? null, a.id);
  const page = opensDetails(a) && !opener;
  const { line } = facts;
  const actions = useDoorActions(a.id, doors, page);
  // It comes in once, and stays in what brought it.
  const [came, setCame] = useState(arriving !== null);
  if (arriving && !came) setCame(true);
  const row = (
    <ListRow
      onPress={() => doors.open(a)}
      onLongPress={() => doors.hold(a.id)}
      onTouchStart={() => doors.warm(a)}
      {...chatPress}
      {...actions}
      accessibilityRole="button"
      accessibilityLabel={saidOnce(a.name, pinned && t("sidebarFavorites.marked"), facts.said)}
      opens={!opener}
      {...(chosen ? { background: withAlpha(c.ink, CHOSEN_TINT), accessibilityState: { selected: true } } : {})}
      {...(pick
        ? {
            onPress: () => doors.pick(a.id),
            onLongPress: undefined,
            onTouchStart: undefined,
            accessibilityActions: undefined,
            opens: false,
            background: undefined,
            disabled: pick === "never",
            dimmed: pick === "never",
            accessibilityRole: "checkbox" as const,
            accessibilityState: { checked: pick === "on", disabled: pick === "never" },
          }
        : {})}
      leading={
        <FaceDoor agentId={a.id} doors={doors} shut={!page || pick !== null}>
          <AgentFace
            agentId={a.id}
            size={avatar}
            mode={facts.face}
            live={live}
            presence
            gaze={gaze}
            {...(arriving ? { expression: "happy" as const } : {})}
          />
        </FaceDoor>
      }
      title={a.name}
      pinned={pinned}
      sub={line ? (lines) => <SecondLine line={line} fresh={false} lines={lines} /> : null}
      trailing={pick && pick !== "never" ? <PickMark on={pick === "on"} /> : null}
    />
  );
  return came ? <Arrives here={arriving !== "due"}>{row}</Arrives> : row;
});

/**
 * A newcomer's row coming in: from a little below and a touch small, settling on a spring with no overshoot (no finger
 * threw it: nothing to bounce from). With reduced motion it only fades in.
 */
function Arrives({ here, children }: { here: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  const shown = useSharedValue(0);
  useEffect(() => {
    if (!here) return;
    shown.set(
      reduced ? withTiming(1, { duration: 200 }) : withDelay(120, withSpring(1, { duration: 400, dampingRatio: 1 })),
    );
  }, [here, reduced, shown]);
  const look = useAnimatedStyle(() => {
    const v = shown.get();
    return reduced
      ? { opacity: v }
      : { opacity: Math.min(1, v * 1.6), transform: [{ translateY: (1 - v) * 16 }, { scale: 0.96 + 0.04 * v }] };
  });
  return <Animated.View style={look}>{children}</Animated.View>;
}
