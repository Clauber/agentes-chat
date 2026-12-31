import { expect, test } from "bun:test";
import { useState } from "react";
import { act } from "../../../packages/ui/node_modules/@testing-library/react";
import { given, motion } from "./native";
import { on, press, pressable, show } from "./render";

const { Button } = await import("../src/ui/Button");
const { Dock } = await import("../src/ui/Dock");

motion.less = false;

/** A page whose glass offers one thing to do, or nothing, as one says. */
async function open(at: boolean) {
  function Page() {
    const [offers, setOffers] = useState(at);
    const edit = {
      key: "edit",
      height: 48,
      content: <Button variant="ghost" label="Edit a copy" onPress={() => {}} />,
    };
    return (
      <>
        <Button variant="ghost" label="Choose a cell" onPress={() => setOffers((was) => !was)} />
        <Dock shape={offers ? edit : null} />
      </>
    );
  }
  await show(<Page />);
}
/** The glass on screen: what the system was asked for as it was first drawn, and now. */
const glass = () => {
  const at = [...document.querySelectorAll("*")].map((el) => given.get(el)).find((p) => p?.glassEffectStyle);
  const asked = (style: unknown) => (typeof style === "string" ? style : (style as { style: string }).style);
  return at ? { first: asked(at.first), now: asked(at.glassEffectStyle) } : null;
};

test("a page opens with its glass in place, and what it offers later rises into it", async () => {
  await open(true);
  expect(glass()).toEqual({ first: "regular", now: "regular" });

  await open(false);
  expect(glass()).toBeNull();
  await press("Choose a cell");
  expect(glass()).toEqual({ first: "none", now: "regular" });
  expect(pressable("Edit a copy")).not.toBeNull();
});

test("once there is nothing to do there the glass leaves, and hears no finger on its way", async () => {
  await open(true);
  await press("Choose a cell");
  expect(glass()).toEqual({ first: "regular", now: "none" });
  expect(pressable("Edit a copy")).toBeNull();
  await act(async () => void (await new Promise((done) => setTimeout(done, 200))));
  expect(glass()).toBeNull();
  expect(on().queryByText("Edit a copy")).toBeNull();
});
