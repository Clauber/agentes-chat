import {
  type ComponentProps,
  memo,
  type ReactNode,
  startTransition,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { type LayoutChangeEvent, PixelRatio, Platform, StyleSheet, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { PdfView } from "react-native-pdf-light";
import Animated, { type SharedValue, useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { corners, RADIUS, usePulse, useTheme } from "@/ui";
import { useContentWidth } from "@/ui/pane";
import { touchLanded } from "@/ui/touched";
import { LaidOut } from "../../live-files/canvas/Placed";
import { crisp } from "../../live-files/shared/crisp";
import { HOLDER } from "../../live-files/shared/holder";
import { useSlideFrame } from "../../live-files/slides/SlidePaper";
import { type MediaPin, pagePins } from "../../live-files/talk/logic";
import { PicturePins } from "../../live-files/talk/PicturePins";
import { LoadFailed } from "../../shared/FirstUse";
import { useLatest } from "../../shared/parts";
import { frameOf, type PdfCamera, resizes, usePlane, useRides } from "./pdf-camera";
import {
  drawnAt,
  laidFor,
  PAGE_GAP,
  PAGE_W,
  type PdfLaid,
  type PdfSheet,
  pagesOf,
  pdfLayout,
  wholePage,
} from "./pdf-view";
import { useGoesWithPages, usePdfGestures } from "./usePdfGestures";

/** The copy of a PDF on the phone its pages are drawn from, and those of them that couldn't be. */
export interface PdfSource {
  path: string;
  /** By their index. */
  failed: ReadonlySet<number>;
  onFailed: (index: number) => void;
  /** They are on their way again. */
  busy: boolean;
}

/** A sheet of paper: its corners a little less round than a card's, whose words stand farther from them. */
const PAPER = corners(RADIUS.btn, RADIUS.btn, RADIUS.btn, RADIUS.xs);

/** What the pages' places are until the file says how large they are. */
const A4 = { width: 595, height: 842 };
export const FIRST_SHEETS: PdfSheet[] = pdfLayout([A4, A4]);

/** The most dots one page is drawn with. Android holds each of them twice while it draws it. */
const MOST_DOTS = Platform.OS === "android" ? 8_000_000 : 12_000_000;

/**
 * How far past its foot a page is drawn (points). Its height is no whole number of dots, and where a picture ends within
 * one it has a dark line on an iPhone: its sheet of paper is cut before that.
 */
const PAST = 2;

type Tells = Parameters<typeof usePdfGestures>[1];

interface PdfPlaneProps extends Tells {
  camera: PdfCamera;
  /** How far down it is laid out, for the title over it: what the camera was told. */
  lead: number;
  source: PdfSource;
  pins: readonly MediaPin[];
  /** The comment being written, on its page. */
  draft: MediaPin | null;
  /** How a screen reader finds it. */
  told: ComponentProps<typeof View> | null;
}

/**
 * The pages of a PDF (ADR 0208, ADR 0339) on the plane their camera moves: each a sheet of paper, white whatever the
 * theme, drawn by the system's own renderer, with its comments pinned on it. Fingers move them and come closer, and
 * once they leave, what is in sight is drawn again as large as it is looked at.
 */
export const PdfPlane = memo(function PdfPlane({
  camera,
  lead,
  source,
  pins,
  draft,
  told,
  tapped,
  held,
  moved,
}: PdfPlaneProps) {
  const { sheets, zoom } = camera;
  const plane = usePlane(camera);
  const laid = useLaid(camera);
  const [first] = useState(laid);
  const pages = useMemo(() => pagesOf(laid, sheets.length), [laid, sheets]);
  const whole = wholePage(useContentWidth());
  const gestures = usePdfGestures(camera, { tapped, held, moved });
  const measured = ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
    scheduleOnUI(resizes, camera, { width: layout.width, height: layout.height });
  return (
    <View {...told} style={styles.fill} onLayout={measured} onTouchStart={touchLanded}>
      <GestureDetector gesture={gestures}>
        <View collapsable={false} style={styles.fill}>
          <Animated.View pointerEvents="none" style={[HOLDER, { top: lead }, plane]}>
            {pages.map((i) => (
              <Page
                key={i}
                index={i}
                sheet={sheets[i]}
                whole={whole}
                times={i >= laid.from && i <= laid.to ? laid.times : 1}
                atOnce={i >= first.first && i <= first.last}
                zoom={zoom}
                source={source}
                pins={pins}
                draft={draft?.selection.page === i + 1 ? draft : null}
              />
            ))}
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  );
});

/** Which pages are drawn, and how large: a step behind the finger, which moves what is there already. */
function useLaid(camera: PdfCamera): PdfLaid {
  const { sheets, cam, rest } = camera;
  const [laid, setLaid] = useState(() => laidFor(null, sheets, cam.get(), rest.get(), frameOf(camera)));
  const now = useSharedValue(laid);
  const lays = useLatest((next: PdfLaid) => startTransition(() => setLaid(next)));
  useAnimatedReaction(
    () => laidFor(now.get(), sheets, cam.get(), rest.get(), frameOf(camera)),
    (next) => {
      if (next === now.get()) return;
      now.set(next);
      scheduleOnRN(lays, next);
    },
    [now, sheets, cam, rest, camera, lays],
  );
  return laid;
}

/** One page: the paper it is drawn on, at its place on the plane, and what was said about it. */
const Page = memo(function Page({
  index,
  sheet: { y, h },
  whole,
  times,
  atOnce,
  zoom,
  source: { path, failed, onFailed, busy },
  pins,
  draft,
}: {
  index: number;
  sheet: PdfSheet;
  whole: number;
  times: number;
  atOnce: boolean;
  zoom: Readonly<SharedValue<number>>;
  source: PdfSource;
  pins: readonly MediaPin[];
  draft: MediaPin | null;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const frame = useSlideFrame(PAGE_W);
  const here = useMemo(() => pagePins(pins, index + 1), [pins, index]);
  const broken = failed.has(index);
  const stays = useStays(atOnce);
  const px = PixelRatio.get();
  const k = drawnAt(h, whole, times, px, MOST_DOTS);
  // Asked for larger than the phone has memory for, it keeps the picture it has.
  const drawn = useRef(false);
  return (
    // On a whole dot of the screen while a page is as wide as it: its letters are as sharp as they were drawn. It is
    // moved there, since a place in a layout is rounded to the dots of a plane that isn't scaled.
    <View
      collapsable={false}
      style={[styles.page, { height: h, transform: [{ translateY: crisp(y * whole) / whole }] }]}
    >
      {/* Cut on the last whole dot of the page: past its foot a dark one would have a line of white paper. */}
      <View style={[frame, PAPER, { height: Math.floor(h * px) / px, backgroundColor: broken ? c.plate : "#fff" }]}>
        {broken ? (
          <LaidOut w={PAGE_W} h={h} k={whole} style={styles.broken}>
            {/* It hears no finger itself: a tap anywhere on the page draws it again. */}
            <LoadFailed size="panel" title={t("mobile.files.talk.pdfFailed")} busy={busy} onRetry={nothing} />
          </LaidOut>
        ) : stays ? (
          <LaidOut w={PAGE_W} h={h + PAST / k} k={k}>
            <PdfView
              source={path}
              page={index}
              resizeMode="fitWidth"
              style={StyleSheet.absoluteFill}
              onLoadComplete={() => {
                drawn.current = true;
              }}
              onError={() => {
                if (!drawn.current) onFailed(index);
              }}
            />
          </LaidOut>
        ) : null}
      </View>
      {here.length > 0 || draft ? <PicturePins pins={here} zoom={zoom} draft={draft} /> : null}
    </View>
  );
});

/** How long a page that came into sight is there before it is drawn (ms). */
const GOES_BY = 80;

/** Whether a page stays: the phone draws one at a time, and those a finger only runs by would keep the last waiting. */
function useStays(atOnce: boolean): boolean {
  const [stays, setStays] = useState(atOnce);
  useEffect(() => {
    if (stays) return;
    const id = setTimeout(() => setStays(true), GOES_BY);
    return () => clearTimeout(id);
  }, [stays]);
  return stays;
}

/** The first pages' places, while the file is on its way. */
export function PdfBones() {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const pulse = usePulse();
  const width = useContentWidth();
  const whole = wholePage(width);
  const frame = useSlideFrame(PAGE_W * whole);
  return (
    <Animated.View
      accessible
      accessibilityLabel={t("mobile.common.loading")}
      accessibilityState={{ busy: true }}
      style={[{ paddingHorizontal: (width - PAGE_W * whole) / 2 }, pulse]}
    >
      {FIRST_SHEETS.map(({ y, h }) => (
        <View
          key={y}
          style={[frame, PAPER, { marginTop: PAGE_GAP * whole, height: h * whole }, { backgroundColor: c.plate }]}
        />
      ))}
    </Animated.View>
  );
}

/** What stands over the pages and goes up with them: the title, what one must know of the file. */
export function GoesWithPages({
  camera,
  onMoved,
  children,
}: {
  camera: PdfCamera;
  /** The person moved the view themselves. */
  onMoved: () => void;
  children: ReactNode;
}) {
  const rides = useRides(camera);
  const drag = useGoesWithPages(camera, onMoved);
  return (
    // The view that hears the finger goes up as well: on Android nothing answers a press past its parent's own box.
    <Animated.View style={[styles.head, rides]}>
      <GestureDetector gesture={drag}>
        <View collapsable={false}>{children}</View>
      </GestureDetector>
    </Animated.View>
  );
}

const nothing = () => {};

const styles = StyleSheet.create({
  fill: { flex: 1, overflow: "hidden" },
  page: { position: "absolute", left: 0, top: 0, width: PAGE_W },
  broken: { alignItems: "center", justifyContent: "center" },
  head: { position: "absolute", left: 0, right: 0, top: 0 },
});
