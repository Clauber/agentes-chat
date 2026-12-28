import { type ReactNode, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import {
  Button,
  DecisionEdges,
  DecisionKeys,
  DecisionMade,
  type DecisionOutcome,
  DecisionRow,
  ICON_BUTTON_SIZE,
  PAGE_X,
  Pressable,
  Text,
  textLineOf,
  useFontScale,
} from "@/ui";
import { OnCard } from "@/ui/on-card";
import { SPACE } from "@/ui/rhythm";
import { REQUEST_RADIUS } from "./bubble-part";
import { CardDots, type CardMenu, DOTS_END } from "./CardDots";
import { AgentFace } from "./Face";
import { useColors } from "./hooks";

/** How tall what leads the card is: an agent's face, or what stands for whoever asks (`leading`). */
export const WAITING_FACE = 32;

export interface WaitingCardProps {
  /** The agent asking: its face leads the card. */
  agentId?: string | null;
  /** Leads the card when no agent asks (a computer's tile, the faces of who wants to join), `WAITING_FACE` tall. */
  leading?: ReactNode;
  /** Who asks ("Ada", "TikTok"). */
  name?: string;
  /** Under the name, quiet: where and when ("#marketing · 2 min ago"), or what kind of thing it is. */
  from?: string;
  title?: string;
  /** How many of the title's lines show. 0 shows all of them. */
  titleLines?: number;
  /** Under the title, in muted: why, where it acts, what it costs. */
  children?: ReactNode;
  /** The ⋯ at the end of the first line. */
  menu?: CardMenu | null;
  /** The one way to answer it, for what takes more than a yes or a no: it opens where it is answered. */
  action?: { label: string; onPress: () => void } | null;
  /** The answer given on the card itself (a `DecisionRow`), in place of `action`. */
  decision?: ReactNode;
  /** Decided here a moment ago: the key that did it says how it went (`useDecisionMade`). */
  made?: DecisionOutcome | null;
  /** A touch on its words. */
  onPress?: () => void;
  /** What a screen reader says of the words, when it isn't the words themselves. */
  accessibilityLabel?: string;
}

/**
 * One thing waiting on you, on a screen's paper (ADR 0339): a soft card of its own, in the shape and with the keys of
 * the conversation's request card (ADR 0273), whose corner is its keys' and the 8 they stand from its edges. Who asks
 * leads it, with where and when under the name and its ⋯ at the end. Then what it takes in words, the card's one strong
 * line, and why in muted. The answer is last, its main key the one strong button. A touch on the words opens it whole.
 *
 * It takes the room it is given: in a strip, whose cards are as tall as the tallest, the words take what is over, so
 * every card's answer stands on one line at the foot. With nobody to name (an approval on its own agent's page) the
 * title leads.
 */
export function WaitingCard({
  agentId,
  leading,
  name,
  from,
  title,
  titleLines = 3,
  children,
  menu,
  action,
  decision,
  made,
  onPress,
  accessibilityLabel,
}: WaitingCardProps) {
  const c = useColors();
  const scale = useFontScale();
  const keys = useMemo(() => ({ fill: c.lift, lift: `inset 0px 0px 0px 0.5px ${c.line2}` }), [c]);
  const answer =
    decision ??
    (action ? (
      <DecisionRow main={<Button variant="primary" size="ask" wide label={action.label} onPress={action.onPress} />} />
    ) : null);
  const headed = Boolean(name || from);
  // The ⋯ stands in the middle of the first line, whatever that is, out of the words' press.
  const first = headed
    ? Math.max(WAITING_FACE, textLineOf("cardTitle", scale).height + textLineOf("footnote", scale).height)
    : textLineOf("title", scale).height;
  const top = headed ? SPACE[3] : SPACE[4];
  const clear = menu ? styles.clear : null;
  return (
    <OnCard.Provider value>
      <DecisionKeys.Provider value={keys}>
        <DecisionEdges.Provider value={EDGES}>
          <View style={[styles.card, { backgroundColor: c.raised }]}>
            <Pressable
              onPress={onPress}
              disabled={!onPress}
              accessibilityRole={onPress ? "button" : undefined}
              accessibilityLabel={accessibilityLabel}
              style={({ pressed }) => [
                styles.words,
                { paddingTop: top },
                answer ? null : styles.last,
                pressed && styles.pressed,
              ]}
            >
              {headed ? (
                <View style={[styles.head, clear]}>
                  {agentId ? <AgentFace agentId={agentId} size={WAITING_FACE} live={false} /> : leading}
                  <View style={styles.grow}>
                    {name ? (
                      <Text variant="cardTitle" numberOfLines={1}>
                        {name}
                      </Text>
                    ) : null}
                    {from ? (
                      <Text variant="footnote" tone="muted" numberOfLines={1}>
                        {from}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ) : null}
              {title || children ? (
                <View style={styles.said}>
                  {title ? (
                    <Text variant="title" numberOfLines={titleLines || undefined} style={headed ? null : clear}>
                      {title}
                    </Text>
                  ) : null}
                  {children}
                </View>
              ) : null}
            </Pressable>
            {answer ? (
              <DecisionMade.Provider value={made ?? null}>
                <View style={styles.answer}>{answer}</View>
              </DecisionMade.Provider>
            ) : null}
            {menu ? (
              <View style={[styles.dots, { top: top + (first - ICON_BUTTON_SIZE) / 2 }]}>
                <CardDots menu={menu} />
              </View>
            ) : null}
          </View>
        </DecisionEdges.Provider>
      </DecisionKeys.Provider>
    </OnCard.Provider>
  );
}

/** The card's room at its sides and under its last line, which its answer's keys take back to stand 8 from the edges. */
const EDGES = { x: PAGE_X, y: SPACE[4] };

const styles = StyleSheet.create({
  // As wide as what holds it. Its height is what it says; in a strip's row it is stretched to the tallest card's.
  card: { width: "100%", borderRadius: REQUEST_RADIUS, borderCurve: "continuous" },
  words: { flexGrow: 1, paddingHorizontal: EDGES.x, paddingBottom: SPACE[3], gap: SPACE[3] },
  last: { paddingBottom: EDGES.y },
  head: { flexDirection: "row", alignItems: "center", gap: SPACE[3] },
  // The room the ⋯ takes from the first line, and 8 between them.
  clear: { paddingRight: DOTS_END + ICON_BUTTON_SIZE + SPACE[2] - EDGES.x },
  said: { gap: SPACE[1] },
  answer: { paddingHorizontal: EDGES.x, paddingBottom: EDGES.y },
  dots: { position: "absolute", right: DOTS_END },
  grow: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.6 },
});
