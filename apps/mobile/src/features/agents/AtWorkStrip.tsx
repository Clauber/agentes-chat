import type { WorkItem } from "@agenteschat/client/lib/working";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { useAppActive } from "@/lib/useAppActive";
import {
  CardStrip,
  PressScale,
  STRIP_GAP,
  StripButton,
  Text,
  textLineOf,
  useFontScale,
  useReducedMotion,
  useTheme,
} from "@/ui";
import { CLOSES_UP, FADE_IN, FADE_IN_LATE, LIFT_OUT } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { useContentWidth, useReadableSide } from "@/ui/pane";
import { SPACE } from "@/ui/rhythm";
import { AgentFace } from "../shared/Face";
import { useFocusHeard } from "../shared/focus";
import { useSettled } from "../shared/hooks";
import { useTasksToday } from "../task-manager/hooks";
import { atWorkIds, stripAgents } from "./at-work";
import { type AgentDoors, FaceDoor, useDoorActions } from "./FaceDoor";
import type { TeamState } from "./team-list";
import { QUIET_POLL_MS, useWorkCards, WORKING_POLL_MS, type WorkCard } from "./useWorkCards";
import { WorkSteps } from "./WorkSteps";
import { isOnScreen, WorkWindow } from "./WorkWindow";
import type { WorkCardFacts } from "./work-card";

/** Only this many cards ask for the picture of what they see: each is a screenshot, and the eye has two at once. */
const PICTURES = 3;
/** The cards whose face moves, as a list's first rows; an aura turns on all of them. */
const LIVE_CARDS = 3;
/** A card's side, which grows with the words, so far. */
const CARD = 236;
const CARD_GROWS = 1.4;
const FACE = 36;

/**
 * Who is at work now, on top of Agentes: a card each, with what it is on, a window on what it has open and its steps in
 * pixels. A press opens the work itself, one on the face the agent. It ends on "See all", the task manager.
 *
 * Agents start and end by themselves all the time. While somebody looks at the strip a card keeps its place and says
 * how its work went, and who starts comes in at its end; it is told anew when the place comes in front again, or on a
 * pull. It asks by itself, so the list under it isn't drawn again for what a card says.
 */
export function AtWorkStrip({
  states,
  work,
  ready,
  afresh,
  onMissing,
  doors,
}: {
  states: ReadonlyMap<string, TeamState>;
  work: readonly WorkItem[];
  /** Who works has been read. */
  ready: boolean;
  /** Who works is being read again. */
  afresh: boolean;
  /** Told whether this server has no task manager: then nothing leads to one. */
  onMissing: (missing: boolean) => void;
  doors: AgentDoors;
}) {
  const { t } = useTranslation();
  const active = useAppActive();
  const looked = useFocusHeard() && active;
  const settled = useSettled(looked);
  const drawn = useRef<readonly string[] | null>(null);
  const ids = ready ? stripAgents(atWorkIds(states, work), settled && !afresh ? drawn.current : null) : NOBODY;
  useLayoutEffect(() => {
    drawn.current = ready ? ids : null;
  });
  const tasks = useTasksToday({ pollMs: ids.length > 0 ? WORKING_POLL_MS : QUIET_POLL_MS });
  const missing = tasks.isError && !tasks.data;
  useEffect(() => onMissing(missing), [missing, onMissing]);
  const cards = useWorkCards(ids, states, tasks.data);
  const reduced = useReducedMotion();
  const page = useContentWidth() - 2 * useReadableSide();
  const width = Math.min(page, Math.round(CARD * Math.min(useFontScale(), CARD_GROWS)));
  const label = t("mobile.agents.workingSection");
  const all = t("home.seeAll");
  return (
    <View>
      {cards.length > 0 ? (
        <Animated.View entering={reduced ? undefined : FADE_IN_LATE} exiting={reduced ? undefined : LIFT_OUT}>
          <CardStrip label={label} widths={cards.map(() => width)}>
            <Cards cards={cards} width={width} looked={looked} doors={doors} />
            {missing ? null : (
              <StripButton
                icon="list"
                label={all}
                said={`${all}, ${t("mobile.taskManager.title")}`}
                onPress={() => router.push("/task-manager")}
              />
            )}
          </CardStrip>
        </Animated.View>
      ) : null}
    </View>
  );
}

const NOBODY: readonly string[] = [];

function Cards({
  cards,
  width,
  looked,
  doors,
}: {
  cards: readonly WorkCard[];
  width: number;
  looked: boolean;
  doors: AgentDoors;
}) {
  const moves = useReducedMotion() ? null : { entering: FADE_IN, exiting: LIFT_OUT, layout: CLOSES_UP };
  const onScreen = cards.filter(({ facts }) => isOnScreen(facts.window));
  const pictured = new Set(onScreen.slice(0, PICTURES).map((card) => card.id));
  return (
    // As the whole of them comes and goes none has a motion of its own. In one view: it wraps several children one by
    // one, and then none leaves with its own.
    <LayoutAnimationConfig skipEntering skipExiting>
      <View collapsable={false} style={styles.cards}>
        {cards.map(({ id, facts, color, page }, i) => (
          <Animated.View key={id} {...moves}>
            <OneAtWork
              agentId={id}
              facts={facts}
              color={color}
              width={width}
              live={i < LIVE_CARDS}
              pictured={looked && pictured.has(id)}
              page={page}
              doors={doors}
            />
          </Animated.View>
        ))}
      </View>
    </LayoutAnimationConfig>
  );
}

/** One agent at work. Its height adds up from its parts, whatever each says: a card's news never moves the strip. */
const OneAtWork = memo(function OneAtWork({
  agentId,
  facts,
  color,
  width,
  live,
  pictured,
  page,
  doors,
}: {
  agentId: string;
  facts: WorkCardFacts;
  color: AgentColorName;
  width: number;
  live: boolean;
  pictured: boolean;
  page: boolean;
  doors: AgentDoors;
}) {
  const { colors: c, scheme } = useTheme();
  const line = textLineOf("small", useFontScale()).height;
  const actions = useDoorActions(agentId, doors, page);
  return (
    <PressScale
      haptic={false}
      onPress={() => router.push(facts.opens)}
      onLongPress={() => doors.hold(agentId)}
      accessibilityRole="button"
      accessibilityLabel={facts.said}
      {...actions}
      style={[
        styles.card,
        { width, backgroundColor: scheme === "dark" ? c.raised : c.bg, boxShadow: `0px 0px 0px 0.5px ${c.line2}` },
      ]}
      contentStyle={styles.inside}
    >
      <View style={styles.head}>
        <FaceDoor agentId={agentId} doors={doors} shut={!page}>
          <AgentFace agentId={agentId} size={FACE} mode={facts.on ? "run" : "idle"} live={live} />
        </FaceDoor>
        <View style={styles.who}>
          <Text variant="cardTitle" numberOfLines={1}>
            {facts.name}
          </Text>
          <Text variant="footnote" tone={facts.calls ? "ink" : "muted"} numberOfLines={1}>
            {facts.stands}
          </Text>
        </View>
      </View>
      <Text variant="small" tone="ink" numberOfLines={2} style={[styles.what, { height: 2 * line }]}>
        {facts.what}
      </Text>
      <WorkWindow agentId={agentId} pictured={pictured} open={{ ...facts, color }} />
      <View style={styles.steps}>
        <WorkSteps color={color} steps={facts.steps} />
      </View>
    </PressScale>
  );
});

const styles = StyleSheet.create({
  cards: { flexDirection: "row", gap: STRIP_GAP },
  // An agent's own shape: what one of them says has its tight corner at its lower left.
  card: {
    borderRadius: 20,
    borderBottomLeftRadius: 6,
    borderCurve: "continuous",
  },
  inside: { padding: SPACE[4] },
  head: { flexDirection: "row", alignItems: "center", gap: SPACE[3] },
  who: { flex: 1, minWidth: 0 },
  what: { marginTop: SPACE[2], marginBottom: SPACE[3] },
  steps: { marginTop: SPACE[3] },
});
