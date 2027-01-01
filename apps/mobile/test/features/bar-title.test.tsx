import { afterEach, describe, expect, test } from "bun:test";
import { AtFoot } from "../foot";
import { barOptions, resizeWindow, styleOf } from "../native";
import { controls, pressable, seedState, show, tell, until } from "../render";

const { Platform } = await import("react-native");
const { useSharedValue } = await import("react-native-reanimated");
const { SafeAreaInsetsContext } = await import("react-native-safe-area-context");
const { AreaContext, ListContext, TightContext } = await import("../../src/ui/area");
const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { ChoiceTitle } = await import("../../src/features/menu/ChoiceTitle");
const { MenuHost } = await import("../../src/features/menu/MenuHost");

/** Conversas as the tabs hold it, over the bar at its foot. */
const Home = () => (
  <AtFoot>
    <MenuHost>
      <ChatsScreen />
    </MenuHost>
  </AtFoot>
);

/** Two agents picked to come back, and the word that ends the bar. */
function Picked({ action }: { action: string }) {
  return <ChoiceTitle y={useSharedValue(0)} title="2 selecionados" action={action} onClose={() => {}} />;
}

const IPAD = { width: 1032, height: 1376 };
/**
 * A window, what the system keeps of it, and where its bar starts and ends for what stands in it: read off the
 * Simulator. `photo`: where yours ends, over the end of what the list holds, or by the clock on the bar's own line.
 * `name`: where the workspace's starts, over the list's pictures unless an iPad's window, smaller than its `screen`, has
 * its own buttons there. `air`: what the bar was seen to need between the two (16 unless said). `list`: how wide that is
 * beside an open page, and the most it gets.
 */
const WINDOWS = [
  { of: "an iPhone 375 wide", width: 375, bar: [16, 359], photo: 355 },
  { of: "an iPhone 402 wide", width: 402, bar: [16, 386], photo: 382 },
  { of: "an iPhone Air", width: 420, bar: [20, 400], photo: 400 },
  { of: "an iPhone Pro Max", width: 440, bar: [20, 420], photo: 420 },
  { of: "a closed iPhone Duo", width: 466, height: 678, right: 84, top: 0, bar: [20, 382], photo: 362 },
  { of: "an iPhone Duo open upright", width: 669, height: 951, top: 82, bar: [20, 525], photo: 521, air: 28 },
  {
    of: "an iPhone Duo open upright, beside a page",
    width: 669,
    height: 951,
    top: 82,
    list: { width: 284, most: 669 },
    bar: [16, 268],
    photo: 264,
  },
  {
    of: "an iPhone Duo open on its side, beside a page",
    width: 951,
    height: 669,
    top: 0,
    list: { width: 364, most: 951 },
    bar: [16, 348],
    photo: 344,
    air: 28,
  },
  {
    of: "an iPad mini",
    screen: { width: 744, height: 1133 },
    width: 744,
    height: 1133,
    top: 32,
    bar: [10, 734],
    photo: 724,
    air: 28,
  },
  {
    of: "an iPad, in a window as narrow as it gets",
    screen: IPAD,
    width: 375,
    height: 1376,
    top: 32,
    bar: [78, 365],
    name: 78,
    photo: 355,
  },
  {
    of: "an iPad, in a window half the screen",
    screen: IPAD,
    width: 517,
    height: 1376,
    top: 32,
    bar: [78, 507],
    name: 78,
    photo: 497,
  },
];

afterEach(() => void Object.assign(Platform, { isPad: false }));

// With too little air between the two, an iPhone puts what starts a bar and what ends it away in a "…" of its own: the
// menu, the workspace's name and the way to Você were gone, and the "…" opened nothing.
describe("a workspace's name longer than the bar", () => {
  for (const {
    of,
    screen,
    width,
    height = 874,
    right = 0,
    top = 62,
    list = null,
    bar,
    name: starts = 20,
    photo,
    air = 16,
  } of WINDOWS)
    test(`on ${of} it leaves your photo its room`, async () => {
      const [start = 0, end = 0] = bar;
      const state = seedState();
      const org = state.me?.organizations[0];
      if (!org) throw new Error("no workspace in the seed");
      org.name = "Construtora Andrade e Filhos Engenharia";
      Object.assign(Platform, { isPad: screen !== undefined });
      await show(
        <SafeAreaInsetsContext.Provider value={{ top, left: 0, right, bottom: 34 }}>
          <AreaContext.Provider value={list}>
            <ListContext.Provider value={list !== null}>
              <Home />
            </ListContext.Provider>
          </AreaContext.Provider>
        </SafeAreaInsetsContext.Provider>,
        { state, width, height, ...(screen ? { screen } : {}) },
      );
      const name = controls().find((c) => c.startsWith(`${org.name}, Menu`)) ?? "";
      const { maxWidth, marginLeft } = styleOf(pressable(name)?.parentElement as HTMLElement);
      const you = styleOf(pressable("You")?.firstElementChild as HTMLElement);
      expect({ name: start + Number(marginLeft), photo: end - Number(you.paddingEnd) }).toEqual({
        name: starts,
        photo,
      });
      expect(end - Number(you.width) - (starts + Number(maxWidth))).toBeGreaterThanOrEqual(air);
    });
});

// The list that a page leaves has the window's width at once, while its bar still stands in the least of it. The name was
// given less room there than beside the page, and lost its last letters until the list came to rest.
test("a name keeps its room as the list takes the window back from a page", async () => {
  const room = async (width: number) => {
    await show(
      <SafeAreaInsetsContext.Provider value={{ top: 82, left: 0, right: 0, bottom: 34 }}>
        <AreaContext.Provider value={{ width, most: 669 }}>
          <TightContext.Provider value={284}>
            <ListContext.Provider value={true}>
              <Home />
            </ListContext.Provider>
          </TightContext.Provider>
        </AreaContext.Provider>
      </SafeAreaInsetsContext.Provider>,
      { width: 669, height: 951 },
    );
    const title = controls().find((c) => c.includes(", Menu")) ?? "";
    return styleOf(pressable(title)?.parentElement as HTMLElement).maxWidth;
  };
  const beside = await room(284);
  expect(Number(beside)).toBeGreaterThan(0);
  expect(await room(669)).toBe(beside);
});

// An iPad lays its bar out before the app hears that the window is narrower, and leaves what had no room for a moment in
// its "…" until it is given the bar again, which any change of what it was told of it does.
test("a window made narrower has its bar given again at rest, and so has one taken back to the width it had", async () => {
  Object.assign(Platform, { isPad: true });
  await show(<Home />, { width: 517, screen: IPAD });
  const told = () => JSON.stringify(barOptions());
  for (const widths of [[375], [517, 375]]) {
    const before = told();
    for (const width of widths) await tell(() => resizeWindow(width));
    await until(() => expect(told()).not.toBe(before));
  }
});

describe("the count of what is picked", () => {
  /** The narrowest iPhone's bar ends here. */
  const END = 375 - 16;
  /** Where the count may end beside that word, and how wide it may be. */
  const count = async (action: string) => {
    await show(<Picked action={action} />, { width: 375 });
    const close = pressable("Cancel");
    const { marginLeft, maxWidth } = styleOf(close?.parentElement as HTMLElement);
    const words = styleOf(close?.nextElementSibling?.firstElementChild as HTMLElement);
    return {
      ends: 16 + Number(marginLeft) + Number(maxWidth),
      room: Number(words.maxWidth) - Number(words.paddingRight),
    };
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
