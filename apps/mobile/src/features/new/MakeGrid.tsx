import { firstName } from "@agenteschat/client/lib/format";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { Easing, Keyframe } from "react-native-reanimated";
import { CHROME_MAX_SCALE, corners, Icon, PressScale, SideScroll, Text, usePulse, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { StartPullContext } from "@/ui/start-pull";
import { useFontScale } from "@/ui/text-scale";
import { AgentFace, Face } from "../shared/Face";
import type { MakeItem } from "../tabs/control";
import type { TalkTarget } from "./logic";

const TILE = 56;
const MARK = 24;
const FACE = 48;
/** A face's column: a short name's room under it. */
const FACE_ROOM = 60;
/** From the glass's side to the columns of the tiles. */
const SIDE = SPACE[3] / 2;

/** They come up from the field one after the other, the last one first: the finger is there. */
const RISES = Easing.bezier(0.2, 1.2, 0.4, 1);
const MOST = 8;
const TILES_IN = Array.from({ length: MOST }, (_, i) =>
  new Keyframe({
    0: { opacity: 0, transform: [{ translateY: 16 }, { scale: 0.86 }] },
    100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: RISES },
  })
    .duration(340)
    .delay(50 + (MOST - 1 - i) * 16),
);
const FACES_IN = Array.from({ length: MOST }, (_, i) =>
  new Keyframe({
    0: { opacity: 0, transform: [{ translateY: 10 }] },
    100: { opacity: 1, transform: [{ translateY: 0 }], easing: Easing.out(Easing.quad) },
  })
    .duration(260)
    .delay(30 + i * 14),
);

/**
 * What there is to start, in the glass the search's field grows into (ADR 0339): a tile for each and, under them, the
 * people and the agents to talk to. The field itself stands over the grid's foot, where it always was: `foot` is its
 * room. A file takes a moment to be made: its tile says so, the others waiting, and the grid goes once it is there.
 */
export function MakeGrid({
  items,
  talk,
  foot,
  onPicked,
  onTalk,
  onHeight,
}: {
  items: readonly MakeItem[];
  talk: readonly TalkTarget[];
  foot: number;
  /** One of them was started. */
  onPicked: () => void;
  onTalk: (who: TalkTarget) => void;
  onHeight: (height: number) => void;
}) {
  const { t } = useTranslation();
  const { reducedMotion } = useTheme();
  const across = useFontScale() > CHROME_MAX_SCALE ? 3 : 4;
  const [making, setMaking] = useState<string | null>(null);
  const start = async (item: MakeItem) => {
    const made = item.onPress();
    if (made instanceof Promise) {
      setMaking(item.label);
      await made;
      setMaking(null);
    }
    onPicked();
  };
  return (
    <View
      style={[styles.grid, { paddingBottom: foot }]}
      onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))}
    >
      <View style={styles.tiles}>
        {items.map((item, i) => (
          <Animated.View
            key={item.label}
            entering={reducedMotion ? undefined : TILES_IN[Math.min(i, MOST - 1)]}
            // A hair under its share: three thirds may round up to more than the row.
            style={{ width: `${100 / across - 0.01}%` }}
          >
            <Tile
              item={item}
              busy={making === item.label}
              disabled={item.disabled === true || making !== null}
              onPress={() => void start(item)}
            />
          </Animated.View>
        ))}
      </View>
      {talk.length > 0 ? (
        // The strip keeps every drag: a pull there is nobody's (`features/menu`).
        <StartPullContext value={null}>
          <SideScroll
            fade={null}
            accessibilityLabel={t("mobile.new.talk")}
            keyboardShouldPersistTaps="always"
            style={styles.strip}
            contentContainerStyle={styles.faces}
          >
            {talk.map((who, i) => (
              <Animated.View
                key={`${who.type} ${who.id}`}
                entering={reducedMotion ? undefined : FACES_IN[Math.min(i, MOST - 1)]}
              >
                <PressScale
                  haptic={false}
                  fill={false}
                  disabled={making !== null}
                  onPress={() => onTalk(who)}
                  accessibilityRole="button"
                  accessibilityLabel={who.name}
                  style={styles.face}
                  contentStyle={styles.faceIn}
                >
                  {who.type === "agent" ? (
                    <AgentFace agentId={who.id} size={FACE} live={false} presence />
                  ) : (
                    <Face who={{ type: "person", id: who.id }} size={FACE} live={false} presence />
                  )}
                  <Text variant="footnote" tone="ink2" numberOfLines={1} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
                    {who.type === "agent" ? who.name : firstName(who.name)}
                  </Text>
                </PressScale>
              </Animated.View>
            ))}
          </SideScroll>
        </StartPullContext>
      ) : null}
    </View>
  );
}

function Tile({
  item,
  busy,
  disabled,
  onPress,
}: {
  item: MakeItem;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const pulse = usePulse();
  return (
    <PressScale
      to={0.94}
      fill={false}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item.label}
      accessibilityState={{ disabled, busy }}
      ripple={{ borderless: true, radius: TILE * 0.75 }}
      style={disabled && !busy ? styles.off : null}
      contentStyle={styles.tile}
    >
      <Animated.View style={[styles.mark, { backgroundColor: colors.tonal }, busy ? pulse : null]}>
        <Icon name={item.icon} size={MARK} color={colors.ink} />
      </Animated.View>
      <Text variant="footnote" maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.label}>
        {item.label}
      </Text>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  grid: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: SPACE[4] + SPACE[1] },
  tiles: { flexDirection: "row", flexWrap: "wrap", rowGap: SPACE[4], paddingHorizontal: SIDE },
  tile: { alignItems: "center", gap: SPACE[2], paddingHorizontal: SPACE[1] / 2 },
  mark: { width: TILE, height: TILE, alignItems: "center", justifyContent: "center", ...corners(20, 20, 20, 7) },
  label: { textAlign: "center" },
  off: { opacity: 0.4 },
  strip: { marginTop: SPACE[4] },
  faces: { paddingHorizontal: SPACE[3], gap: SPACE[1], paddingTop: SPACE[1] },
  face: { width: FACE_ROOM },
  faceIn: { alignItems: "center", gap: SPACE[3] / 2 },
});
