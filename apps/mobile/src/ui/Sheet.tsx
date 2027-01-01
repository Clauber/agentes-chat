import { type SheetDetent, TrueSheet, type TrueSheetProps } from "@lodev09/react-native-true-sheet";
import { useNavigation } from "expo-router";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, Platform, type ScrollViewInstance, StyleSheet } from "react-native";
import { liquidHere } from "./Glass";
import { hintBack } from "./hints";
import { SHEET_GLASS, sheetColors } from "./palette";
import { useSheetTop } from "./SheetContent";
import { type TrayEdges, useTrayEdges } from "./SheetHead";
import { closeWaitingRows } from "./swipe-open";
import { TrayAlone, TrayBody } from "./TrayBody";
import { useTheme } from "./theme";
import { createTray, type Tray } from "./tray";

/** A sheet's own height: its content's, up to the screen's. */
const AUTO: SheetDetent[] = ["auto"];

/**
 * The edges of the list a sheet scrolls (TrueSheet's scrollable, iOS 26 on) left as UIKit has them, the system's
 * scroll edge effect: TrueSheet hides both on the list it is handed and never gives them back. React Native keeps a
 * list that leaves the screen to mount it again elsewhere, so after a sheet was closed the next screen to mount a list
 * could take the sheet's, its top edge still hidden: iOS then drew nothing under that screen's bar (You, an agent's
 * page), and the page passed sharp under the clear bar and the status bar.
 */
export const SHEET_LIST_EDGES = { topScrollEdgeEffect: "automatic", bottomScrollEdgeEffect: "automatic" } as const;

/**
 * Android's sheet is Material 3's modal bottom sheet: its top corners 28 (SheetBottomTokens' CornerExtraLargeTop), the
 * screen behind it dimmed to black at 32% (ScrimTokens), raised 1 (Level1), and its drag handle 32 × 4. The handle
 * stands in the room every sheet leaves at its top (`SHEET_TOP`), not in a band of its own over it. iOS keeps the
 * system's own sheet and grabber.
 */
export const ANDROID_SHEET = {
  corner: 28,
  scrim: 0.32,
  elevation: 1,
  handle: { width: 32, height: 4, space: 10 },
} as const;

export interface SheetProps {
  open: boolean;
  /** The person closed it (its ×, a flick down, the scrim, Android's back): the owner sets `open` to false. */
  onClose: () => void;
  children?: ReactNode;
  /**
   * Once the sheet is gone from the screen. Something the system presents (the photo library, the camera) must wait
   * for it: presented over a sheet still leaving, iOS dismisses it with the sheet, and its answer never comes.
   */
  onGone?: () => void;
  /**
   * The heights it may rest at: fractions of the screen, or `"auto"` (the default) for its content's height. A sheet
   * whose content changes as the person works in it (a list filtered by what they type) takes fixed ones, so it
   * doesn't jump at every keystroke or collapse when nothing matches; its content then fills them.
   */
  detents?: SheetDetent[];
  /** Its pages, when its owner has to know them; otherwise its own. */
  tray?: Tray;
  /**
   * The content's own list, one too long for the sheet to hold every row of (every time zone): the content lays
   * itself out, filling the sheet, and the sheet drags by this list. It turns no pages.
   */
  list?: NonNullable<TrueSheetProps["scrollableRef"]>;
}

/**
 * The bottom sheet (no dialogs on the phone), a tray (ADR 0339): the system's own, through TrueSheet (iOS's sheet
 * presentation, Android's Material bottom sheet). The system draws it, its grabber and corners, dims the screen, drags
 * it, and lifts it over the keyboard; by default it takes its content's height, up to the screen's. Its content is on
 * the sheet's paper (`sheetColors`) and scrolls, and the lists in it lie straight on it from edge to edge
 * (`SheetLists`). The head the content says (`SheetTitle`) is pinned over what scrolls, with the sheet's ×, and its foot
 * (`SheetFoot`) under it. What opens from inside it is its next page (`TrayBody`), never a second sheet over it.
 */
export function Sheet({ open, onClose, children, onGone, detents, tray: given, list }: SheetProps) {
  const ref = useRef<TrueSheet>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const [tray] = useState(() => given ?? createTray());
  const close = () => tray.leave(onClose);
  const edges = useTrayEdges(tray, close);
  const held = useSyncExternalStore(tray.subscribe, tray.held, tray.held);
  const gone = () => {
    tray.clear();
    onGone?.();
  };
  const props = useSheetProps({ open, onClose, onGone: gone, ref, ...(detents ? { detents } : {}) });
  const fill = !props.detents.includes("auto");
  const isOpen = useRef(open);
  isOpen.current = open;
  return (
    <TrueSheet
      ref={ref}
      {...props}
      {...edges}
      {...useSheetTop(tray)}
      scrollableRef={list ?? scroll}
      dismissible={!held}
      onDismissAttempt={close}
      {...(fill ? { style: styles.fill } : {})}
    >
      {list ? (
        <TrayAlone tray={tray} onClose={close} fill={fill}>
          {children}
        </TrayAlone>
      ) : (
        <TrayBody tray={tray} onClose={close} leaving={() => !isOpen.current} scroll={scroll} fill={fill}>
          {children}
        </TrayBody>
      )}
    </TrueSheet>
  );
}

/**
 * The look every sheet of the app shares, the ones a screen opens and the ones that are routes: the system's grabber
 * (named for screen readers) and corners, on the sheet's own paper: over the system's Liquid Glass where there is any
 * (`SHEET_GLASS`), solid elsewhere (`sheetColors`). Nothing inside paints its ground. The list it scrolls keeps
 * UIKit's own edges (`SHEET_LIST_EDGES`). On Android, Material 3's (`ANDROID_SHEET`): the handle in the muted ink,
 * exactly that color rather than the library's black or white at 40%.
 *
 * Its foot (`SheetFoot`) stands over the end of what scrolls, which the sheet keeps clear of it, on paper of its own
 * (`FootPaper`), and rises with the keyboard, `OVER_KEYS` over it: what ends a form is in reach while it is typed.
 */
function useSheetLook() {
  const { colors, scheme } = useTheme();
  const { t } = useTranslation();
  const inside = useMemo(() => sheetColors(colors, scheme), [colors, scheme]);
  return useMemo(
    () => ({
      grabber: true,
      // With a color of the sheet's own iOS draws no glass: the paper is laid inside it instead.
      ...(liquidHere
        ? { backgroundStyle: { backgroundColor: SHEET_GLASS[scheme] } }
        : { backgroundColor: inside.grouped }),
      footerOptions: { position: "absolute", keyboardOffset: OVER_KEYS } as const,
      accessibilityOptions: { grabberLabel: t("mobile.a11y.grabber") },
      ...(Platform.OS === "android"
        ? {
            cornerRadius: ANDROID_SHEET.corner,
            dimOpacity: ANDROID_SHEET.scrim,
            elevation: ANDROID_SHEET.elevation,
            grabberOptions: {
              width: ANDROID_SHEET.handle.width,
              height: ANDROID_SHEET.handle.height,
              topMargin: ANDROID_SHEET.handle.space,
              color: inside.muted,
              adaptive: false,
            },
          }
        : { scrollableOptions: SHEET_LIST_EDGES }),
    }),
    [inside, scheme, t],
  );
}

/**
 * What the foot of a sheet keeps from the keyboard besides its own padding, so it is as far from the keys as from what
 * is over it. The room of the home indicator isn't counted: the sheet itself leaves it behind the keyboard, on both
 * systems. Android's own padding is all it needs.
 */
const OVER_KEYS = Platform.OS === "android" ? 0 : 8;

/**
 * The options of a sheet that is a route (`Sheet.Screen` in `app/(app)/_layout.tsx`), on `Sheet`'s look. `detents`:
 * the fractions of the screen it may rest at, or `"auto"` for its content's height; one with fixed heights fills them.
 * Its content tells the sheet which view scrolls (`useRouteSheetScrollable`).
 */
export function useRouteSheetOptions() {
  const look = useSheetLook();
  return useCallback(
    (detents: SheetDetent[]) => ({
      ...look,
      detents,
      ...(detents.includes("auto") ? {} : { style: styles.fill }),
    }),
    [look],
  );
}

/**
 * What every route sheet hears (`screenListeners` in `app/(app)/_layout.tsx`): one put away by hand is closing for the
 * router from that moment, as one the app closes is. TrueSheet tells the router only once the sheet is gone, which then
 * removes what was pushed meanwhile with it: a ring or a call's link that came as a sheet went down never showed.
 */
export const routeSheetListeners = ({ navigation, route }: { navigation: unknown; route: { key: string } }) => ({
  sheetWillDismiss: () => {
    const sheets = navigation as Sheets;
    const top = sheets.getState().routes.at(-1);
    if (top?.key === route.key && !top.closing) sheets.goBack();
  },
});
interface Sheets {
  getState: () => { routes: readonly { key: string; closing?: boolean }[] };
  goBack: () => void;
}

/**
 * A route sheet's content: its scroll view is the sheet's own (dragging at its top moves the sheet, the keyboard
 * insets it).
 */
export function useRouteSheetScrollable(ref: RefObject<ScrollViewInstance | null>) {
  const navigation = useNavigation();
  useLayoutEffect(() => {
    navigation.setOptions({ scrollableRef: ref } as never);
  }, [navigation, ref]);
}

/**
 * A route sheet's head and foot, outside its scroll view (TrueSheet's `header` and `footer`, as `Sheet`'s own): a drag
 * on the head always moves the sheet. Pinned inside the list, a drag there scrolled the list unless it was at its very
 * top, and a tall sheet was hard to flick away.
 */
export function useRouteSheetEdges({ header, footer }: TrayEdges) {
  const navigation = useNavigation();
  useLayoutEffect(() => {
    navigation.setOptions({ header, footer } as never);
  }, [navigation, header, footer]);
}

/** A route sheet's tray told where the sheet stands (`useSheetTop`), by what its navigator says of it. */
export function useRouteSheetTop(tray: Tray) {
  const navigation = useNavigation();
  const heard = useSheetTop(tray);
  useEffect(() => {
    if (!heard) return;
    const stands = (e: { data?: { position?: number } }) => tray.stands(e.data?.position ?? Number.POSITIVE_INFINITY);
    const on = (event: string) => navigation.addListener(event as never, stands as never);
    const offs = [on("sheetWillPresent"), on("sheetPositionChange")];
    return () => {
      for (const off of offs) off();
    };
  }, [navigation, heard, tray]);
}

/**
 * What every sheet a screen opens shares, for `<TrueSheet>`: content-sized unless `detents` says otherwise, `Sheet`'s
 * look, Android's back (an open ⓘ goes with the sheet), and `open` driving present and dismiss with `onClose` when the
 * person closes it and `onGone` once it is off the screen.
 */
export function useSheetProps({
  open,
  onClose,
  onGone,
  ref,
  presentOnMount = false,
  detents = AUTO,
}: {
  open: boolean;
  onClose: () => void;
  onGone?: (() => void) | undefined;
  ref: RefObject<TrueSheet | null>;
  /**
   * Present as it mounts, rather than when `open` turns true: the system then waits out a sheet still leaving (or its
   * recycled view) before presenting, where a `present()` call made meanwhile does nothing.
   */
  presentOnMount?: boolean;
  /** The heights it may rest at (`Sheet`'s `detents`); its content's height by default. */
  detents?: SheetDetent[];
}) {
  const look = useSheetLook();
  const shown = useRef(presentOnMount);
  /** Its owner closed it, and it is on its way out. */
  const leaves = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const goneRef = useRef(onGone);
  goneRef.current = onGone;

  const present = useCallback(() => {
    shown.current = true;
    leaves.current = false;
    // The screen's own field (the composer) lets go of the keyboard first. Kept, iOS gave the keyboard back when
    // the sheet closed and the composer stayed under it.
    Keyboard.dismiss();
    // A present that fails (no window to present from) ends as a dismissal would: left "shown", the owner would
    // keep a sheet open that nobody sees.
    void ref.current?.present().catch(() => {
      shown.current = false;
      if (openRef.current) closeRef.current();
      goneRef.current?.();
    });
  }, [ref]);
  useEffect(() => {
    // A sheet that presents as it mounts starts shown: `open` turning false still takes it away.
    if (open) {
      // A row waiting open on its swipe under the sheet closes, or the first tap in here would be taken for it.
      closeWaitingRows();
      if (!shown.current) present();
    } else if (shown.current) {
      leaves.current = true;
      void ref.current?.dismiss();
    }
  }, [open, ref, present]);

  return {
    ...look,
    detents,
    ...(presentOnMount ? { initialDetentIndex: 0 } : {}),
    // A present on mount can't be called off before it lands (the system answers "already dismissed" and presents
    // anyway): one that lands after the owner closed it goes away again.
    onDidPresent: () => {
      if (openRef.current) leaves.current = false;
      else void ref.current?.dismiss();
    },
    onDidDismiss: () => {
      shown.current = false;
      // Opened again on its way out (what a choice asks next, a second row tapped): the system presents nothing until
      // it is gone.
      const again = leaves.current && openRef.current;
      // Closed by the person: its owner hears it. Closed by its owner: nothing to tell.
      if (openRef.current && !again) closeRef.current();
      goneRef.current?.();
      if (again && openRef.current) present();
    },
    // Android's back takes the sheet away, and an ⓘ open in it with it.
    onBackPress: () => {
      hintBack();
    },
  };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
