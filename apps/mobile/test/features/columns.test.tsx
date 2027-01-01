import { afterEach, describe, expect, test } from "bun:test";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { fakeDashboardsOf } from "../../../web/test/fake-api";
import { drag } from "../chat";
import { AtFoot } from "../foot";
import { busy, motion, now, resizeWindow, spokenActions, styleOf } from "../native";
import {
  ADA_ID,
  ENG_ID,
  type FakeState,
  field,
  on,
  phone,
  press,
  pressable,
  Stacked,
  seedState,
  show,
  swipeBack,
  type,
  words,
} from "../render";
import { notification } from "./fixtures";

const { useFocusEffect } = await import("expo-router/react-navigation");
const { useLocalSearchParams, useNavigation } = await import("expo-router");
const { Columns } = await import("../../src/features/columns/Columns");
const { PlacesSeat } = await import("../../src/features/columns/Ground");
const { columns } = await import("../../src/features/columns/store");
const { useUnsavedGuard } = await import("../../src/features/settings/parts");
const { PushedHeader } = await import("../../src/features/shared/parts");
const { useBarRun, useContentWidth } = await import("../../src/ui/area");
const { Button } = await import("../../src/ui/Button");
const { Text } = await import("../../src/ui/Text");
const { TextField } = await import("../../src/ui/TextField");
const { closeToHome, router } = await import("../../src/ui/navigation");

/** The iPhone Duo open: on its side both fit always, upright the place has the whole window until something is opened. */
const SIDE = 951;
const UPRIGHT = 669;
/** And closed: a phone. */
const CLOSED = 466;

/** What the places heard of being in sight or not, in order. */
let heard: string[] = [];
function Places() {
  useFocusEffect(
    useCallback(() => {
      heard.push("in sight");
      return () => void heard.push("gone");
    }, []),
  );
  return (
    <>
      <Text>{`The places: ${useContentWidth()}.`}</Text>
      <Text>{`The bar: ${useBarRun().to}.`}</Text>
      {["Eng", "Design"].map((name) => (
        <Button key={name} variant="secondary" label={`Open ${name}`} onPress={() => router.push(`/chat/${name}`)} />
      ))}
      <Button variant="secondary" label="Read what Ada asks" onPress={() => router.push("/approval/a1")} />
      <Button variant="secondary" label="Write a note" onPress={() => router.push("/note")} />
      <Button variant="secondary" label="Look at the photo" onPress={() => router.push("/images?ids=p1")} />
    </>
  );
}

/** Every width the page was laid out at, in order. */
let laid: number[] = [];
function Chat() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const files = () => router.push("/files");
  const width = useContentWidth();
  useLayoutEffect(() => void laid.push(width), [width]);
  return (
    <>
      <PushedHeader
        title={channelId}
        actions={[{ icon: "drive", sf: "folder", label: `Files of ${channelId}`, onPress: files }]}
      />
      <Text>{`The page: ${width}.`}</Text>
      <Button variant="secondary" label={`See the files of ${channelId}`} onPress={files} />
    </>
  );
}

function Files() {
  return (
    <>
      <PushedHeader title="Files" />
      <Button variant="secondary" label="Upload" onPress={() => {}} />
      <Button variant="secondary" label="Open the folder" onPress={() => router.push("/folder/f1")} />
    </>
  );
}

/** A page that asks before it goes, once something was written in it. */
function Note() {
  const [note, setNote] = useState("");
  useUnsavedGuard(note !== "");
  return (
    <>
      <PushedHeader title="Note" />
      <Text>{`The page: ${useContentWidth()}.`}</Text>
      <TextField label="Note" value={note} onChangeText={setNote} />
      <Button variant="secondary" label="See the files of the note" onPress={() => router.push("/files")} />
    </>
  );
}

/** What of a photo waits for it to have come in. */
type Arrives = { addListener: (event: "transitionEnd", hear: () => void) => () => void };
function Photo() {
  const [near, setNear] = useState(false);
  const [isIn, setIn] = useState(false);
  const navigation = useNavigation() as unknown as Arrives;
  useEffect(() => navigation.addListener("transitionEnd", () => setIn(true)), [navigation]);
  return (
    <>
      <Text>{`The photo, ${near ? "near" : "whole"}.`}</Text>
      {isIn ? <Text>Its comments.</Text> : null}
      <Button variant="secondary" label="Look closer" onPress={() => setNear(true)} />
      <Button variant="secondary" label="Talk about it" onPress={() => router.push("/chat/Photo")} />
    </>
  );
}

const alone = { isFocused: () => true, addListener: () => () => {} };

const SCREENS = {
  "/chat/[channelId]": Chat,
  "/files": Files,
  "/folder/[id]": Files,
  "/widget/[id]": Files,
  "/note": Note,
  "/images": Photo,
};

async function open(
  width: number,
  places = <Places />,
  state: FakeState = seedState(),
  server?: NonNullable<Parameters<typeof show>[1]>["server"],
) {
  heard = [];
  laid = [];
  await show(
    <Stacked
      first={<PlacesSeat navigation={alone}>{places}</PlacesSeat>}
      screens={SCREENS}
      layout={(stack) => <Columns {...stack} />}
    />,
    { state, width, height: width === UPRIGHT ? 951 : 669, ...(server ? { server } : {}) },
  );
}
/** The conversation the page shows; null with nothing open, or something over it. */
const page = () =>
  pressable(/^See the files of /)
    ?.getAttribute("aria-label")
    ?.split(" ")
    .at(-1) ?? null;
/** The list may be touched. */
const list = () => pressable("Open Eng") !== null;
const divider = () => on().queryByRole("slider", { name: "List width" });
const ground = () => words().includes("What you open shows up here.");
/** How wide each has its part of the window, and the list's bar for what stands in it. */
const wide = (what: "places" | "bar" | "page") => Number(new RegExp(`The ${what}: (\\d+)`).exec(words())?.[1]);
/** The divider tapped, or under a finger that goes so far to the right and lets go, or told by a screen reader. */
const tap = () => press(divider() as HTMLElement);
const pull = async (by: number) => {
  const held = await drag(divider() as HTMLElement, by);
  await held?.lift();
};
const say = (action: string) => act(async () => spokenActions.get(divider() as HTMLElement)?.run(action));
/** The photo in front, as near as the person went; null: it isn't there, or something is over it. */
const photo = () => (pressable("Look closer") ? /The photo, (\w+)/.exec(words())?.[1] : null);
/** Where the page starts in the window, or the photo: what each thing around it is moved by. */
function starts(what: "page: " | "photo" = "page: ") {
  let x = 0;
  const words = on().getByText(new RegExp(`^The ${what}`));
  for (let at = words.parentElement; at; at = at.parentElement) x += styleOf(at).left ?? 0;
  return x;
}

afterEach(() => {
  motion.less = true;
});

describe("a large window in columns (ADR 0212)", () => {
  for (const [way, width] of [
    ["upright", UPRIGHT],
    ["on its side", SIDE],
  ] as const)
    test(`${way}, what is opened comes beside the list, with a divider only while it is open`, async () => {
      await open(width);
      expect(divider()).toBeNull();
      // Where both always fit, the page's side says what it is for. Else the places have it all meanwhile.
      expect(ground()).toBe(width === SIDE);
      if (width === UPRIGHT) expect(wide("places")).toBe(UPRIGHT);
      await press("Open Eng");
      expect(page()).toBe("Eng");
      expect(list()).toBe(true);
      expect(wide("places") + wide("page")).toBe(width);
      expect(divider()).not.toBeNull();
      await swipeBack();
      expect(page()).toBeNull();
      expect(list()).toBe(true);
      expect(divider()).toBeNull();
    });

  test("what is picked in the list takes the page's place, and what stood over that page goes with it", async () => {
    await open(SIDE);
    await press("Open Eng");
    await press("Open Design");
    expect(page()).toBe("Design");
    await press("See the files of Design");
    expect(pressable("Upload")).not.toBeNull();
    await press("Open Eng");
    expect(page()).toBe("Eng");
    // Nothing is left under it: going back closes the page.
    await swipeBack();
    expect(page()).toBeNull();
    expect(divider()).toBeNull();
  });

  test("a sheet asked for in the list comes over the page, which stays under it", async () => {
    await open(SIDE);
    await press("Open Eng");
    await press("Read what Ada asks");
    expect(phone.opened.at(-1)).toBe("/approval/a1");
    expect(page()).toBe("Eng");
  });

  test("the page's own button opens over the page, though the last touch was in the list", async () => {
    await open(SIDE);
    await press("Open Eng");
    await press("Files of Eng");
    expect(pressable("Upload")).not.toBeNull();
    await swipeBack();
    expect(page()).toBe("Eng");
  });

  test("a tap on the divider puts the list away, for the next page too, and brings it back", async () => {
    await open(UPRIGHT);
    await press("Open Eng");
    await tap();
    expect(list()).toBe(false);
    expect(wide("page")).toBe(UPRIGHT);
    await press("See the files of Eng");
    await swipeBack();
    expect(list()).toBe(false);
    await swipeBack();
    // With nothing open the place is there whole.
    expect(list()).toBe(true);
    await press("Open Design");
    expect(list()).toBe(false);
    await tap();
    expect(list()).toBe(true);
    expect(page()).toBe("Design");
  });

  test("put away and called back, the page is laid out again once each way, never as it will be there and back", async () => {
    motion.less = false;
    await open(SIDE);
    await press("Open Eng");
    const beside = wide("page");
    const moved = async () => {
      laid = [];
      const arrives = busy();
      await tap();
      const onItsWay = [...laid];
      await act(async () => arrives());
      return { onItsWay, in: laid };
    };
    // The list away, it has its new width at once. The list back, once it is there.
    expect(await moved()).toEqual({ onItsWay: [SIDE], in: [SIDE] });
    expect(await moved()).toEqual({ onItsWay: [], in: [beside] });
  });

  test("dragged, the divider gives the list its width, puts it away past its least and closes the page at the far side", async () => {
    await open(SIDE);
    await press("Open Eng");
    const was = wide("places");
    await pull(40);
    const given = wide("places");
    expect(given - was).toBeGreaterThan(30);
    expect(wide("page")).toBe(SIDE - given);
    await pull(-was);
    expect(list()).toBe(false);
    await tap();
    expect(wide("places")).toBe(given);
    await pull(480);
    expect(page()).toBeNull();
    expect(list()).toBe(true);
    await press("Open Design");
    expect(wide("places")).toBe(given);
  });

  for (const [when, width] of [
    ["before", SIDE],
    ["while", SIDE],
    ["before", UPRIGHT],
  ] as const)
    test(`written in ${when} the divider is taken, ${width} wide, a page let go of where it closes is in its place and asks`, async () => {
      await open(width);
      await press("Write a note");
      const stand = () => ({ page: wide("page"), places: wide("places"), at: starts(), kept: columns.get().lists });
      const was = stand();
      const write = () => type("Note", "Ship on Friday");
      if (when === "before") await write();
      const held = await drag(divider() as HTMLElement, width / 2);
      if (when === "while") await write();
      await held?.lift();
      expect(stand()).toEqual(was);
      await press("Cancel");
      expect(field("Note").value).toBe("Ship on Friday");
      await pull(width / 2);
      await press("Discard");
      expect(on().queryByText(/^The page: /)).toBeNull();
      expect(divider()).toBeNull();
      expect(list()).toBe(true);
    });

  test("what is picked in the list while something under the page isn't saved asks once, then is the only page", async () => {
    await open(SIDE);
    await press("Write a note");
    await type("Note", "Ship on Friday");
    await press("See the files of the note");
    await press("Open Eng");
    await press("Cancel");
    expect(pressable("Upload")).not.toBeNull();
    expect(page()).toBeNull();
    await press("Open Design");
    await press("Discard");
    expect(page()).toBe("Design");
    await swipeBack();
    expect(divider()).toBeNull();
  });

  test("going back step by step ends at the first page, though the last touch was in the list", async () => {
    await open(SIDE);
    await press("Open Eng");
    await press("See the files of Eng");
    await press("Open the folder");
    await act(async () => columns.touched("list"));
    await swipeBack();
    await swipeBack();
    expect(page()).toBe("Eng");
  });

  for (const [over, width] of [
    ["the page and the list", SIDE],
    ["the places alone", UPRIGHT],
  ] as const)
    test(`a photo fills the window over ${over}, which stay as they were under it`, async () => {
      await open(width);
      if (width === SIDE) await press("Open Eng");
      const under = () => ({ page: wide("page"), places: wide("places"), line: divider() !== null });
      const was = under();
      laid = [];
      await press("Look at the photo");
      expect(photo()).toBe("whole");
      expect(starts("photo")).toBe(0);
      expect(words()).toContain("Its comments.");
      // Seen no more, and out of a finger's and a screen reader's reach.
      expect(list()).toBe(false);
      for (const text of on().getAllByText(/^The (page|places): /))
        expect(text.closest("[data-unread]")).not.toBeNull();
      await swipeBack();
      expect(photo()).toBeNull();
      expect(list()).toBe(true);
      expect(under()).toEqual(was);
      expect(laid).toEqual([]);
    });

  test("a photo over a page being written in puts the keyboard away", async () => {
    await open(SIDE);
    await press("Write a note");
    now.keyboard = true;
    await press("Look at the photo");
    expect(photo()).toBe("whole");
    expect(now.keyboard).toBe(false);
  });

  test("what a photo opens comes beside the list, and going back finds the photo as it was left", async () => {
    await open(UPRIGHT);
    await press("Look at the photo");
    await press("Look closer");
    await press("Talk about it");
    expect(page()).toBe("Photo");
    expect(photo()).toBeNull();
    expect(list()).toBe(true);
    expect(wide("places") + wide("page")).toBe(UPRIGHT);
    await swipeBack();
    expect(photo()).toBe("near");
    await swipeBack();
    expect(list()).toBe(true);
    expect(wide("places")).toBe(UPRIGHT);
  });

  test("what is picked in the list closes the page and the photo it was opened from", async () => {
    await open(SIDE);
    await press("Look at the photo");
    await press("Talk about it");
    await press("Open Design");
    expect(page()).toBe("Design");
    await swipeBack();
    expect(photo()).toBeNull();
    expect(page()).toBeNull();
    expect(list()).toBe(true);
  });

  for (const [does, from, to] of [
    ["opens", CLOSED, UPRIGHT],
    ["closes", UPRIGHT, CLOSED],
  ] as const)
    test(`as the device ${does}, a photo fills the window as it was left`, async () => {
      await open(from);
      await press("Look at the photo");
      await press("Look closer");
      await act(async () => resizeWindow(to));
      expect(photo()).toBe("near");
      expect(starts("photo")).toBe(0);
      await swipeBack();
      expect(photo()).toBeNull();
      expect(list()).toBe(true);
    });

  test("what opens as all the rest closes, a notification of another workspace, comes over the places", async () => {
    await open(SIDE);
    await press("Open Eng");
    await act(async () => {
      closeToHome();
      columns.touched("list");
      router.push("/chat/Design");
    });
    expect(page()).toBe("Design");
    await swipeBack();
    expect(list()).toBe(true);
    expect(divider()).toBeNull();
  });

  test("a widget pressed on the home's strip takes the page's place, as a row does", async () => {
    const { HomeWidgets } = await import("../../src/features/chats/HomeWidgets");
    await open(SIDE, <HomeWidgets collapsed={false} onToggle={() => {}} />, seedState(), (api) => {
      const boards = fakeDashboardsOf.get(api);
      if (!boards) return;
      boards.addBoard({ id: "sales", title: "Sales" });
      boards.homeDashboardId = "sales";
      const spec = { kind: "kpi", value: 12 } as never;
      boards.addWidget("sales", { id: "sold", title: "Sold today", agentId: ADA_ID, spec });
    });
    await press(/Sold today/);
    expect(phone.opened).toEqual(["/widget/sold"]);
    expect(divider()).not.toBeNull();
  });

  test("what stands in the list's bar fits at its narrowest while a finger has the divider", async () => {
    await open(SIDE);
    await press("Open Eng");
    const was = { places: wide("places"), bar: wide("bar") };
    expect(was.bar).toBeLessThan(was.places);
    const held = await drag(divider() as HTMLElement, -60);
    expect(wide("bar")).toBeLessThan(was.places - 60);
    await held?.lift();
    // Let go of, the bar has the room of the width it was given.
    expect(wide("places") - wide("bar")).toBeLessThan(40);
  });

  for (const when of ["once", "before"] as const)
    test(`as a page goes ${when} it was in, what stands in the list's bar has its whole room back only once the list is whole`, async () => {
      motion.less = false;
      await open(UPRIGHT);
      const comesIn = busy();
      await press("Open Eng");
      if (when === "once") await act(async () => comesIn());
      const column = wide("bar");
      expect(column).toBeLessThan(wide("places"));
      const arrives = when === "once" ? busy() : comesIn;
      await act(async () => columns.leaves(columns.get().page?.key ?? "", true));
      const onItsWay = { places: wide("places"), bar: wide("bar") };
      await act(async () => arrives());
      expect(onItsWay).toEqual({ places: UPRIGHT, bar: column });
      expect(wide("bar")).toBeGreaterThan(UPRIGHT / 2);
    });

  test("a screen reader makes the list wider and narrower, and puts it away past its least", async () => {
    await open(SIDE);
    await press("Open Eng");
    const was = wide("places");
    await say("increment");
    expect(wide("places")).toBeGreaterThan(was);
    for (let steps = 0; steps < 12 && list(); steps++) await say("decrement");
    expect(list()).toBe(false);
    await say("increment");
    expect(list()).toBe(true);
  });

  test("what the + offers in the list is over once the person goes on with the page", async () => {
    const offers = () => pressable("Task") !== null;
    await open(
      SIDE,
      <>
        <Places />
        <AtFoot />
      </>,
    );
    await press("Open Eng");
    await press("New");
    expect(offers()).toBe(true);
    await press("See the files of Eng");
    expect(offers()).toBe(false);
  });

  test("the places go on hearing that they are in sight while the page beside them is open", async () => {
    await open(SIDE);
    await press("Open Eng");
    expect(heard).toEqual(["in sight"]);
    await tap();
    expect(heard).toEqual(["in sight", "gone"]);
    await tap();
    expect(heard).toEqual(["in sight", "gone", "in sight"]);
  });

  /** What the list shows as open beside it. */
  const marked = () =>
    on()
      .getAllByRole("button")
      .filter((row) => row.getAttribute("aria-selected") === "true")
      .map((row) => row.getAttribute("aria-label"));

  test("of the Drive's folders, the one open beside them is marked", async () => {
    const { FolderCards } = await import("../../src/features/drive/FolderCards");
    const folders = ["Campaigns", "Photos"].map((name) => ({
      id: name,
      name,
      parentId: null,
      createdBy: { type: "person" as const, id: "u-joao" },
      createdAt: "2026-10-01T12:00:00.000Z",
      updatedAt: "2026-10-01T12:00:00.000Z",
    }));
    await open(SIDE, <FolderCards folders={folders} onHold={() => {}} />);
    expect(marked()).toEqual([]);
    await press("Photos");
    expect(pressable("Upload")).not.toBeNull();
    expect(marked()).toEqual(["Photos"]);
  });

  test("of two notices about one conversation, only the one opened is marked in the inbox beside it", async () => {
    const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
    const state = seedState();
    const source = { channelId: ENG_ID };
    const actors = [{ type: "user" as const, id: "u-joao" }];
    state.notifications = ["First", "Second"].map((text) =>
      notification({ id: text, source, actors, latest: { text } }),
    );
    await open(SIDE, <ActivityScreen />, state);
    expect(marked()).toEqual([]);
    await press(/Second/);
    expect(page()).toBe(ENG_ID);
    expect(marked()).toEqual([expect.stringContaining("Second")]);
  });
});
