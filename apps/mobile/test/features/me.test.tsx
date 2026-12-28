import { expect, test } from "bun:test";
import { asked, controls, ORG_ID, phone, press, pressable, seedState, show } from "../render";

const { MeScreen } = await import("../../src/features/me/MeScreen");
const { AppearancePage } = await import("../../src/features/me/AppearanceScreen");
const { SoundsPage } = await import("../../src/features/me/SoundsPage");
const { default: ActivityRoute } = await import("../../app/(app)/(main)/me/activity");

/** Me with a line of my own. */
function withLine() {
  const state = seedState();
  const status = { emoji: "📅", text: "Weekly plan", until: null };
  state.statuses = new Map([["u-walter", { availability: "auto", status }]]);
  return state;
}

test("how you appear is picked from what your page says of you, and holds at once", async () => {
  const { state } = await show(<MeScreen />);
  await press("Status, Available");
  await press("Busy");
  expect(asked(state, "orgs.setStatus")).toEqual([[ORG_ID, { availability: "busy" }]]);
  expect(pressable("Status, Busy")).not.toBeNull();
});

test("a line of yours reads there, leads to its page and comes off without it", async () => {
  const { state } = await show(<MeScreen />, { state: withLine() });
  await press("Status, 📅 Weekly plan");
  await press("Write a status");
  expect(phone.opened).toEqual(["/me/status"]);
  await press("Status, 📅 Weekly plan");
  await press("Clear status");
  expect(asked(state, "orgs.setStatus")).toEqual([[ORG_ID, { status: null }]]);
  expect(pressable("Status, Available")).not.toBeNull();
});

test("the theme is picked by its picture", async () => {
  await show(<MeScreen />);
  const checked = () =>
    ["Light", "Dark", "Same as the phone"].filter((name) => pressable(name)?.getAttribute("aria-checked") === "true");
  expect(checked()).toEqual(["Same as the phone"]);
  await press("Dark");
  expect(checked()).toEqual(["Dark"]);
  await press("Same as the phone");
});

test("the workspace and its places are in the menu under the tabs; only a large screen, which has none, lists them", async () => {
  await show(<MeScreen />);
  for (const name of ["Tasks", "Calendar", "Settings"])
    expect({ name, row: pressable(name) }).toEqual({ name, row: null });
  await show(<MeScreen />, { width: 1100 });
  for (const name of ["Calendar", "Settings"]) expect(controls()).toContain(name);
});

test("what agents did under each reply is a row of Appearance; its switch is there", async () => {
  const state = seedState();
  await show(<AppearancePage />, { state });
  await press("Agents' replies, On");
  expect(phone.opened).toEqual(["/me/activity"]);
  await show(<ActivityRoute />, { state });
  await press(/^Show what agents did under each reply/);
  expect(asked(state, "orgs.setShowActivity")).toEqual([[ORG_ID, false]]);
});

test("with no sound, neither how loud nor which ones can be changed", async () => {
  await show(<SoundsPage />);
  const rest = () => controls().filter((name) => name.endsWith(" (off)")).length;
  expect(rest()).toBe(0);
  await press("Off");
  expect(rest()).toBe(6);
  await press("Tactile");
  expect(rest()).toBe(0);
});
