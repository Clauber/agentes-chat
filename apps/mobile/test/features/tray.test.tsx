import { describe, expect, test } from "bun:test";
import { useEffect, useState } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { flickDown } from "../native";
import { controls, field, on, press, settle, show, type } from "../render";

const { pickOne, showActionSheet } = await import("../../src/features/shared/PickerSheet");
const { SheetHostProvider, useSheet } = await import("../../src/features/shared/SheetHost");
const { useUnsavedGuard } = await import("../../src/features/settings/parts");
const { Button, SearchField, Sheet, SheetFoot, SheetTitle, TextField, useSheetWay } = await import("../../src/ui");
const { createTray } = await import("../../src/ui/tray");

const sheets = () => on().queryAllByRole("dialog").length;

/** What was answered to each choice asked for. */
let answers: (string | null)[] = [];

const PLACES = [
  { key: "reports", label: "Reports" },
  { key: "contracts", label: "Contracts" },
];

/** A form in a sheet, from which a choice, a menu of actions and a page of its own open. */
function Form() {
  const [name, setName] = useState("");
  const { push } = useSheetWay();
  const where = async () =>
    void answers.push(await pickOne({ title: "Where does it go?", question: true, options: PLACES }));
  return (
    <>
      <SheetTitle title="New file" />
      <TextField label="Name" value={name} onChangeText={setName} />
      <Button variant="primary" label="Folder" onPress={where} />
      <Button
        variant="primary"
        label="More"
        onPress={() => showActionSheet("More", [{ label: "Move to", onPress: where }])}
      />
      <Button variant="primary" label="Help" onPress={() => push?.(<SheetTitle title="Help" />)} />
      <Button variant="primary" label="Who sees it" onPress={() => push?.(<Who />)} />
      <SheetFoot>
        <Button variant="primary" label="Create" onPress={() => {}} />
      </SheetFoot>
    </>
  );
}

/** Who sees it: a choice kept only once it is saved. */
function Who() {
  const [everyone, setEveryone] = useState(false);
  useUnsavedGuard(everyone);
  return (
    <>
      <SheetTitle title="Who sees it" />
      <Button variant="primary" label="Everyone" onPress={() => setEveryone(true)} />
    </>
  );
}

function Screen() {
  const [open, setOpen] = useState(true);
  return (
    <Sheet open={open} onClose={() => setOpen(false)}>
      <Form />
    </Sheet>
  );
}

/** The same form in the one sheet a screen opens from anywhere in it. */
function Opened() {
  const { open } = useSheet();
  useEffect(() => open(<Form />), [open]);
  return null;
}
const hosted = (
  <SheetHostProvider>
    <Opened />
  </SheetHostProvider>
);

const FORM = ["Close", "Folder", "More", "Help", "Who sees it", "Create"];

describe("what opens from inside a sheet is its next page", () => {
  test("a choice comes in its place, is answered once, and gives the page back with what was typed in it", async () => {
    answers = [];
    await show(<Screen />);
    await type("Name", "Costs");
    expect(controls()).toEqual(FORM);
    await press("Folder");
    expect([sheets(), controls()]).toEqual([1, ["Back", "Close", "Reports", "Contracts"]]);
    await press("Back");
    expect([answers, controls()]).toEqual([[null], FORM]);
    await press("Folder");
    await press("Contracts");
    expect([answers, controls()]).toEqual([[null, "contracts"], FORM]);
    expect(field("Name").value).toBe("Costs");
  });

  test("closed on the choice, the whole sheet goes and nothing was chosen", async () => {
    answers = [];
    await show(<Screen />);
    await press("Folder");
    await press("Close");
    expect([sheets(), answers]).toEqual([0, [null]]);
  });

  test("a menu opens over the sheet from what was pressed, and what its action asks next is the sheet's next page", async () => {
    answers = [];
    await show(<Screen />);
    await press("More");
    expect([sheets(), controls()]).toEqual([1, ["Move to"]]);
    await press("Move to");
    expect(controls()).toEqual(["Back", "Close", "Reports", "Contracts"]);
    await press("Back");
    expect([answers, controls()]).toEqual([[null], FORM]);
  });

  const flick = async () => {
    await act(async () => flickDown());
    await settle();
  };
  test.each([
    ["its ‹", () => press("Back"), FORM, <Screen key="own" />],
    ["the ×", () => press("Close"), [], <Screen key="own" />],
    ["a flick down", flick, [], <Screen key="own" />],
    ["the × of a screen's sheet", () => press("Close"), [], hosted],
    ["a flick down of a screen's sheet", flick, [], hosted],
  ])("with something not saved, %s asks first, and takes the page only when told to", async (_, go, after, ui) => {
    await show(ui);
    await press("Who sees it");
    await press("Everyone");
    await go();
    expect(controls()).toEqual(["Cancel", "Discard"]);
    await press("Cancel");
    expect(controls()).toEqual(["Back", "Close", "Everyone"]);
    await go();
    await press("Discard");
    expect(controls()).toEqual(after);
  });

  test("a page with no buttons at its foot doesn't keep the ones of the page before", async () => {
    await show(<Screen />);
    await press("Help");
    expect(controls()).toEqual(["Back", "Close"]);
    await press("Back");
    expect(controls()).toEqual(FORM);
  });
});

test("a search keeps what is typed while its owner is late to take it, and takes the owner's own words", async () => {
  let answer = () => {};
  let clear = () => {};
  function Late() {
    const [query, setQuery] = useState("");
    clear = () => setQuery("");
    return (
      <SearchField
        accessibilityLabel="Find"
        value={query}
        onChangeText={(next) => {
          answer = () => setQuery(next);
        }}
      />
    );
  }
  await show(<Late />);
  await type("Find", "co");
  await act(async () => answer());
  await type("Find", "cos");
  expect(field("Find").value).toBe("cos");
  await act(async () => answer());
  expect(field("Find").value).toBe("cos");
  await act(async () => clear());
  expect(field("Find").value).toBe("");
});

describe("beside the clock a closed iPhone Duo keeps down its side", () => {
  /** Where the top of a sheet stands as it opens, and each place it goes to next: whether it keeps clear of that side. */
  const goes = (...tops: number[]) => {
    const tray = createTray();
    const clear = tops.map((top) => {
      tray.stands(top);
      return tray.tall();
    });
    return { tray, clear };
  };

  test("a sheet as tall as the window keeps clear from the moment it opens, a short one never", () => {
    expect(goes(8).clear).toEqual([true]);
    expect(goes(420).clear).toEqual([false]);
    expect(goes(190).clear).toEqual([false]);
  });

  test("one the keyboard lifts beside it stays clear as the keyboard goes, and starts over once closed", () => {
    const { tray, clear } = goes(420, 60, 420);
    expect(clear).toEqual([false, true, true]);
    tray.clear();
    expect(tray.tall()).toBe(false);
  });

  test("a sheet the system hasn't laid out yet is no tall one", () => {
    expect(goes(0, 420).clear).toEqual([false, false]);
  });
});
