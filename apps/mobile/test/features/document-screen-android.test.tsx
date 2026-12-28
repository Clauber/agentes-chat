import { expect, test } from "bun:test";
import { lag, now, phone } from "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { caretsStay, lit, open, p, rests, saved, writes } = await import("../document");
const { caughtUp, hand } = await import("../live");
const { on, press } = await import("../render");

/** Writing in a document where the system moves the caret by itself its own way (`document.tsx`). */
caretsStay();

test("letters go in where my caret is however busy the phone, while someone writes on both sides of it", async () => {
  const page = await open([p("a", "Buy flour")]);
  await press("Buy flour");
  await hand.choose(3);
  lag.ms = 30;
  for (const [i, letter] of [..." some rye"].entries()) {
    writes(page, "a", 0, String(i));
    await caughtUp(20);
    writes(page, "a", saved(page).length, "?!");
    await caughtUp(20);
    await hand.type(letter);
  }
  await caughtUp(300);
  expect(hand.shown).toBe(`876543210Buy some rye| flour${"?!".repeat(9)}`);
  // A finger says where it goes among the words it sees, while others are on their way.
  const before = (word: string) => hand.choose(hand.shown.replaceAll("|", "").indexOf(word));
  writes(page, "a", 0, "Oi, ");
  await caughtUp(20);
  await before("Buy");
  await hand.type("A");
  await before("0");
  await hand.type("I");
  await caughtUp(300);
  expect(hand.shown).toMatch(/^Oi, 87654321I\|0ABuy some rye flour/);
});

test("the caret comes back to me though the words that took it along come in after the app asked for it", async () => {
  const page = await open([p("a", "Buy flour")]);
  await press("Buy flour");
  await hand.choose(3);
  lag.words = 60;
  writes(page, "a", 9, " today");
  await caughtUp(300);
  expect(hand.shown).toBe("Buy| flour today");
});

test("a finger may put the caret right where the system would have", async () => {
  const page = await open([p("a", "Buy flour")]);
  await press("Buy flour");
  await hand.choose(3);
  writes(page, "a", 9, "?!");
  await caughtUp(40);
  await hand.choose(5);
  await caughtUp();
  expect(hand.shown).toBe("Buy f|lour?!");
});

test("the words in one's hands go from the keyboard to being chosen", async () => {
  const page = await open([p("a", "Buy flour"), p("b", "Call Ana")]);
  await press("Buy flour");
  await hand.choose(4, 9);
  lag.ms = 30;
  await press("Select text");
  await caughtUp();
  expect([now.keyboard, phone.letGo]).toEqual([false, 0]);
  expect(lit()).toEqual(["flour"]);
  await press("Delete");
  await caughtUp();
  expect(saved(page)).toBe("Buy\n\nCall Ana");
});

test("a finger that takes an end of what is chosen, at the screen's side, isn't on its way back", async () => {
  await open([p("a", "Buy flour")]);
  await (await rests("Buy flour"))?.lifts();
  for (const side of ["from", "to"])
    expect(on(on().getByTestId(`choice-${side}`)).queryAllByTestId("edge-grip")).toHaveLength(1);
});
