import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";
import { Icon, type IconName, PAGE_X, PressScale, Shelf, Text, usePulse } from "@/ui";
import { controlRadius, corners, RADIUS } from "@/ui/radius";
import { SPACE } from "@/ui/rhythm";
import { useColors } from "../shared/hooks";
import { ConnectorIcon } from "./ConnectorIcon";
import type { AppState } from "./logic";
import { standingName } from "./store-words";

/** An app's side on a shelf of them. */
export const APP_TILE = 70;
/** How much of its tile a mark takes, and the tile's cut corner, as an agent's body has one. */
const LOGO = 0.46;
const CUT = 0.09;
/** The pixel on a connected app's corner, how far it stands past it, and the ring that parts it from the tile. */
const PIXEL = 9;
const PAST = 1;
const RING = 3;

type Mark = {
  /** One of ours in a mark's place. */
  icon?: IconName;
  /** How it stands, once connected. */
  state?: AppState | null;
} & Partial<Pick<ComponentProps<typeof ConnectorIcon>, "def" | "image">>;

const tileOf = (size: number) => {
  const round = controlRadius(size);
  return { width: size, height: size, ...corners(round, round, round, Math.round(size * CUT)) };
};

/**
 * An app's mark on its soft tile, as a face stands in a row. Connected, it has a pixel on its corner, as the face of
 * somebody who is here has one; red, the app waits for the person. Its name is said by whoever holds it.
 */
export function AppMark({ size, state, icon, def = null, image = null }: Mark & { size: number }) {
  const c = useColors();
  const logo = Math.round(size * LOGO);
  return (
    <View style={[styles.tile, tileOf(size), { backgroundColor: c.raised }]}>
      {icon ? (
        <Icon name={icon} size={logo - SPACE[1]} color={c.ink} />
      ) : (
        <ConnectorIcon def={def} image={image} label="" size={logo} bare />
      )}
      {state ? (
        <View style={[styles.ring, { backgroundColor: c.bg }]}>
          <View style={[styles.pixel, { backgroundColor: state === "on" ? c.ok : c.danger }]} />
        </View>
      ) : null}
    </View>
  );
}

/** An app as it stands on a shelf: its mark, its name under it and, when it waits for the person, what for. */
export function AppTile({
  name,
  said,
  room = SPACE[1],
  onPress,
  ...mark
}: Mark & {
  name: string;
  /** What a screen reader says of it, when it is more than its name and how it stands. */
  said?: string;
  /** How far the name may go past the tile on each side. */
  room?: number;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const { state } = mark;
  return (
    <PressScale
      to={0.94}
      fill={false}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={said ?? standingName(t, name, state)}
      ripple={{ borderless: true, radius: APP_TILE * 0.75 }}
      style={styles.app}
      contentStyle={styles.appIn}
    >
      <AppMark size={APP_TILE} {...mark} />
      <View style={{ marginHorizontal: -room }}>
        <Text variant="caption" numberOfLines={3} style={styles.name}>
          {name}
        </Text>
        {state && state !== "on" ? (
          <Text variant="caption" tone="danger" style={styles.name}>
            {t(state === "reconnect" ? "connectors.detail.reconnect" : "connectors.noToolsNow")}
          </Text>
        ) : null}
      </View>
    </PressScale>
  );
}

/** The store while it loads: two shelves of apps, each under its heading. */
export function TileBones({ across }: { across: number }) {
  const c = useColors();
  const pulse = usePulse();
  const bone = { backgroundColor: c.plate };
  return (
    <Animated.View style={pulse} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {[0, 1].map((shelf) => (
        <View key={shelf} style={styles.bones}>
          <View style={styles.headBox}>
            <View style={[styles.head, bone]} />
          </View>
          <Shelf tile={APP_TILE} gap={SPACE[4]} across={across}>
            {Array.from({ length: across * 2 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed shapes, never reordered
              <View key={i} style={styles.appIn}>
                <View style={[tileOf(APP_TILE), bone]} />
                <View style={styles.wordsBox}>
                  <View style={[styles.words, bone]} />
                </View>
              </View>
            ))}
          </Shelf>
        </View>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  app: { width: APP_TILE },
  appIn: { gap: SPACE[2] },
  tile: { alignItems: "center", justifyContent: "center", borderCurve: "continuous" },
  name: { textAlign: "center" },
  ring: {
    position: "absolute",
    right: -(PAST + RING),
    bottom: -(PAST + RING),
    padding: RING,
    borderRadius: RING + 2,
  },
  pixel: { width: PIXEL, height: PIXEL, borderRadius: 2 },
  // As a section's heading over its apps, and a name's line under each: what loads takes the same places.
  bones: { paddingHorizontal: PAGE_X, paddingTop: SPACE[6] },
  headBox: { height: 20 + SPACE[3], paddingVertical: SPACE[1] },
  head: { width: 96, height: 12, borderRadius: RADIUS.xs },
  wordsBox: { height: 16, alignItems: "center", justifyContent: "center" },
  words: { width: APP_TILE - SPACE[6], height: 8, borderRadius: RADIUS.xs },
});
