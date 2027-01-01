import { afterEach, describe, expect, test } from "bun:test";
import { barOptions, resizeWindow, styleOf } from "../native";
import { controls, on, pressable, seedState, show, tell, until } from "../render";

const { Platform } = await import("react-native");
const { useSharedValue } = await import("react-native-reanimated");
const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { DriveScreen } = await import("../../src/features/drive/DriveScreen");
const { ChoiceTitle } = await import("../../src/features/menu/ChoiceTitle");
const { barParts } = await import("../../src/features/tabs/bar");
const { createBarControl } = await import("../../src/features/tabs/control");
const { useBarMotion } = await import("../../src/features/tabs/use-bar-motion");
const { TabFoot } = await import("../../src/ui/tab-foot");

const control = createBarControl();
const parts = barParts("ios", 34);

/** Conversas on a phone: "New" is in the bar at its foot, so your photo alone ends the one at its top. */
function Home() {
  const { foot } = useBarMotion(control, parts, false);
  return (
    <TabFoot.Provider value={{ node: null, height: 0, bar: foot }}>
      <ChatsScreen />
    </TabFoot.Provider>
  );
}

/** Two agents picked to come back, and the word that ends the bar. */
function Picked({ action }: { action: string }) {
  return <ChoiceTitle y={useSharedValue(0)} title="2 selecionados" action={action} onClose={() => {}} />;
}

/** Where the list's pictures start and its controls end. */
const EDGE = 20;
/** What an iPad's window keeps at the start of its bar for its own buttons, past the bar's side. */
const PAD_START = 78;
const IPAD = { width: 1032, height: 1376 };
/**
 * A window, the screen it is on where that is larger, and where its bar starts and ends for what stands in it: read off
 * the Simulator.
 */
const WINDOWS = [
  { of: "an iPhone 375 wide", width: 375, bar: [16, 359] },
  { of: "an iPhone 402 wide", width: 402, bar: [16, 386] },
  { of: "an iPhone Air", width: 420, bar: [20, 400] },
  { of: "an iPhone Pro Max", width: 440, bar: [20, 420] },
  { of: "an iPad, in a window as narrow as it gets", screen: IPAD, width: 375, bar: [PAD_START, 365] },
  { of: "an iPad, in a window half the screen", screen: IPAD, width: 507, bar: [PAD_START, 497] },
];

afterEach(() => void Object.assign(Platform, { isPad: false }));

// With less than some 16 points between the two, an iPhone puts what starts a bar and what ends it away in a "…" of its
// own: the menu, the workspace's name and the way to Você were gone, and the "…" opened nothing.
describe("a workspace's name longer than the bar", () => {
  for (const { of, screen, width, bar } of WINDOWS)
    test(`on ${of} it starts on the list's edge or past the window's buttons, and leaves your photo its room`, async () => {
      const [start = 0, end = 0] = bar;
      Object.assign(Platform, { isPad: screen !== undefined });
      const state = seedState();
      const org = state.me?.organizations[0];
      if (!org) throw new Error("no workspace in the seed");
      org.name = "Construtora Andrade e Filhos Engenharia";
      await show(<Home />, { state, width, ...(screen ? { screen } : {}) });
      const name = controls().find((c) => c.startsWith(org.name)) ?? "";
      const { maxWidth, marginLeft } = styleOf(pressable(name)?.parentElement as HTMLElement);
      const you = styleOf(pressable("You") as HTMLElement);
      const starts = start + Number(marginLeft);
      expect(end - Number(you.width) - (starts + Number(maxWidth))).toBeGreaterThanOrEqual(16);
      expect({ starts, photo: end - Number(you.paddingEnd) }).toEqual({
        starts: Math.max(EDGE, start),
        photo: width - EDGE,
      });
    });
});

test("on an iPad's whole screen, whose bar keeps 10 at each side, both stand as far from its sides as on an iPhone", async () => {
  Object.assign(Platform, { isPad: true });
  await show(<DriveScreen />, { width: 744 });
  const name = styleOf(on().getByRole("heading", { name: "Drive" }));
  expect(10 + Number(name.marginLeft)).toBe(EDGE);
  expect(10 + Number(styleOf(pressable("You") as HTMLElement).paddingEnd)).toBe(EDGE);
});

// An iPad lays its bar out before the app hears that the window is narrower, and leaves what had no room for a moment in
// its "…" until it is given the bar again, which any change of what it was told of it does.
test("a window made narrower has its bar given again at rest, and so has one taken back to the width it had", async () => {
  Object.assign(Platform, { isPad: true });
  await show(<Home />, { width: 507, screen: IPAD });
  const told = () => JSON.stringify(barOptions());
  for (const widths of [[375], [507, 375]]) {
    const before = told();
    for (const width of widths) await tell(() => resizeWindow(width));
    await until(() => expect(told()).not.toBe(before));
  }
});

describe("the count of what is picked", () => {
  /** The narrowest iPhone's bar ends here. */
  const END = 375 - 16;
  /** The × and the gap after it. */
  const LEAD = 32;
  /** Where the count may end beside that word, and how wide it may be. */
  const count = async (action: string) => {
    await show(<Picked action={action} />, { width: 375 });
    const close = pressable("Cancel");
    const { marginLeft, maxWidth } = styleOf(close?.parentElement as HTMLElement);
    const { paddingRight } = styleOf(close?.nextElementSibling as HTMLElement);
    return { ends: 16 + Number(marginLeft) + Number(maxWidth), room: Number(maxWidth) - LEAD - Number(paddingRight) };
  };

  // As wide as the system draws the button around each: read off the Simulator.
  for (const [action, button] of [
    ["Restaurar", 106],
    ["Wiederherstellen", 162],
  ] as const)
    test(`leaves "${action}" its room at the bar's end`, async () => {
      expect(END - button - (await count(action)).ends).toBeGreaterThanOrEqual(16);
    });

  test("is whole beside a short word on the narrowest iPhone", async () => {
    // "2 selecionados" in the bar's type, read off the Simulator.
    expect((await count("Restaurar")).room).toBeGreaterThanOrEqual(175);
  });
});
