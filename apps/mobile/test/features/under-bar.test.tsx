import { afterEach, describe, expect, mock, test } from "bun:test";
import type { PhoneDevice } from "@agenteschat/client";
import { type ReactNode, useState } from "react";
import { animate, given, styleOf } from "../native";
import { on, phone, press, show, tell } from "../render";

const WINDOW = { top: 62, bottom: 34, left: 0, right: 0 };
/** iOS 26's bar under the status bar, and with none over it. */
const UNDER_STATUS = 116;
const ALONE = 64;
/** What the stack takes the system's bar for until it is told, under the top inset. */
const GUESS = 54;

const { Platform } = await import("react-native");
const { HeaderHeightContext } = await import("expo-router/react-navigation");
const safeArea = await import("react-native-safe-area-context");
const { SafeAreaInsetsContext } = safeArea;
const Measured = ({ insets = WINDOW, children }: { insets?: typeof WINDOW; children?: ReactNode }) => (
  <SafeAreaInsetsContext.Provider value={insets}>{children}</SafeAreaInsetsContext.Provider>
);
mock.module("react-native-safe-area-context", () => ({ ...safeArea, SafeAreaProvider: Measured }));
type Socket = { readyState: number; onmessage?: (e: { data: string }) => void; send(): void; close(): void };
let socket: Socket | null = null;
mock.module("../../src/lib/socket", () => ({
  createSocketFactory: () => () => {
    socket = { readyState: 1, send: () => {}, close: () => {} };
    return socket;
  },
}));

const { CALL_BAR, holdTopRoom } = await import("../../src/features/calls/bar");
const { PhoneLive } = await import("../../src/features/devices/PhoneLive");
const { UnderBar } = await import("../../src/features/shared/UnderBar");
const { usePageBar } = await import("../../src/features/shared/usePageBar");
const { barParts } = await import("../../src/features/tabs/bar");
const { createBarControl } = await import("../../src/features/tabs/control");
const { SearchLayer } = await import("../../src/features/tabs/SearchLayer");
const { useBarMotion } = await import("../../src/features/tabs/use-bar-motion");
const { DUO_BAR } = await import("../../src/ui/bar-size");
const { LargeTitleScreen } = await import("../../src/ui/LargeTitleScreen");
const { useBarHeight } = await import("../../src/ui/useBarHeight");

afterEach(() => void Object.assign(Platform, { isPad: false }));

/** A page under a call's bar and the connection's, with the system's bar measured at `height`. */
let set = (_: { call?: boolean; band?: boolean; height?: number }) => {};
interface Shown {
  insets?: typeof WINDOW;
  band?: boolean;
  bar?: number;
  children: ReactNode;
}
function App({ insets, band = false, bar = UNDER_STATUS, children }: Shown) {
  const [now, setNow] = useState({ call: false, band, height: bar });
  set = (next) => setNow((was) => ({ ...was, ...next }));
  return (
    <Measured insets={insets}>
      <UnderBar bar={now.call ? <p>call</p> : null}>
        <UnderBar bar={now.band ? <p>band</p> : null}>
          <HeaderHeightContext.Provider value={now.height}>{children}</HeaderHeightContext.Provider>
        </UnderBar>
      </UnderBar>
    </Measured>
  );
}

test("a page is in its place at once as a bar comes or goes, before the system's bar is measured again", async () => {
  const heights: number[] = [];
  let row = { top: 0, height: 0 };
  function Page() {
    const height = useBarHeight();
    row = usePageBar().row;
    if (heights.at(-1) !== height) heights.push(height);
    return null;
  }
  await show(
    <App>
      <Page />
    </App>,
  );
  expect(row).toEqual({ top: WINDOW.top, height: 44 });
  await tell(() => set({ band: true }));
  // The small title stays on the line of the system's buttons, which start lower with no status bar over them.
  expect(row).toEqual({ top: 10, height: 44 });
  await tell(() => set({ height: ALONE }));
  await tell(() => set({ call: true }));
  await tell(() => set({ band: false }));
  await tell(() => set({ call: false }));
  await tell(() => set({ height: UNDER_STATUS }));
  // Come and gone with no measure in between: a page behind another one.
  await tell(() => set({ call: true }));
  await tell(() => set({ call: false }));
  expect(heights).toEqual([UNDER_STATUS, ALONE, UNDER_STATUS, ALONE, UNDER_STATUS]);
  // Whatever the system says next is the height.
  await tell(() => set({ height: 90 }));
  expect(heights.at(-1)).toBe(90);
});

const CLOSED = { top: 0, bottom: 20, left: 0, right: 58 };
/** Where the bar ends with none of the app's over the page and under one, and there as a page slides in, higher. */
const PHONES: [
  string,
  { insets: typeof WINDOW; window: object; titled?: boolean; none: number; under: number; in?: number },
][] = [
  ["an iPhone", { insets: WINDOW, window: { width: 440, height: 956 }, none: UNDER_STATUS, under: ALONE, in: 54 }],
  ...[true, false].map((titled): (typeof PHONES)[number] => [
    `an iPhone Duo open upright${titled ? "" : ", its title the page's"}`,
    {
      insets: { ...WINDOW, top: DUO_BAR.end },
      window: { width: 669, height: 951 },
      titled,
      none: 82,
      under: 68,
      in: 58,
    },
  ]),
  ["an iPhone Duo closed", { insets: CLOSED, window: { width: 466, height: 678 }, none: 82, under: 68, in: 58 }],
  [
    "an iPhone Duo closed, its title the page's",
    { insets: CLOSED, window: { width: 466, height: 678 }, titled: false, none: 24, under: 10 },
  ],
  ["an iPhone Duo open on its side", { insets: CLOSED, window: { width: 951, height: 669 }, none: 82, under: 82 }],
];

describe.each(PHONES)("on %s a page is where it will be from its first frame", (_, phone) => {
  const { insets, window, titled, none, under } = phone;
  /** `late`: in the system's tabs, which give their places the window's insets until they have measured their own. */
  async function open(app: { bar: number; band?: boolean }, late: boolean) {
    let end = 0;
    function Page() {
      end = useBarHeight(titled);
      return null;
    }
    await show(
      <App insets={insets} {...app}>
        {late ? (
          <Measured insets={insets}>
            <Page />
          </Measured>
        ) : (
          <Page />
        )}
      </App>,
      window,
    );
    return async (next: Parameters<typeof set>[0] = {}) => {
      await tell(() => set(next));
      return end;
    };
  }

  test.each([
    ["told", "a page", none, false],
    ["told", "a place in the tabs", none, true],
    ["guessed", "a page", insets.top + GUESS, false],
    ["guessed", "a place in the tabs", insets.top + GUESS, true],
  ])("as a bar of the app's comes and goes, the system's %s: %s", async (_how, _what, bar, late) => {
    const after = await open({ bar }, late);
    expect(await after()).toBe(none);
    expect(await after({ band: true })).toBe(under);
    expect(await after({ height: under })).toBe(under);
    expect(await after({ band: false })).toBe(none);
    expect(await after({ height: none })).toBe(none);
  });

  test.each([
    ["a page", false],
    ["a place in the tabs", true],
  ])("a part of it that comes once it is in, under one which then goes: %s", async (_what, late) => {
    const after = await open({ bar: under, band: true }, late);
    expect(await after()).toBe(under);
    expect(await after({ band: false })).toBe(none);
    expect(await after({ height: none })).toBe(none);
  });

  test.each([
    ["a page", GUESS, false],
    ["a place in the tabs", insets.top + GUESS, true],
  ])("opened under one, which then goes: %s", async (_what, bar, late) => {
    const after = await open({ bar, band: true }, late);
    expect(await after()).toBe(under);
    expect(await after({ height: phone.in ?? under })).toBe(under);
    expect(await after({ height: under })).toBe(under);
    expect(await after({ band: false })).toBe(none);
  });
});

test("on an iPad a part of a page that comes later stands where the page does, a bar over them or not", async () => {
  Object.assign(Platform, { isPad: true });
  // Measured on iPadOS 26.2, whose bar starts 10 under the page's top as an iPhone's.
  const [none, under] = [86, 64];
  let end = 0;
  function Part() {
    end = useBarHeight();
    return null;
  }
  const pad = { ...WINDOW, top: 32 };
  await show(
    <App insets={pad} bar={under} band>
      <Part />
    </App>,
    { width: 820, height: 1180 },
  );
  expect(end).toBe(under);
  await tell(() => set({ band: false }));
  expect(end).toBe(none);
  await tell(() => set({ height: none }));
  expect(end).toBe(none);
  await tell(() => set({ band: true }));
  expect(end).toBe(under);
});

/** The bottom bar's search, over the page. */
function Search() {
  const parts = barParts("ios", WINDOW.bottom);
  const [control] = useState(createBarControl);
  const motion = useBarMotion(control, parts, false);
  return <SearchLayer control={control} motion={motion} parts={parts} />;
}

test.each([
  ["Home", <LargeTitleScreen key="home" title="Home" drawnTitle />, UNDER_STATUS, ALONE],
  ["the search", <Search key="search" />, WINDOW.top + 44, 44],
])("%s scrolled down stays where the person has it as a bar comes or goes", async (_, page, UNDER, FREE) => {
  await show(<App>{page}</App>);
  const list = () =>
    [...document.querySelectorAll("*")].map((el) => given.get(el)).find((p) => p?.contentOffset && p.contentInset);
  expect(list()?.contentOffset.y).toBe(-UNDER);
  const scrolled = (y: number) =>
    tell(() => {
      list()?.onScroll({ nativeEvent: { contentOffset: { x: 0, y } } });
      animate();
    });
  await scrolled(200 - UNDER);
  await tell(() => set({ band: true }));
  expect(list()?.contentInset.top).toBe(FREE);
  expect(list()?.contentOffset.y).toBe(200 - FREE);
  await scrolled(300 - FREE);
  await tell(() => set({ band: false }));
  expect(list()?.contentOffset.y).toBe(300 - UNDER);
});

test("the window a phone is controlled in keeps clear of the clock, which reads on it, under any bar", async () => {
  const device = {
    id: "p",
    name: "Ana's iPhone",
    platform: "ios",
    phoneKind: "device",
    mayUse: true,
    mayManage: true,
    status: { kind: "ready" },
  } as unknown as PhoneDevice;
  await show(
    <App>
      <PhoneLive phone={device} host="Mac mini" />
    </App>,
  );
  await tell(() => socket?.onmessage?.({ data: "/9j/" }));
  await press("Take control");
  const top = () => {
    let at: Element | null = on().getByText("You're in control");
    for (; at; at = at.parentElement) if (styleOf(at).paddingTop !== undefined) return styleOf(at).paddingTop;
    return null;
  };
  expect(top()).toBe(WINDOW.top);
  await tell(() => set({ band: true }));
  expect(top()).toBe(WINDOW.top);
  expect(phone.clock).toBe("dark");
  // A call's bar says a white clock as it comes up, the window's own ground is still behind it.
  let gone = () => {};
  await tell(() => {
    phone.clock = "light";
    gone = holdTopRoom(CALL_BAR);
  });
  await tell(() => set({ call: true }));
  expect(top()).toBe(WINDOW.top);
  expect(phone.clock).toBe("dark");
  await tell(() => gone());
});
