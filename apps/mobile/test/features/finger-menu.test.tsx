import { beforeEach, expect, setSystemTime, test } from "bun:test";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { given, goTo, leaveMenu, phone } from "../native";
import { controls, on, press, settle, show, toPress } from "../render";

const { pickOne, showActionSheet } = await import("../../src/features/shared/PickerSheet");
const { Button } = await import("../../src/ui");

const LEVELS = ["Low", "Medium", "High"].map((label) => ({ key: label.toLowerCase(), label }));
const IN_A_SHEET = ["Close", "Low", "Medium", "High"];

/** What each ask was answered with. */
let answers: (string | null)[] = [];
beforeEach(() => {
  answers = [];
});
const ask = async () => void answers.push(await pickOne({ title: "Priority", value: "high", options: LEVELS }));
const sheets = () => on().queryAllByRole("dialog").length;

test("a few short choices open from what was pressed, the one in effect marked; one pick, or none, answers", async () => {
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  await press("Priority");
  expect([sheets(), controls()]).toEqual([0, ["Low", "Medium", "High"]]);
  expect(on().getByRole("menuitemradio", { checked: true }).textContent).toBe("High");
  await press("Low");
  expect([answers, controls()]).toEqual([["low"], ["Priority"]]);
  await press("Priority");
  await act(async () => leaveMenu());
  expect([answers, controls()]).toEqual([["low", null], ["Priority"]]);
});

test("one opened while somebody writes leaves their keyboard as it is", async () => {
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  goTo({ keyboard: true });
  await press("Priority");
  await press("Low");
  expect([answers, phone.gaveWay]).toEqual([["low"], 0]);
});

test("a press no finger made, or one long past, opens the app's sheet", async () => {
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  // TalkBack's double tap: a press with no touch.
  await act(async () => given.get(toPress("Priority"))?.onPress({ nativeEvent: {} }));
  await settle();
  expect([sheets(), controls()]).toEqual([1, IN_A_SHEET]);

  // The app asks once an answer it waited for comes.
  let came = () => {};
  const later = () => new Promise<void>((resolve) => (came = resolve)).then(ask);
  await show(<Button variant="primary" label="Check first" onPress={later} />);
  await press("Check first");
  setSystemTime(Date.now() + 5000);
  await act(async () => came());
  setSystemTime();
  await settle();
  expect(controls()).toEqual(IN_A_SHEET);
});

test("where the system shows no menu, the app's sheet opens in its place", async () => {
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  phone.noMenus = true;
  await press("Priority");
  expect([sheets(), controls()]).toEqual([1, IN_A_SHEET]);
  await press("Medium");
  expect(answers).toEqual(["medium"]);
});

test("a choice asked for by the answer to the last one comes up, with that one's sheet still leaving", async () => {
  await show(<Button variant="primary" label="Priority" onPress={() => ask().then(ask)} />);
  phone.noMenus = true;
  await press("Priority");
  await press("Medium");
  expect([answers, sheets(), controls()]).toEqual([["medium"], 1, IN_A_SHEET]);
  await press("Low");
  expect([answers, sheets()]).toEqual([["medium", "low"], 0]);
});

test("an ask made while a menu is up takes its place, and the first is answered with nothing", async () => {
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  await press("Priority");
  await act(async () => void ask());
  await settle();
  expect([answers, sheets(), controls()]).toEqual([[null], 1, IN_A_SHEET]);
  await press("Low");
  expect(answers).toEqual([null, "low"]);
});

test("an action's menu says what can't be picked, and what it asks next is a sheet", async () => {
  const menu = () =>
    showActionSheet("Report", [
      { label: "Set priority", onPress: ask },
      { label: "Delete", sub: "Only its owner", disabled: true, destructive: true, onPress: () => {} },
    ]);
  await show(<Button variant="primary" label="More" onPress={menu} />);
  await press("More");
  expect(controls()).toEqual(["Set priority", "Delete, Only its owner (off)"]);
  await press("Set priority");
  expect([sheets(), controls()]).toEqual([1, IN_A_SHEET]);
});
