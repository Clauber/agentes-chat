import { type ErrorBoundaryProps, type NativeStackNavigationOptions, Stack } from "expo-router";
import { type ComponentProps, type ReactElement, useMemo, useRef } from "react";
import { Platform } from "react-native";
import { slideListeners } from "@/agent/live";
import { CallTop } from "@/features/calls/CallBar";
import { CONVERSATION, conversationSlide } from "@/features/chats/home-push";
import { Columns } from "@/features/columns/Columns";
import { PlacesSeat } from "@/features/columns/Ground";
import { takesWindow } from "@/features/columns/logic";
import { columns, useColumns } from "@/features/columns/store";
import { noteScreenMove } from "@/features/lightbox/screen";
import { isStill, STILL_PARAM } from "@/features/links/landing";
import { ReconnectTop } from "@/features/shared/ReconnectBand";
import { ScreenError } from "@/features/shared/ScreenError";
import { androidStackProps, type NativeStackRoute } from "@/lib/nav";
import { markChatOpening, PERF_BENCH } from "@/lib/perf-bench";
import { coverBarOptions, usePushedOptions, useTheme } from "@/ui";
import { AndroidTabsShown, chatBarOptions } from "@/ui/navigation";
import { Paper } from "@/ui/theme";
import { noteTransitionEnd } from "@/ui/transition";

/** A link straight to a pushed screen still has the tabs under it, so its back button works. */
export const unstable_settings = { anchor: "(tabs)" };

/** A screen that breaks while drawing shows what happened and a way back, instead of closing the app. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ScreenError {...props} />;
}

/**
 * The stack's listeners: the slide's hold on the shared clock (`slideListeners`), the lightbox told as a screen
 * starts to come or go (`noteScreenMove`: it comes back as the screen it opened over slides back in), a large window's
 * list told as the page beside it goes (`columns.leaves`), and a screen opened in place (`stillHref`) dropping that mark
 * once it is up, so going back slides as from any pushed screen. A conversation drops it itself too (`useSettleStill`);
 * any other page opened beside a large window's list (ADR 0212) and a start screen that isn't a conversation have only
 * this.
 */
const stackListeners = ({
  navigation,
  route,
}: {
  navigation: { setParams: (params: object) => void };
  route: { key: string; name?: string; params?: object | undefined };
}) => ({
  transitionStart: (e: { data?: { closing?: boolean } }) => {
    if (PERF_BENCH && !e.data?.closing && route.name === CONVERSATION) markChatOpening("transitionStart");
    slideListeners.transitionStart();
    noteScreenMove(route.key, e.data?.closing ? "disappear" : "appear");
    columns.leaves(route.key, e.data?.closing === true);
  },
  gestureCancel: () => {
    noteScreenMove(route.key, "cancel");
    columns.leaves(route.key, false);
  },
  transitionEnd: (e: { data?: { closing?: boolean } }) => {
    slideListeners.transitionEnd();
    // What the screen holds back for its slide (`useTransitionDone`) comes at once from now on, even in a part that
    // mounts later.
    if (!e.data?.closing) noteTransitionEnd(route.key);
    if (!e.data?.closing && isStill(route.params)) navigation.setParams({ [STILL_PARAM]: undefined });
  },
});

/**
 * The screens with a ground of their own (ADR 0339): the places, which choose theirs one by one, a conversation and
 * what reads like one, a picture, a part of a message shown whole, an agent's screen and the camera. Every other screen
 * is drawn on paper, a new one too.
 */
const OWN_GROUND: ReadonlySet<string> = new Set([
  "(tabs)",
  "chat/[channelId]",
  "session/[id]/index",
  "images",
  "table",
  "block/[id]",
  "slides-show/[id]",
  "computer/[agentId]",
  "browser-profile/[profileId]",
  "usage-recap",
  "me/scan",
]);

/** Around each screen as the stack draws it (its bar, the system's own, is outside). */
const screenLayout = ({
  route,
  navigation,
  children,
}: {
  route: { name: string };
  navigation: object;
  children: ReactElement;
}) => {
  if (route.name === "(tabs)") return <PlacesSeat navigation={navigation}>{children}</PlacesSeat>;
  return OWN_GROUND.has(route.name) ? children : <Paper>{children}</Paper>;
};

/** The stack in the window's columns (ADR 0212), and there nothing of its own behind its screens: the places are. */
const layout = (stack: ComponentProps<typeof Columns>) => <Columns {...stack} />;
const NOTHING = { backgroundColor: "transparent" } as const;
const SEEN_THROUGH = { nativeContainerStyle: NOTHING } as const;

/**
 * The app's screens: the tabs, and the screens pushed over them and over the bar at their foot with the platform's push
 * (the native back button and the edge swipe go back), Você and its screens among them. The sheets present over all of
 * it (`../_layout.tsx`). Header options are set here so the first frame of a push already has its bar; `PushedHeader`
 * fills in the title and actions.
 *
 * Every screen is pushed as a page (ADR 0339): a clear bar, the system's way back over what the page draws under it
 * (`PaperBar`, a sky), unless it is listed in `own`: a new route never ships without a bar and a way back. A screen
 * opened in place (`stillHref`: the start screen at launch) comes in without its slide.
 */
export default function AppScreens() {
  const defaults = useScreenOptions();
  const inColumns = useColumns((n) => n.kind !== "one");
  const tabsShown = useRef(false);
  const opaque = useRef(new Set<string>());
  const screenOptions = useMemo(() => {
    if (Platform.OS !== "android") return defaults;
    return ({
      route,
      navigation,
    }: {
      route: NativeStackRoute;
      navigation: { getState(): { routes: readonly NativeStackRoute[] } | undefined };
    }): NativeStackNavigationOptions => {
      const options = defaults({ route });
      if (route.name === "(tabs)") return options;
      // A screen that comes in place is opaque, and `androidStackProps` is told of it so it stays so.
      const moves = options.animation !== "none";
      const routes = navigation.getState()?.routes;
      const native = androidStackProps(moves && tabsShown.current, routes, route, opaque.current);
      return moves ? { ...options, unstable_nativeProps: native } : options;
    };
  }, [defaults]);
  return (
    <AndroidTabsShown.Provider value={tabsShown}>
      <CallTop inside>
        <ReconnectTop>
          <Stack
            screenOptions={screenOptions}
            screenListeners={stackListeners}
            screenLayout={screenLayout}
            layout={layout}
            unstable_nativeProps={inColumns ? SEEN_THROUGH : undefined}
          >
            <Stack.Screen name="(tabs)" />
          </Stack>
        </ReconnectTop>
      </CallTop>
    </AndroidTabsShown.Provider>
  );
}

const iosVersion = Platform.OS === "ios" ? Number.parseInt(Platform.Version, 10) : 0;

function useScreenOptions() {
  const { colors, reducedMotion } = useTheme();
  const pushed = usePushedOptions();
  const inColumns = useColumns((n) => n.kind !== "one");
  // The page a large window's divider took out of sight: it closes there.
  const taken = useColumns((n) => (n.taken ? n.leaving : null));
  return useMemo(() => {
    const base: NativeStackNavigationOptions = {
      headerShown: false,
      contentStyle: { backgroundColor: colors.bg },
      gestureEnabled: true,
    };
    // Pushed with the opaque bar: lists and composers lay out below it.
    const solid = { ...base, ...pushed };
    // The default: pushed, a clear bar over the page, which starts at the screen's own top.
    const page = { ...solid, ...coverBarOptions };
    // On Android the native stack reserves the bar's space, in the page's own color: the bar and the conversation are
    // one ground.
    const chat = { ...solid, ...chatBarOptions };
    // Screens that only find where to go and replace themselves: no bar, no slide.
    const bare = { ...base, animation: "none" as const };
    const own: Record<string, NativeStackNavigationOptions> = {
      "(tabs)": base,
      "chat/[channelId]": chat,
      "block/[id]": solid,
      // A message's table in full screen: its header row stands below an opaque bar as the rows scroll under it.
      table: solid,
      "connectors/oauth": bare,
      "connectors/plugin-return": bare,
      // A bare link to a browser request: finds its conversation and replaces itself with it.
      "handoff/[id]": bare,
      // A web link that needs a lookup or another workspace first: the bar's back is the way out of a slow one.
      link: { ...solid, animation: "none" },
      // Pictures and videos opened from the Drive, a link or a notice (a message's open in the lightbox): pushed,
      // faded in as a photo opens, black, the viewer's own bars over the picture. A screen of the stack, so the file's
      // conversation pushes over it and its back comes back to the picture (ADR 0208); as a modal, whatever was pushed
      // from it opened hidden under it.
      images: {
        ...base,
        animation: "fade",
        contentStyle: { backgroundColor: "#000000" },
      },
      // A live spreadsheet and a live canvas: a finger takes the cells and the plane wherever it goes, and only the
      // screen's edge goes back.
      "spreadsheet/[id]": { ...page, fullScreenGestureEnabled: false },
      "canvas/[id]": { ...page, fullScreenGestureEnabled: false },
      // Presenting: no bar, black around the slides, faded in; the edge swipe is the pager's (× leaves). Never a
      // modal, as the computer's screen below (the app's toasts present over it).
      "slides-show/[id]": {
        ...base,
        animation: "fade",
        gestureEnabled: false,
        contentStyle: { backgroundColor: "#000000" },
      },
      // The usage period's story: its pictures over the whole screen, as a presentation's slides. × leaves.
      "usage-recap": {
        ...base,
        animation: "fade",
        gestureEnabled: false,
        contentStyle: { backgroundColor: "#07080f" },
      },
      // An agent's computer and a shared browser profile's live view: pushed with the opaque bar, their picture laid
      // out below it. Never a modal: the app's sheets, pickers and toasts they open present over them, where under a
      // modal they opened hidden and the screen stopped answering.
      // The computer's screen places its own banner and edges by the side insets (`useSideInsets` would add them twice).
      "computer/[agentId]": { ...solid, contentStyle: { backgroundColor: colors.bg } },
      "browser-profile/[profileId]": solid,
      // A session's terminal (ADR 0215): the shell's page and its key row lay out below an opaque bar.
      "coding/[sessionId]/terminal": solid,
      // A coding app's session (ADR 0320): its trace stays under an opaque bar, its field at the bottom.
      "session/[id]/index": solid,
    };
    return ({ route }: { route: NativeStackRoute }): NativeStackNavigationOptions => {
      const options = own[route.name] ?? page;
      if (isStill(route.params)) return { ...options, animation: "none" };
      if (route.key === taken) return { ...options, animation: "none" };
      // In a large window's columns the places stand under the stack, seen through its root.
      if (inColumns && route.name === "(tabs)") return { ...options, contentStyle: NOTHING };
      // A picture opened before the device was: the stack's own, which an iPhone squeezed into the page's part as it
      // faded out. One opened in columns is no screen of the stack there (`Over`).
      if (inColumns && Platform.OS === "ios" && takesWindow(route.name)) return { ...options, animation: "none" };
      if (route.name === CONVERSATION) {
        const slide = conversationSlide(iosVersion, reducedMotion, route.params);
        if (slide) return { ...options, ...slide };
      }
      return options;
    };
  }, [colors, pushed, reducedMotion, inColumns, taken]);
}
