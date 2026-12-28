import { type ErrorBoundaryProps, type NativeStackNavigationOptions, Stack } from "expo-router";
import { type ReactElement, useMemo, useRef } from "react";
import { Platform } from "react-native";
import { slideListeners } from "@/agent/live";
import { CallTop } from "@/features/calls/CallBar";
import { CONVERSATION, conversationSlide } from "@/features/chats/home-push";
import { noteScreenMove } from "@/features/lightbox/screen";
import { isStill, STILL_PARAM } from "@/features/links/landing";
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
 * starts to come or go (`noteScreenMove`: it comes back as the screen it opened over slides back in), and a screen
 * opened in place (`stillHref`) dropping that mark once it is up, so going back slides as from any pushed screen. A
 * conversation drops it itself too (`useSettleStill`); the pages a split pushes in place when an iPhone Duo closes
 * (ADR 0212: You's, the settings' sections, an agent's) and a start screen that isn't a conversation have only this.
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
  },
  gestureCancel: () => noteScreenMove(route.key, "cancel"),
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
 * what reads like one, a picture, a file shown as it is, an agent's screen and the camera. Every other screen is drawn
 * on paper, a new one too.
 */
const OWN_GROUND: ReadonlySet<string> = new Set([
  "(tabs)",
  "chat/[channelId]",
  "session/[id]/index",
  "images",
  "table",
  "block/[id]",
  "file/[id]",
  "slides-show/[id]",
  "computer/[agentId]",
  "browser-profile/[profileId]",
  "usage-recap",
  "me/scan",
]);

/** Around each screen as the stack draws it (its bar, the system's own, is outside). */
const screenLayout = ({ route, children }: { route: { name: string }; children: ReactElement }) =>
  OWN_GROUND.has(route.name) ? children : <Paper>{children}</Paper>;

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
  const tabsShown = useRef(false);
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
      if (route.name === "(tabs)" || options.animation === "none") return options;
      return {
        ...options,
        unstable_nativeProps: androidStackProps(tabsShown.current, navigation.getState()?.routes, route),
      };
    };
  }, [defaults]);
  return (
    <AndroidTabsShown.Provider value={tabsShown}>
      <CallTop inside>
        <Stack screenOptions={screenOptions} screenListeners={stackListeners} screenLayout={screenLayout}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </CallTop>
    </AndroidTabsShown.Provider>
  );
}

const iosVersion = Platform.OS === "ios" ? Number.parseInt(Platform.Version, 10) : 0;

function useScreenOptions() {
  const { colors, reducedMotion } = useTheme();
  const pushed = usePushedOptions();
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
    // A transparent header can end up behind the list when Android reattaches a DM after a pop: there the native stack
    // reserves its space, in the page's own color, so the bar and the conversation are one ground.
    const chat = { ...solid, ...chatBarOptions };
    // Screens that only find where to go and replace themselves: no bar, no slide.
    const bare = { ...base, animation: "none" as const };
    const own: Record<string, NativeStackNavigationOptions> = {
      "(tabs)": base,
      "chat/[channelId]": chat,
      // Writing a wiki page: its text and the tools over the keys lay out below an opaque bar (nothing under it).
      "wiki-write": solid,
      // A task's description: its text and the tools over the keys, as a wiki page's.
      "issue-description": solid,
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
      // A file: pushed with its bar opaque over the file itself (a web view lays out below it, as a block does).
      "file/[id]": solid,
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
    return ({ route }: { route: { name: string; params?: object } }): NativeStackNavigationOptions => {
      const options = own[route.name] ?? page;
      if (isStill(route.params)) return { ...options, animation: "none" };
      if (route.name === CONVERSATION) {
        const slide = conversationSlide(iosVersion, reducedMotion, route.params);
        if (slide) return { ...options, ...slide };
      }
      return options;
    };
  }, [colors, pushed, reducedMotion]);
}
