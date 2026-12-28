import { expect, test } from "bun:test";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { lag, now, phone, pressBack, tell } from "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { hold, openCanvas, tap } = await import("../canvas");
const { caughtUp, hand } = await import("../live");
const { controls, on, press } = await import("../render");

const NOTE = { type: "note", x: 0, y: 0, w: 200, h: 200, text: "Buy flour" } as const;
const SHOP = { type: "image", asset: "shop", x: 0, y: 400, w: 400, h: 300, nw: 800, nh: 600 } as const;

/** Whether the page took Android's Back: else the person leaves it. */
const back = async () => {
  let took = false;
  await act(async () => {
    took = pressBack();
  });
  await caughtUp();
  return took;
};

test("back lets go of one thing at a time, and leaves a canvas only with nothing in one's hands", async () => {
  const page = await openCanvas({ note: NOTE, shop: SHOP });
  await press("Tools");
  await press("Select");
  await tap(page, "shop");
  await press("Crop");
  await caughtUp();
  expect(controls()).toContain("Apply");
  expect(await back()).toBe(true);
  expect(controls()).toContain("Crop");
  expect(await back()).toBe(true);
  expect(controls()).toContain("Pen");
  expect(await back()).toBe(true);
  expect(controls()).toContain("Tools");
  expect(await back()).toBe(false);
});

test("what one writes in from a menu has the keyboard up once the menu's own window is gone, and ends with it", async () => {
  const page = await openCanvas({ note: NOTE });
  await hold(page, "note");
  await press("Edit the text");
  await caughtUp();
  expect([hand.shown, now.keyboard]).toEqual(["Buy flour|", false]);
  await act(async () => tell("app focus"));
  expect(now.keyboard).toBe(true);
  // The keyboard is let go of before the glass's field goes away, however late Android tells of it.
  lag.ms = 30;
  await press("Done");
  await caughtUp();
  expect([now.keyboard, phone.letGo]).toEqual([false, 0]);
  expect(controls()).toContain("Note, Buy flour");
});

test("a finger that pulls a thing's handle or a crop's side at the screen's side isn't on its way back", async () => {
  const page = await openCanvas({ shop: SHOP });
  const grips = () => on().queryAllByTestId("edge-grip").length;
  expect(grips()).toBe(0);
  await tap(page, "shop");
  expect(grips()).toBe(1);
  await press("Crop");
  await caughtUp();
  // Its four corners, and the middle of the two lines that go down.
  expect(grips()).toBe(6);
});
