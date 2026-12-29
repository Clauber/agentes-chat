import { expect, test } from "bun:test";
import { useState } from "react";
import { controls, press, settle, show, toPress, type, words } from "../render";

const { pickSeveral } = await import("../../src/features/shared/PickerSheet");
const { groupsMatching, pickedFirst, sectionsOf } = await import("../../src/features/shared/picker-sections");
const { inGroup } = await import("../../src/features/shared/pick-options");
const { SheetHostProvider, useSheet } = await import("../../src/features/shared/SheetHost");
const { Button, SheetTitle, Text } = await import("../../src/ui");

const NAMES = ["Ana", "Bia", "Caio", "Davi", "Eva", "Fábio", "Gil", "Hugo", "Ivo", "Júlia"];
const named = (names: string[]) => names.map((label) => ({ key: label, label }));
const picked = () =>
  NAMES.filter((name) => controls().includes(name) && toPress(name).getAttribute("aria-selected") === "true");

/** A button that asks who is in, among the first `count` of them. */
const ask = (count: number, values: string[], apply: (keys: string[]) => unknown) =>
  show(
    <Button
      variant="primary"
      label="Who"
      onPress={() => void pickSeveral({ title: "Who", options: named(NAMES.slice(0, count)), values, apply })}
    />,
  ).then(() => press("Who"));

test("each touch puts somebody in, the last one at the end, or takes them out, and closing it is all that is left", async () => {
  const told: string[][] = [];
  await ask(3, ["Bia"], (keys) => void told.push(keys));
  expect(picked()).toEqual(["Bia"]);
  await press("Ana");
  await press("Bia");
  await press("Bia");
  expect(told).toEqual([["Bia", "Ana"], ["Ana"], ["Ana", "Bia"]]);
  expect(picked()).toEqual(["Ana", "Bia"]);
  await press("Close");
  expect(controls()).toEqual(["Who"]);
});

test("a touch that is refused is taken back; with another one after it, what the last one says stands", async () => {
  const answers: PromiseWithResolvers<void>[] = [];
  const answer = async (at: number, how: "takes" | "refuses") => {
    if (how === "takes") answers[at]?.resolve();
    else answers[at]?.reject(new Error("No"));
    await settle();
  };
  await ask(3, ["Caio"], () => {
    const next = Promise.withResolvers<void>();
    answers.push(next);
    return next.promise;
  });
  await press("Ana");
  await answer(0, "refuses");
  expect(picked()).toEqual(["Caio"]);
  await press("Ana");
  await press("Bia");
  await answer(1, "refuses");
  expect(picked()).toEqual(["Ana", "Bia", "Caio"]);
  // Nothing was taken: it is as it was before the two.
  await answer(2, "refuses");
  expect(picked()).toEqual(["Caio"]);
  await press("Caio");
  await answer(3, "takes");
  await press("Bia");
  await answer(4, "refuses");
  expect(picked()).toEqual([]);
});

test("a long list opens with who is in, and its search finds anyone", async () => {
  const told: string[][] = [];
  await ask(NAMES.length, ["Hugo"], (keys) => void told.push(keys));
  expect(controls().filter((name) => NAMES.includes(name))).toEqual(["Hugo", ...NAMES.filter((n) => n !== "Hugo")]);
  await type("Search", "fabio");
  expect(controls().filter((name) => NAMES.includes(name))).toEqual(["Fábio"]);
  await press("Fábio");
  expect(told).toEqual([["Hugo", "Fábio"]]);
});

test("asked for inside a tray it is the tray's next page, and what was picked is there on the way back", async () => {
  function Invite() {
    const [who, setWho] = useState<string[]>([]);
    return (
      <>
        <SheetTitle title="Invite" />
        <Text variant="body">{`Going: ${who.join(", ")}`}</Text>
        <Button
          variant="primary"
          label="Who"
          onPress={() => void pickSeveral({ title: "Who", options: named(["Ana", "Bia"]), values: who, apply: setWho })}
        />
      </>
    );
  }
  function Page() {
    const sheet = useSheet();
    return <Button variant="primary" label="Invite" onPress={() => sheet.open(<Invite />)} />;
  }
  await show(
    <SheetHostProvider>
      <Page />
    </SheetHostProvider>,
  );
  await press("Invite");
  await press("Who");
  await press("Bia");
  await press("Ana");
  await press("Back");
  expect(words()).toContain("Going: Bia, Ana");
});

test("in a list of people and agents who is in leads their own group, and a search keeps each under its heading", () => {
  const groups = sectionsOf([...inGroup("People", named(["Ana", "Bia"])), ...inGroup("Agents", named(["Gil", "Ivo"]))]);
  const said = (list: typeof groups) => list.map((g) => [g.title, ...g.options.map((o) => o.label)]);
  expect(said(pickedFirst(groups, ["Ivo", "Bia"]))).toEqual([
    ["People", "Bia", "Ana"],
    ["Agents", "Ivo", "Gil"],
  ]);
  expect(said(groupsMatching(groups, "IVO"))).toEqual([["Agents", "Ivo"]]);
});
