import { expect, test } from "bun:test";
import { given, styleOf } from "./native";

// Before anything of the app loads: its kit asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { on, show } = await import("./render");
const { Button, FloatingChips, HoldButton, PageChip } = await import("../src/ui");
const { BUTTON_SIZES } = await import("../src/ui/Button");

test("a small button takes a finger's 48 dp on Android, held or pressed", async () => {
  await show(
    <>
      <Button label="Small" variant="primary" size="sm" onPress={() => {}} />
      <HoldButton label="Held" size="sm" onConfirm={() => {}} />
    </>,
  );
  const reach = on()
    .getAllByRole("button")
    .map((el) => given.get(el)?.hitSlop)
    .map(({ top, bottom }) => top + BUTTON_SIZES.sm.height + bottom);
  expect(reach).toEqual([48, 48]);
});

test("a chip over a drawing shows its shadow, one that is pressed too: without it it is words on the drawing", async () => {
  await show(
    <FloatingChips top={0}>
      <PageChip label="Read only" />
      <PageChip label="Ada is drawing" onPress={() => {}} />
    </FloatingChips>,
  );
  const shadow = (label: string) => {
    let el: Element | null = on().getByText(label);
    while (el && !styleOf(el).boxShadow) el = el.parentElement;
    for (let up = el?.parentElement; up; up = up.parentElement) if (styleOf(up).overflow === "hidden") return "cut";
    return el ? "whole" : "none";
  };
  expect(["Read only", "Ada is drawing"].map(shadow)).toEqual(["whole", "whole"]);
});
