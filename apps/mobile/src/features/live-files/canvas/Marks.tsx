import type { ShapeView } from "@agenteschat/live/canvas";
import { type ComponentProps, memo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { CHROME_MAX_SCALE, corners as cut, EdgeGrip, Text, useTheme } from "@/ui";
import { flat } from "@/ui/flat";
import { Face } from "../../shared/Face";
import { HOLDER } from "../shared/holder";
import { HANDLE_REACH, type Ring } from "./hand";
import { LaidOut, type Lift, Placed } from "./Placed";
import { PIN } from "./press";

/*
 * What stands over the things of a canvas and goes with them (ADR 0339): the ring around what is chosen and its handle,
 * what others have chosen, the names of the sections, the comments. They keep their own size on the screen at any zoom.
 * All of them are laid out for the zoom the plane rests at (`k`): the plane draws them anew for another one, since what
 * the UI thread moves would hear of it a frame late.
 */

type Zoom = Pick<SharedValue<number>, "get">;
type Who = ComponentProps<typeof Face>["who"];

/** What it holds is laid out in points, and stays that large whatever the zoom is. */
function OwnSize({ zoom, k = 1, from, children }: { zoom: Zoom; k?: number; from?: string; children: ReactNode }) {
  const size = useAnimatedStyle(() => ({ transform: flat(k / zoom.get()) }), [zoom, k]);
  return <Animated.View style={[styles.row, from ? { transformOrigin: from } : null, size]}>{children}</Animated.View>;
}

/** The line of a ring, in points. */
const LINE = 2;

/** A ring along the corners of what it goes around, with the page's own ground between them. */
function Around({
  ring: {
    corners: [tl, tr, br, bl],
    out,
  },
  k,
  zoom,
  color,
}: {
  ring: Ring;
  k: number;
  zoom: Zoom;
  color: string;
}) {
  const { colors: c } = useTheme();
  const line = useAnimatedStyle(() => {
    const point = k / zoom.get();
    const far = (out + LINE) * point;
    return {
      left: -far,
      top: -far,
      right: -far,
      bottom: -far,
      borderWidth: LINE * point,
      borderTopLeftRadius: tl * k + far,
      borderTopRightRadius: tr * k + far,
      borderBottomRightRadius: br * k + far,
      borderBottomLeftRadius: bl * k + far,
    };
  }, [zoom, k, out, tl, tr, br, bl]);
  const ground = useAnimatedStyle(() => {
    const far = (out * k) / zoom.get();
    return {
      borderWidth: far,
      borderTopLeftRadius: tl * k + far,
      borderTopRightRadius: tr * k + far,
      borderBottomRightRadius: br * k + far,
      borderBottomLeftRadius: bl * k + far,
    };
  }, [zoom, k, out, tl, tr, br, bl]);
  return (
    <Animated.View style={[styles.ring, { borderColor: color }, line]}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderColor: c.bg }, ground]} />
    </Animated.View>
  );
}

/** The round handle that stretches a thing, and the ground around it. */
const HANDLE = 11;
const HANDLE_RIM = 2;
const HANDLE_OUT = HANDLE / 2 + HANDLE_RIM;

/** The ring of something chosen: mine, in ink, with its handle where it stretches; or in the `tint` of `who` chose it. */
export const RingMark = memo(function RingMark({
  ring,
  k,
  zoom,
  lift,
  veil,
  handle = false,
  tint,
  who,
}: {
  ring: Ring;
  k: number;
  zoom: Zoom;
  lift: Lift | null;
  veil: Zoom | null;
  handle?: boolean;
  tint?: string | undefined;
  who?: Who;
}) {
  const { colors: c } = useTheme();
  const { at, way } = ring;
  return (
    <Placed at={at} k={k} lift={way === "along" ? lift : null} veil={way === "bent" ? veil : null}>
      <LaidOut w={at.w} h={at.h} k={k}>
        <Around ring={ring} k={k} zoom={zoom} color={tint ?? c.ink} />
        {handle ? (
          <View style={styles.end}>
            <OwnSize zoom={zoom} k={k}>
              <View style={[styles.handle, { backgroundColor: c.ink, borderColor: c.bg }]}>
                <EdgeGrip reach={HANDLE_REACH - HANDLE_OUT} />
              </View>
            </OwnSize>
          </View>
        ) : null}
        {who ? (
          <OwnSize zoom={zoom} k={k}>
            <View style={[styles.face, { backgroundColor: tint }]}>
              <Face who={who} size={FACE} live={false} />
            </View>
          </OwnSize>
        ) : null}
      </LaidOut>
    </Placed>
  );
});

/** Someone's face on the corner of what they chose, and the rim of their colour around it. */
const FACE = 16;
const FACE_RIM = 2;

/** How far over its section a name stands, in points. */
const NAME_AIR = 4;

export const SectionName = memo(function SectionName({
  shape,
  k,
  zoom,
  lift,
}: {
  shape: ShapeView;
  k: number;
  zoom: Zoom;
  lift: Lift | null;
}) {
  const { colors: c } = useTheme();
  const { w, h, name } = shape;
  return (
    <Placed at={shape} k={k} lift={lift}>
      <LaidOut w={w} h={h} k={k}>
        <View style={styles.over}>
          <OwnSize zoom={zoom} k={k} from="left bottom">
            <Text
              variant="footnote"
              numberOfLines={1}
              maxFontSizeMultiplier={CHROME_MAX_SCALE}
              style={[styles.name, { color: c.muted, maxWidth: w * k }]}
            >
              {name}
            </Text>
          </OwnSize>
        </View>
      </LaidOut>
    </Placed>
  );
});

/** A comment's plate around its face, in points. */
const PIN_PAD = 3;

/** A comment (ADR 0199): its author's face on a plate whose cut corner is on the place it speaks of. */
export const PinMark = memo(function PinMark({
  x,
  y,
  k,
  zoom,
  author,
}: {
  x: number;
  y: number;
  k: number;
  zoom: Zoom;
  author: Who;
}) {
  const { colors: c, shadows } = useTheme();
  return (
    <Placed at={{ x, y, w: 0, h: 0 }} k={k} lift={null}>
      <OwnSize zoom={zoom}>
        <View style={[styles.pin, { backgroundColor: c.lift, boxShadow: shadows.e2 }]}>
          <Face who={author} size={PIN - 2 * PIN_PAD} live={false} />
        </View>
      </OwnSize>
    </Placed>
  );
});

const styles = StyleSheet.create({
  // As wide as what is in it needs, though never of no size (`HOLDER`), and no place taken in what holds it.
  row: { position: "absolute", minWidth: 1, flexDirection: "row", transformOrigin: "left top" },
  ring: { position: "absolute" },
  end: { ...HOLDER, left: "100%", top: "100%" },
  over: { ...HOLDER, height: 0, flexDirection: "row", alignItems: "flex-end" },
  handle: {
    position: "absolute",
    left: -HANDLE_OUT,
    top: -HANDLE_OUT,
    width: 2 * HANDLE_OUT,
    height: 2 * HANDLE_OUT,
    borderRadius: HANDLE_OUT,
    borderWidth: HANDLE_RIM,
  },
  face: {
    position: "absolute",
    left: -(FACE / 2 + FACE_RIM),
    top: -(FACE / 2 + FACE_RIM),
    padding: FACE_RIM,
    borderRadius: 7,
  },
  name: { fontWeight: "600", marginBottom: NAME_AIR },
  pin: {
    position: "absolute",
    left: 0,
    bottom: 0,
    padding: PIN_PAD,
    ...cut(14, 14, 14, 3),
  },
});
