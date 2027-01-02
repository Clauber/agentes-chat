import { afterEach, expect, mock, test } from "bun:test";
import { type ConnectionStatus, RECONNECT_QUIET_MS } from "@agenteschat/client";
import { contrastRatio } from "@agenteschat/tokens/accent";
import { act, useState } from "react";
import { notification } from "../../../web/test/fakes/notifications";
import { given, goTo, styleOf } from "../native";
import { ADA_ID, ENG_ID, on, phone, press, settle, show, tell, words } from "../render";

const TOP = 59;
/** The live connection, and the phone's network. */
let status: ConnectionStatus = "open";
let internet = true;
let draw = () => {};
const checkAlive = mock(() => {});
mock.module("../../src/providers/realtime", () => ({
  useRealtime: () => ({ connection: { checkAlive }, orgId: null, status }),
}));
mock.module("expo-network", () => ({
  useNetworkState: () => ({ isConnected: internet, isInternetReachable: internet }),
  addNetworkStateListener: () => ({ remove: () => undefined }),
}));
/** The call this phone is in. */
let call: object | null = null;
const session = await import("../../src/features/calls/session");
mock.module("../../src/features/calls/session", () => ({
  ...session,
  useCallSession: () => call,
  useInCall: () => call !== null,
}));
const { SafeAreaInsetsContext, useSafeAreaInsets } = await import("react-native-safe-area-context");
const router = await import("expo-router");
const Page = () => <p>page {useSafeAreaInsets().top}</p>;
mock.module("expo-router", () => ({ ...router, Stack: Object.assign(Page, { Screen: () => null }) }));
const { default: Screens } = await import("../../app/(app)/(main)/_layout");
const { NoticeIsland } = await import("../../src/features/island/NoticeIsland");
const { island } = await import("../../src/features/island/island");
const { ThemeSchemeOverride } = await import("../../src/ui/theme");
const { TOUCH } = await import("../../src/ui/rhythm");

/** The two quiet minutes are over at once. */
const wait = globalThis.setTimeout;
globalThis.setTimeout = ((run: () => void, ms = 0, ...args: []) =>
  wait(run, ms === RECONNECT_QUIET_MS ? 0 : ms, ...args)) as typeof setTimeout;
afterEach(() => {
  status = "open";
  internet = true;
  call = null;
  checkAlive.mockClear();
});

function App({ scheme }: { scheme: "light" | "dark" }) {
  const [, set] = useState(0);
  draw = () => set((n) => n + 1);
  return (
    <ThemeSchemeOverride scheme={scheme}>
      <SafeAreaInsetsContext.Provider value={{ top: TOP, bottom: 34, left: 0, right: 0 }}>
        <Screens />
        <NoticeIsland />
      </SafeAreaInsetsContext.Provider>
    </ThemeSchemeOverride>
  );
}
async function drop(scheme: "light" | "dark" = "light") {
  await show(<App scheme={scheme} />);
  status = "reconnecting";
  await tell(() => draw());
  await settle(8);
}
const band = () => on().getByRole("alert");
const inked = (text: string) => styleOf(on().getByText(text)).color;

test.each(["light", "dark"] as const)(
  "the color runs from the screen's top to both edges, the page under it (%s)",
  async (scheme) => {
    await show(<App scheme={scheme} />);
    expect(words()).toBe(`page ${TOP}`);
    await drop(scheme);
    const style = styleOf(band());
    // In the column over the page, which stretches it: no place, width or side room of its own, nothing of a card.
    for (const own of [
      "position",
      "width",
      "maxWidth",
      "margin",
      "marginHorizontal",
      "alignSelf",
      "borderRadius",
      "borderWidth",
      "boxShadow",
    ])
      expect([own, style[own]]).toEqual([own, undefined]);
    const column = band().parentElement as Element;
    expect(styleOf(column)).toEqual({ flex: 1 });
    expect(column.firstElementChild).toBe(band());
    expect(column.lastElementChild?.textContent).toBe("page 0");
    // The status bar's room is the band's, and its words read on it.
    expect(style.paddingTop - TOP).toBe(style.paddingBottom);
    expect(style.justifyContent).toBe("center");
    expect(style.backgroundColor).toBe(scheme === "light" ? "#fbeed5" : "#33260e");
    for (const text of ["Reconnecting… Server not responding", "Try again"])
      expect(contrastRatio(inked(text), style.backgroundColor)).toBeGreaterThan(4.5);
    expect(styleOf(on().getByText("Try again")).textDecorationLine).toBe("underline");
  },
);

test("one line of words is a finger tall, and so is the way out, with no room of its own on it", async () => {
  await drop();
  const line = 18;
  const { paddingBottom } = styleOf(band());
  expect(line + 2 * paddingBottom).toBe(TOUCH);
  const way = styleOf(on().getByRole("button", { name: "Try again" }));
  expect([line + 2 * way.paddingVertical, way.paddingVertical + way.marginVertical]).toEqual([TOUCH, 0]);
  // Larger words take more lines, the way out its own: nothing is cut.
  expect(styleOf(band()).flexWrap).toBe("wrap");
  const said = given.get(on().getByText("Reconnecting… Server not responding"));
  expect([said?.numberOfLines, styleOf(band()).height]).toEqual([undefined, undefined]);
});

test("its cause and its way out are the connection's, and it leaves once that is back", async () => {
  internet = false;
  await drop();
  expect(band().textContent).toContain("Reconnecting… No internet");
  await press("Try again");
  expect(checkAlive).toHaveBeenCalledTimes(1);
  status = "open";
  await tell(() => draw());
  expect(words()).toBe(`page ${TOP}`);

  internet = true;
  const { api } = await show(<App scheme="light" />);
  api.account.me = async () => null as never;
  status = "reconnecting";
  await tell(() => draw());
  await settle(8);
  expect(band().textContent).toContain("You're signed out");
  await press("Sign in");
  expect(phone.opened.at(-1)).toBe("/sign-in");
});

test("in a call both show, the band under the call's bar, and a notice under the two", async () => {
  const question = notification({
    id: "n1",
    kind: "agent_question",
    waiting: true,
    actors: [{ type: "agent", id: ADA_ID }],
    source: { channelId: ENG_ID, questionId: "q1" },
    latest: { text: "Which color for the banner?" },
  });
  const noticeTop = () => {
    let at: Element | null = on().getByText(/Which color for the banner/);
    for (; at; at = at.parentElement) if (styleOf(at).zIndex) return styleOf(at).top as number;
    return 0;
  };
  await show(<App scheme="light" />);
  await act(async () => goTo({ path: "/" }));
  await tell(() => island.arrive(question));
  const alone = noticeTop();
  call = {
    callId: "c",
    orgId: "o",
    place: "p",
    name: "#launch",
    status: "connected",
    startedAt: 0,
    mic: true,
    members: [],
  };
  status = "reconnecting";
  await tell(() => draw());
  await settle(8);
  const leave = on().getByRole("button", { name: "Leave" });
  expect(leave.compareDocumentPosition(band())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  // The call's bar has the status bar's room already.
  expect(styleOf(band()).paddingTop).toBe(styleOf(band()).paddingBottom);
  expect(words()).toContain("page 0");
  const lay = (height: number) =>
    act(async () => given.get(band())?.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }));
  await lay(TOUCH);
  expect(noticeTop()).toBe(alone + 2 * TOUCH);
  // Words of two lines: the notice goes down with them.
  await lay(66);
  expect(noticeTop()).toBe(alone + TOUCH + 66);
  // The call over, the status bar's room is the band's.
  call = null;
  await tell(() => draw());
  await lay(TOP + TOUCH);
  expect(styleOf(band()).paddingTop - TOP).toBe(styleOf(band()).paddingBottom);
  expect(noticeTop()).toBe(alone + TOUCH);
  await act(async () => island.dismiss(question.id));
});
