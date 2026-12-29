import { expect, test } from "bun:test";
import { act, fireEvent } from "../../../../packages/ui/node_modules/@testing-library/react";
import { goTo, leaveMenu, now, tell } from "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { controls, on, press, settle, show } = await import("../render");
const { pickOne } = await import("../../src/features/shared/PickerSheet");
const { Button } = await import("../../src/ui");

const options = ["Low", "High"].map((label) => ({ key: label.toLowerCase(), label }));

test("on Android too a few short choices open as the system's menu, over the app's root", async () => {
  const answers: (string | null)[] = [];
  const ask = async () => void answers.push(await pickOne({ title: "Priority", value: "high", options }));
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  await press("Priority");
  expect(controls()).toEqual(["Low", "High"]);
  expect(on().getByRole("menuitemradio", { checked: true }).textContent).toBe("High");
  await press("Low");
  await press("Priority");
  await act(async () => leaveMenu());
  await settle();
  expect([answers, controls()]).toEqual([["low", null], ["Priority"]]);
});

// The phone puts on its screen what a task of the app's drew once the task is over.
test("a pick is done after the task that closes the menu, which leaves however long the pick takes", async () => {
  const answers: (string | null)[] = [];
  const ask = async () => void answers.push(await pickOne({ title: "Priority", options }));
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  await press("Priority");
  let inTheTask = -1;
  await act(async () => {
    fireEvent.click(on().getByText("High"));
    for (let turn = 0; turn < 50; turn++) await null;
    inTheTask = answers.length;
  });
  await settle();
  expect([inTheTask, answers]).toEqual([0, ["high"]]);
});

test("one opened while somebody writes leaves the keyboard up, and goes when it does", async () => {
  const answers: (string | null)[] = [];
  const ask = async () => void answers.push(await pickOne({ title: "Priority", options }));
  await show(<Button variant="primary" label="Priority" onPress={ask} />);
  goTo({ keyboard: true });
  await press("Priority");
  await press("Low");
  expect([answers, now.keyboard]).toEqual([["low"], true]);
  // The way back is the keyboard's first.
  await press("Priority");
  await act(async () => tell("keyboardDidHide"));
  await settle();
  expect([answers, controls()]).toEqual([["low", null], ["Priority"]]);
});

test("a screen reader is taken into the menu, whatever the keyboard does", async () => {
  await show(
    <Button variant="primary" label="Priority" onPress={() => void pickOne({ title: "Priority", options })} />,
  );
  await act(async () => tell("screenReaderChanged", true));
  goTo({ keyboard: true });
  await press("Priority");
  expect([controls(), now.keyboard]).toEqual([["Low", "High"], false]);
  await press("High");
  await act(async () => tell("screenReaderChanged", false));
});
