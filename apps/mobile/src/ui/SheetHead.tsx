import { LinearGradient } from "expo-linear-gradient";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { barFadeStops } from "./bar-fade";
import { DecisionRow } from "./Decision";
import { IconButton, SOFT_BUTTON } from "./IconButton";
import { InfoHint } from "./InfoHint";
import { withAlpha } from "./palette";
import { SHEET_GAP, SHEET_PICTURE, SHEET_TOP, SHEET_X } from "./rhythm";
import { OnSheet, useSheetBody, useSheetSide } from "./SheetContent";
import { TakesOver } from "./TakesOver";
import { Text } from "./Text";
import { useTheme } from "./theme";
import {
  FIRST_PAGE,
  SheetWayContext,
  type Slot,
  type Tray,
  type TrayHead,
  type TraySlots,
  TraySlotsContext,
} from "./tray";
import { typeScale } from "./type-scale";

/** The title's line, for its middle to sit on the buttons'. */
const LINE = typeScale("ios").title2.lineHeight;

/**
 * The head of every sheet (ADR 0339): what it is about at the start, large and whole, with a quieter line under it and
 * a face or a logo before it when it is someone's; the × at the end, and the ‹ before the title on a page that opened
 * from another in the same sheet. One height, one size and one place for the ×, whatever the sheet.
 *
 * `page`: what it is the head of now, where it stays as the sheet's page changes. The words of the next one take the
 * place of the last one's, and the × doesn't move.
 */
export function SheetHead({
  title,
  subtitle,
  leading,
  from = false,
  hint,
  trailing,
  under,
  label,
  onClose,
  onBack,
  page,
}: TrayHead & { page?: string | undefined }) {
  const { t } = useTranslation();
  const fresh = (part: ReactNode) => (page ? <TakesOver key={page}>{part}</TakesOver> : part);
  const variant = from ? "title" : "sheetTitle";
  const words = title ? (
    <Text variant={variant} {...(label ? {} : { accessibilityRole: "header" })}>
      {title}
    </Text>
  ) : null;
  const beside = leading ? styles.beside : null;
  const back = onBack ? (
    <View style={beside}>
      <IconButton soft icon="back" label={t("mobile.common.back")} onPress={onBack} />
    </View>
  ) : null;
  return (
    <View style={styles.head}>
      <View style={styles.row}>
        {back && page ? <TakesOver>{back}</TakesOver> : back}
        {leading ? <View style={styles.picture}>{fresh(leading)}</View> : null}
        <View
          style={[styles.words, leading ? styles.byPicture : styles.alone]}
          {...(label ? { accessible: true, accessibilityRole: "header", accessibilityLabel: label } : {})}
        >
          {fresh(
            <>
              {hint && title ? (
                <InfoHint name={t("common.about", { label: title })} text={hint} variant={variant}>
                  {words}
                </InfoHint>
              ) : (
                words
              )}
              {subtitle ? (
                <Text variant={from ? "footnote" : "small"} tone="muted">
                  {subtitle}
                </Text>
              ) : null}
            </>,
          )}
        </View>
        {trailing || onClose ? (
          <View style={[styles.acts, beside]}>
            {trailing}
            {onClose ? <IconButton soft icon="x" label={t("mobile.common.close")} onPress={onClose} /> : null}
          </View>
        ) : null}
      </View>
      {under ? fresh(under) : null}
    </View>
  );
}

/**
 * What a page of a sheet is about, said from inside it: drawn by the sheet's head, which stands still over what
 * scrolls, with the sheet's own × and ‹. With no title, the head holds only its buttons (the content leads with one of
 * its own). Outside a sheet that pins it (what lies over a sky) it is drawn where it is written, with the ways out it
 * is given.
 */
export function SheetTitle(head: TrayHead) {
  const way = useContext(SheetWayContext);
  const pinned = useSaid("head", head);
  return pinned ? null : <SheetHead onClose={way.close} onBack={way.back} {...head} />;
}

/** Says a part of the page for its sheet to draw, as it is at each render. False where there is no sheet to hear it. */
function useSaid<K extends keyof TraySlots>(part: K, value: TraySlots[K] extends Slot<infer T> ? T : never): boolean {
  const slots = useContext(TraySlotsContext);
  const slot = slots?.[part] as Slot<unknown> | undefined;
  const owner = useId();
  useLayoutEffect(() => {
    slot?.set(owner, value);
  });
  useLayoutEffect(() => () => slot?.set(owner, null), [slot, owner]);
  return slot !== undefined;
}

/**
 * The last word of a page of a sheet: its one or two buttons, which stay at the sheet's foot while what is over them
 * scrolls, and over the keyboard while something is typed. Of two, the main one first in the code: it stands at the
 * end of their row, and on top where their words don't fit one (`DecisionRow`).
 */
export function SheetFoot({ children }: { children: ReactNode }) {
  const [main, ...other] = Children.toArray(children).filter(isValidElement);
  const foot = other.length > 0 ? <DecisionRow main={main} other={other} /> : (main ?? null);
  const pinned = useSaid("foot", foot);
  return pinned ? null : foot;
}

/** The sheet's own edges round its foot, out of what scrolls (`useSheetBody`, for the content). */
const useFootRoom = () => {
  const body = useSheetBody();
  return { paddingHorizontal: SHEET_X, paddingTop: SHEET_GAP, paddingBottom: body.paddingBottom, gap: SHEET_GAP };
};

const useSlot = <T,>(slot: Slot<T>) => useSyncExternalStore(slot.subscribe, slot.get, slot.get);
/** Only whether it says anything, so what asks is drawn again when a part comes or goes and not at each of its words. */
export const useSays = (slot: Pick<Slot<unknown>, "get" | "subscribe">): boolean => {
  const has = () => slot.get() !== null;
  return useSyncExternalStore(slot.subscribe, has, has);
};

/** The page in view: what it says, and its key when it isn't the first. */
function useTrayTop(tray: Tray): { slots: TraySlots; key: string; deep: boolean } {
  const pages = useSyncExternalStore(tray.subscribe, tray.pages, tray.pages);
  const top = pages.at(-1);
  return { slots: top?.slots ?? tray.slots, key: top?.key ?? FIRST_PAGE, deep: top !== undefined };
}

/**
 * What a sheet pins of the page in view, for TrueSheet: its head over what scrolls (`header`), so the × is always there
 * and a drag on it always moves the sheet, and its foot under it (`footer`). No head on a first page that says none (a
 * short menu); a page that opened from another always has one, for its ‹.
 */
export function useTrayEdges(tray: Tray, onClose: () => void): TrayEdges {
  const { slots, deep } = useTrayTop(tray);
  const headed = useSays(slots.head) || deep;
  const footed = useSays(slots.foot);
  const latest = useRef(onClose);
  latest.current = onClose;
  const header = useMemo(() => {
    if (!headed) return undefined;
    return (
      <TrayEdge tray={tray}>
        <PinnedHead tray={tray} onClose={() => latest.current()} />
      </TrayEdge>
    );
  }, [headed, tray]);
  const footer = useMemo(() => {
    if (!footed) return undefined;
    return (
      <TrayEdge tray={tray}>
        <PinnedFoot tray={tray} />
      </TrayEdge>
    );
  }, [footed, tray]);
  return useMemo(() => ({ ...(header ? { header } : {}), ...(footer ? { footer } : {}) }), [header, footer]);
}

export interface TrayEdges {
  header?: ReactElement;
  footer?: ReactElement;
}

/** Outside the sheet's content, so with a gesture root of its own (a button held to approve stands in a foot). */
const TrayEdge = ({ tray, children }: { tray: Tray; children: ReactNode }) => (
  <GestureHandlerRootView style={[styles.edge, { paddingRight: useSheetSide(tray) }]}>
    <OnSheet>{children}</OnSheet>
  </GestureHandlerRootView>
);

function PinnedHead({ tray, onClose }: { tray: Tray; onClose: () => void }) {
  const { slots, key, deep } = useTrayTop(tray);
  const head = useSlot(slots.head);
  // The page the sheet opens on has its words there as it comes up; the next ones' take their place.
  const [moved, setMoved] = useState(false);
  if (deep && !moved) setMoved(true);
  if (!head && !deep) return null;
  const { onClose: close = onClose, onBack = deep ? tray.back : undefined, ...rest } = head ?? {};
  return (
    <View style={styles.pinned}>
      <SheetHead {...rest} onClose={close} onBack={onBack} page={moved ? key : undefined} />
    </View>
  );
}

function PinnedFoot({ tray }: { tray: Tray }) {
  const { slots } = useTrayTop(tray);
  const foot = useSlot(slots.foot);
  const room = useFootRoom();
  return foot ? (
    <View style={room}>
      <FootPaper />
      {foot}
    </View>
  ) : null;
}

/** The way in of a foot's paper, over the gap above its buttons: from its foot up, whole to nothing. */
const COMES_IN = barFadeStops(0);
const FROM = { x: 0, y: 1 };
const TO = { x: 0, y: 0 };

/**
 * What a foot stands on: the sheet's own paper, so what scrolls under it dissolves in the gap above its buttons instead
 * of passing behind them. The iPhone's blur alone let the words be read through a soft button, and through one that is
 * off. It goes on under the foot, for when it rides up over the keyboard.
 */
function FootPaper() {
  const { grouped } = useTheme().colors;
  const comesIn = useMemo(() => COMES_IN.alphas.map((alpha) => withAlpha(grouped, alpha)), [grouped]);
  return (
    <View pointerEvents="none" style={styles.paper}>
      <LinearGradient
        colors={comesIn as [string, string, ...string[]]}
        locations={COMES_IN.locations as [number, number, ...number[]]}
        start={FROM}
        end={TO}
        style={styles.comesIn}
      />
      <View style={[styles.under, { backgroundColor: grouped }]} />
    </View>
  );
}

/** How far a foot's paper goes on under it: past the home indicator's room, and a keyboard's. */
const DEEP = 600;

const styles = StyleSheet.create({
  edge: { alignSelf: "stretch" },
  paper: { position: "absolute", top: 0, left: 0, right: 0, bottom: -DEEP },
  comesIn: { height: SHEET_GAP },
  under: { flex: 1 },
  pinned: { paddingTop: SHEET_TOP, paddingHorizontal: SHEET_X, paddingBottom: SHEET_GAP },
  head: { gap: SHEET_GAP },
  row: { flexDirection: "row", alignItems: "flex-start", gap: SHEET_GAP, minHeight: SOFT_BUTTON },
  // A file's page stands taller, and the × stays where it is.
  picture: { minHeight: SHEET_PICTURE, justifyContent: "center" },
  words: { flex: 1, minWidth: 0 },
  // The first line's middle on the buttons', however many lines there are.
  alone: { paddingTop: (SOFT_BUTTON - LINE) / 2 },
  // Centred on the picture, or as tall as they are beside it.
  byPicture: { alignSelf: "stretch", justifyContent: "center" },
  beside: { paddingTop: (SHEET_PICTURE - SOFT_BUTTON) / 2 },
  acts: { flexDirection: "row", alignItems: "center", gap: 8 },
});
