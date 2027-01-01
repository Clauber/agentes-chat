import { useApprovals } from "@agenteschat/client";
import { approveAllByAgent } from "@agenteschat/client/lib/approval-card";
import { type ReactElement, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { CardStrip, STRIP_GAP, StripButton, useFontScale, usePulse, useReducedMotion, useStripSides } from "@/ui";
import { useContentWidth, useReadableSide } from "@/ui/area";
import { CLOSES_UP, FADE_IN, LIFT_OUT } from "@/ui/entrances";
import { SPACE } from "@/ui/rhythm";
import { AllOfAgent } from "../approvals/AllOfAgent";
import { isDeviceNotice } from "../devices/logic";
import { waitingHref } from "../links/logic";
import { useWarm } from "../links/warm";
import { REQUEST_RADIUS } from "../shared/bubble-part";
import { useColors, useOrgId } from "../shared/hooks";
import { type WaitingDoors, WaitingOneCard } from "./WaitingCards";
import { STRIP_MOST, type StripRoom, steadyRoom, stripCardWidth, type WaitingOne } from "./waiting-cards";

interface CardsProps {
  cards: readonly WaitingOne[];
  doors: WaitingDoors;
}

/**
 * What waits on you, at the top of the inbox: a card each (`WaitingOneCard`), side by side, decided right there. One
 * decided lifts off and the next takes its place, its keys where that one's were (`steadyRoom`), so what waits goes
 * by under one thumb. A lone one takes the page's width. It ends on "See all", which reads them down the page, once
 * there is more of them than the eye has at once. `afresh`: it takes its own size again (`useWaitingCards`).
 */
export function WaitingStrip({
  cards,
  count,
  doors,
  afresh,
}: CardsProps & {
  /** How many things wait in all, the ones past the cards too. */
  count: number;
  afresh: boolean;
}) {
  const { t } = useTranslation();
  const page = useContentWidth() - 2 * useReadableSide();
  const { room, onLayout } = useSteadyRoom(cards, `${page} ${useFontScale()}`, afresh);
  const width = stripCardWidth(page, room.several);
  const shown = cards.slice(0, STRIP_MOST);
  const label = t("notifications.wait.title");
  const all = t("home.seeAll");
  return (
    <View onLayout={onLayout}>
      <CardStrip label={label} widths={shown.map(() => width)} least={room.least}>
        <Cards cards={shown} doors={doors} width={width} />
        {count > IN_SIGHT ? (
          <StripButton icon="right" label={all} said={`${all}, ${label}, ${count}`} onPress={doors.whole} />
        ) : null}
      </CardStrip>
    </View>
  );
}

/** How many of them the eye has at once: the one in front and the next, peeking in. */
const IN_SIGHT = 2;

/** `of`: what its size was measured on (the page's width, the text size). Another one, and it starts over. */
function useSteadyRoom(cards: readonly WaitingOne[], of: string, afresh: boolean) {
  const tall = useRef(0);
  const drawn = useRef<{ of: string; room: StripRoom } | null>(null);
  const was = !afresh && drawn.current?.of === of ? drawn.current.room : null;
  const room = steadyRoom(
    was,
    cards.map((one) => one.key),
    tall.current,
  );
  useLayoutEffect(() => {
    drawn.current = { of, room };
  });
  return {
    room,
    onLayout: (e: { nativeEvent: { layout: { height: number } } }) => {
      tall.current = e.nativeEvent.layout.height;
    },
  };
}

/**
 * What waits on you read down the page, each card whole and as wide as it. An agent with several requests has a card
 * over them that decides them all at once. `of`: one agent's cards alone, on its page.
 */
export function WaitingColumn({ of, ...cards }: CardsProps & { of?: string }) {
  const groups = approveAllByAgent(useApprovals(useOrgId()).data ?? []).filter((g) => !of || g.agentId === of);
  return <Cards {...cards} over={groups.map((group) => <AllOfAgent key={group.agentId} group={group} />)} />;
}

/** Where a card that isn't decided on itself is answered: asked for as the finger lands on it. */
const answeredAt = ({ n, approval }: WaitingOne) => (!n || approval || isDeviceNotice(n.kind) ? null : waitingHref(n));

/**
 * The cards alone, side by side in a strip (`width`), else one under the other, `over` before them. One that comes
 * fades in where it is.
 */
function Cards({ cards, doors, width, over }: CardsProps & { width?: number; over?: readonly ReactElement[] }) {
  const warm = useWarm();
  const moves = useReducedMotion() ? null : { entering: FADE_IN, exiting: LIFT_OUT, layout: CLOSES_UP };
  return (
    // As the whole of them comes and goes none has a motion of its own. In one view: it wraps several children one by
    // one, and then none leaves with its own.
    <LayoutAnimationConfig skipEntering skipExiting>
      <View collapsable={false} style={width ? styles.row : styles.cards}>
        {over?.map((card) => (
          <Animated.View key={card.key} {...moves}>
            {card}
          </Animated.View>
        ))}
        {cards.map((one) => (
          <Animated.View
            key={one.key}
            {...moves}
            style={width ? [styles.card, { width }] : null}
            onTouchStart={() => warm(answeredAt(one))}
          >
            <WaitingOneCard one={one} doors={doors} {...(width ? { width } : {})} />
          </Animated.View>
        ))}
      </View>
    </LayoutAnimationConfig>
  );
}

/** The strip's shape while what waits is read for the first time: a card and the next one's edge. */
export function StripBones() {
  const c = useColors();
  const page = useContentWidth() - 2 * useReadableSide();
  const pulse = usePulse();
  const { box, edges } = useStripSides();
  const bone = [styles.bone, { width: stripCardWidth(page, true), backgroundColor: c.plate }];
  return (
    <Animated.View
      style={[styles.bones, box, edges, pulse]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={bone} />
      <View style={bone} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Its cards are as tall as the tallest: each stands in a row, which stretches the card itself.
  row: { flexDirection: "row", gap: STRIP_GAP },
  card: { flexDirection: "row" },
  cards: { gap: STRIP_GAP },
  bones: {
    flexDirection: "row",
    overflow: "hidden",
    gap: STRIP_GAP,
    paddingTop: SPACE[2],
    paddingBottom: SPACE[3],
  },
  // A request of a line's title and two of why.
  bone: { height: 172, flexShrink: 0, borderRadius: REQUEST_RADIUS, borderCurve: "continuous" },
});
