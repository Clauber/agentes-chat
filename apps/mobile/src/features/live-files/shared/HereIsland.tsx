import type { PeerUser } from "@agenteschat/live/awareness";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import {
  Button,
  besideFold,
  CHROME_MAX_SCALE,
  motion,
  PAGE_X,
  Text,
  TOUCH,
  useFoldRoom,
  useLeaving,
  useReducedMotion,
} from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { LEAVES, OnGlass, Rises, useDockSurface } from "@/ui/useFieldSurface";
import { Face } from "../../shared/Face";

/** What it says of someone: what they do ("Ada is presenting") or that one follows them, and the one thing to do. */
export interface Here {
  who: PeerUser;
  words: string;
  action: string;
  onAction: () => void;
}

/**
 * A pill of glass over a live file about someone else in it (ADR 0196 §5, ADR 0339): whom this person follows there, or
 * who presents, with one thing to do ("Stop", "Follow"). It comes and goes by itself as there is something to say
 * (`here`). It stands at the top of what it floats over, or at the foot (`bottom`), over a page's own glass, where the
 * page's title is in sight. Folded like a book, it keeps beside the fold (ADR 0212).
 */
export function HereIsland({
  here,
  top = SPACE[4],
  bottom,
}: {
  here: Here | null;
  /** Its distance from the top of what it floats over. */
  top?: number;
  /** Or from its foot. */
  bottom?: number | undefined;
}) {
  const reduced = useReducedMotion();
  const fold = useFoldRoom();
  const { shown, leaving } = useLeaving(here, reduced ? 0 : motion.fast);
  if (!shown) return null;
  const foot = bottom !== undefined;
  return (
    <View
      pointerEvents={leaving ? "none" : "box-none"}
      style={[styles.at, foot ? { bottom } : { top }, fold && besideFold(fold)]}
    >
      <Pill here={shown} stays={!leaving} from={foot ? RISES : -RISES} />
    </View>
  );
}

function Pill({ here: { who, words, action, onAction }, stays, from }: { here: Here; stays: boolean; from: number }) {
  const { glass, surface, back } = useDockSurface(TOUCH / 2, stays);
  const inside = (
    <>
      <Face who={{ type: who.kind === "agent" ? "agent" : "person", id: who.id }} size={FACE} live={false} />
      <Text variant="cardTitle" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.words}>
        {words}
      </Text>
      <Button variant="secondary" size="sm" centered label={action} onPress={onAction} />
    </>
  );
  return (
    <Animated.View style={[styles.room, glass ? null : [LEAVES, { opacity: stays ? 1 : 0 }]]}>
      <Rises glass={glass} from={from}>
        <View style={[styles.pill, surface]} accessibilityLiveRegion="polite">
          {back}
          {glass ? (
            <OnGlass on={stays} style={styles.line}>
              {inside}
            </OnGlass>
          ) : (
            <View style={styles.line}>{inside}</View>
          )}
        </View>
      </Rises>
    </Animated.View>
  );
}

const FACE = 28;
/** As far from the pill's end as from its top. */
const ROOM = (TOUCH - FACE) / 2;
/** How far out of its place it starts, toward the edge it stands at. */
const RISES = 6;

const styles = StyleSheet.create({
  at: { position: "absolute", left: 0, right: 0, alignItems: "center", paddingHorizontal: PAGE_X },
  room: { maxWidth: "100%" },
  pill: { minHeight: TOUCH, borderRadius: TOUCH / 2, borderCurve: "continuous", justifyContent: "center" },
  line: { flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingStart: ROOM, paddingEnd: SPACE[1] },
  words: { flexShrink: 1, fontWeight: "500" },
});
