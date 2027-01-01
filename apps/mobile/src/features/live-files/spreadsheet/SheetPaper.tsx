import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { type HostInstance, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { useDerivedValue } from "react-native-reanimated";
import {
  type HeaderAction,
  Pressable,
  SkeletonOver,
  useDockRoom,
  useFirstLoad,
  useReducedMotion,
  useTheme,
} from "@/ui";
import { FADE_IN } from "@/ui/entrances";
import { FLOAT, SPACE } from "@/ui/rhythm";
import { PaperBar, PaperHead, usePaper } from "../../shared/PaperPage";
import { usePageBar } from "../../shared/usePageBar";
import { GoesWithSheet } from "./GoesWithSheet";
import type { GridLayout } from "./model";
import { EMPTY, GridBones } from "./SheetGrid";
import { type SheetCamera, useRides, useSheetCamera } from "./sheet-camera";

/** From the title and its facts to the sheets' names, or to the letters where there is one sheet alone. */
const UNDER_HEAD = SPACE[4];
const TO_LETTERS = SPACE[2];
/** The names of the sheets, which stay under the bar over the letters. */
const NAMES_H = FLOAT + TO_LETTERS;

/**
 * The page a sheet stands on (ADR 0339), a spreadsheet of the workspace or a workbook that is only read: its title and
 * what one must know of it go up with the rows and leave the screen to them, the sheets by name staying in reach over
 * the letters. The cells are the page's own (`grid`), over the camera it hands them, and so is what floats over them
 * (`children`).
 */
export function SheetPaper({
  title,
  chips,
  actions,
  layout,
  named,
  names,
  coming,
  foot,
  onAside,
  onMoved = nothing,
  grid,
  children,
}: {
  title: string;
  chips: ReactNode;
  actions: HeaderAction[];
  /** The sheet in sight as it is laid out, once it is here. */
  layout: GridLayout | undefined;
  /** It has several: their names have their room from the start. */
  named: boolean;
  /** Those names (`GlassTabs`), once they are here. */
  names: ReactNode;
  /** The file is on its way: the shape of a sheet stands there. */
  coming: boolean;
  /** How tall what floats at the page's foot is, 0 with nothing there. */
  foot: number;
  /** A press on the title or beside it, away from the cells. */
  onAside: () => void;
  /** The person moved the view themselves. */
  onMoved?: () => void;
  /** Its cells (`Grid`), once they are here. `lead`: how far down they are laid out. */
  grid: (camera: SheetCamera, lead: number) => ReactNode;
  children: ReactNode;
}) {
  const { colors: c } = useTheme();
  const reduced = useReducedMotion();
  const window = useWindowDimensions();
  const { covers } = usePageBar();
  const head = useRef<HostInstance>(null);
  const [headTall, setHeadTall] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured as it is drawn, and again under another title.
  useLayoutEffect(() => {
    head.current?.measure((_x, _y, _width, height) => setHeadTall(Math.round(height)));
  }, [title]);
  const lead = Math.max(0, headTall + (named ? UNDER_HEAD : TO_LETTERS) - covers);
  const stays = covers + (named ? NAMES_H : 0);
  const camera = useSheetCamera(layout ?? EMPTY.layout, { lead, foot: useDockRoom(foot) });
  const { lead: from, drop } = camera;
  const { paper } = usePaper(useDerivedValue(() => from.get() - drop.get(), [from, drop]));
  const rides = useRides(camera);
  const { skeleton, landing } = useFirstLoad(coming);
  return (
    <View style={[styles.page, { backgroundColor: c.bg }]}>
      <GoesWithSheet camera={camera} onMoved={onMoved} style={styles.head}>
        <View ref={head} collapsable={false} onLayout={(e) => setHeadTall(Math.round(e.nativeEvent.layout.height))}>
          <Pressable accessible={false} focusable={false} onPress={onAside}>
            <PaperHead wide paper={paper} title={title || " "} chips={chips} />
          </Pressable>
        </View>
      </GoesWithSheet>
      <PaperBar paper={paper} title={title} actions={actions} joined />
      <View pointerEvents="box-none" style={[styles.sheet, { top: stays }]}>
        {grid(camera, lead)}
        {skeleton ? (
          <Animated.View pointerEvents="none" style={[styles.bones, { top: lead, bottom: -lead }, rides]}>
            <SkeletonOver leaving={landing}>
              <View style={{ height: window.height - stays }}>
                <GridBones />
              </View>
            </SkeletonOver>
          </Animated.View>
        ) : null}
      </View>
      {names ? (
        <GoesWithSheet camera={camera} onMoved={onMoved} style={{ ...styles.names, top: covers + lead }}>
          <Animated.View entering={landing && !reduced ? FADE_IN : undefined}>{names}</Animated.View>
        </GoesWithSheet>
      ) : null}
      {children}
    </View>
  );
}

const nothing = () => {};

const styles = StyleSheet.create({
  page: { flex: 1 },
  head: { position: "absolute", left: 0, right: 0, top: 0 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0 },
  bones: { position: "absolute", left: 0, right: 0 },
  names: { position: "absolute", left: 0, right: 0 },
});
