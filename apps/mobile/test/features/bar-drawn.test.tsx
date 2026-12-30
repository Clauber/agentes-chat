import { beforeEach, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { above } from "../chat";
import { animate, goTo, motion as preference, pressBack, styleOf } from "../native";
import { ADA_ID, controls, field, meWithRole, phone, press, seedState, settle, show, type, words } from "../render";

const { useAnimatedRef } = await import("react-native-reanimated");
const { TeamPeek } = await import("../../src/features/chats/TeamPeek");
const { BAR, barParts, barRoom } = await import("../../src/features/tabs/bar");
const { BottomBar } = await import("../../src/features/tabs/BottomBar");
const { createBarControl } = await import("../../src/features/tabs/control");
const { useBarMotion } = await import("../../src/features/tabs/use-bar-motion");
const { router } = await import("../../src/ui/navigation");
const { TabFoot } = await import("../../src/ui/tab-foot");
const { BarContext } = await import("../../src/features/tabs/control");
const { useBarCreate, useInFront } = await import("../../src/features/tabs/use-bar");
const { useDriveCreate } = await import("../../src/features/drive/useDriveCreate");
const { noteWorkspaceOnScreen } = await import("../../src/features/links/on-screen");
const { redirectSystemPath } = await import("../../app/+native-intent");

/** A list with plenty to read, from its top. */
const LONG = 3000;

beforeEach(() => {
  preference.less = false;
});

/** The bar over Conversas, as the tabs hold it, on a phone with this inset under it, and what a root keeps with it. */
async function overChats(root: ReactNode = null, inset = 34, given: Parameters<typeof show>[1] = {}) {
  const parts = barParts("ios", inset);
  const control = createBarControl();
  control.arrive("chats");
  const held: { motion?: ReturnType<typeof useBarMotion> } = {};
  function Foot() {
    held.motion = useBarMotion(control, parts, false);
    return (
      <BarContext.Provider value={control}>
        <TabFoot.Provider value={{ node: null, height: barRoom("ios", inset, parts), bar: held.motion.foot }}>
          {root}
          <BottomBar control={control} motion={held.motion} parts={parts} glass={false} chats={0} waiting={0} />
        </TabFoot.Provider>
      </BarContext.Provider>
    );
  }
  const shown = await show(<Foot />, given);
  return { ...shown, control, motion: held.motion as ReturnType<typeof useBarMotion> };
}

test("another workspace gives the four places back, wherever the list before it was read down to", async () => {
  const { control, motion } = await overChats();
  await act(async () => {
    for (const y of [40, 200]) {
      motion.foot.list.set({ y, end: LONG });
      animate();
    }
  });
  expect(motion.fold.get()).toBe(1);
  await act(async () => control.close());
  expect({ fold: motion.fold.get(), folded: control.get().folded }).toEqual({ fold: 0, folded: false });
});

test("a link to the place under the search shows that place; a screen opened from the search leaves it to come back to", async () => {
  const { control } = await overChats();
  await act(async () => control.open());
  await act(async () => router.push("/chat/geral"));
  expect(control.get().searching).toBe(true);
  await act(async () => router.navigate("/"));
  expect(control.get().searching).toBe(false);
});

test("so does a link from outside the app", async () => {
  const { control } = await overChats();
  noteWorkspaceOnScreen("org-1");
  const follow = async (path: string) => {
    await act(async () => control.open());
    await act(async () => {
      redirectSystemPath({ path, initial: false });
    });
    return control.get().searching;
  };
  try {
    expect(await follow("https://app.agentes.chat/org/org-1/home")).toBe(false);
    expect(await follow("agenteschat://activity")).toBe(false);
    expect(await follow("https://app.agentes.chat/org/org-1/c/geral")).toBe(true);
  } finally {
    noteWorkspaceOnScreen(null);
  }
});

test("two quick taps on a place take the one being left nowhere, and one drawn on the way is never in front", async () => {
  const { control } = await overChats();
  let tops = 0;
  control.onTop(() => {
    tops++;
  });
  await press("Drive");
  await press("Drive");
  expect(tops).toBe(0);
  await press("Agents");
  await act(async () => control.arrive("drive"));
  expect(control.get().tab).toBe("chats");
  await act(async () => control.arrive("agents"));
  expect(control.get().tab).toBe("agents");
  await press("Agents");
  expect(tops).toBe(1);
});

test("the team past the list's end comes up from the field's edge, over the places or on their line", async () => {
  /** The end of Conversas, pulled by nobody. */
  function End() {
    return <TeamPeek scroll={useAnimatedRef()} agents={ADA_ID} />;
  }
  const { motion } = await overChats(<End />, 0);
  /** How far over the screen's foot the bottom edge of what `el` is in stands, what moves it counted. */
  const over = (el: Element) => {
    let up = 0;
    for (const at of above(el)) {
      const { bottom = 0, transform = [] } = styleOf(at);
      up += bottom;
      for (const move of transform) up -= move.translateY ?? 0;
    }
    return up;
  };
  // Kept from a screen reader, and drawn before the bar: the first of what is.
  const team = document.querySelector("[data-unread]") as Element;
  const stand = () => ({ team: over(team), field: over(field("Search")) + BAR.field });
  const whole = stand();
  expect(whole.team).toBe(whole.field);
  await act(async () => {
    for (const y of [40, 200]) {
      motion.foot.list.set({ y, end: LONG });
      animate();
    }
  });
  const folded = stand();
  expect(folded.field).toBeLessThan(whole.field);
  expect(folded.team).toBe(folded.field);
});

test("the + opens what there is to start and who to talk to, in the field's own glass, and each goes to its own", async () => {
  const { control } = await overChats();
  await press("New");
  expect(controls()).toEqual(
    expect.arrayContaining([
      "Task",
      "Event",
      "Routine",
      "Channel",
      "Agent",
      "Document",
      "Spreadsheet",
      "Canvas",
      "Ada",
    ]),
  );
  await press("Channel");
  expect(phone.opened.at(-1)).toBe("/new-channel");
  expect(control.get().make).toBeNull();
  await press("New");
  await press("Ada");
  await settle(4);
  expect(phone.opened.at(-1)).toMatch(/^\/chat\//);
  expect(control.get().make).toBeNull();
});

test("a line is written in the bar's own glass, and whatever ends it from outside leaves its words for next time", async () => {
  const { control } = await overChats();
  const begin = async () => {
    await press("New");
    await press("Task");
    expect(control.get().make).toBe("write");
    return field(/needs to be done/).value;
  };
  expect(await begin()).toBe("");
  await type(/needs to be done/, "Order the shelves");
  // Android's back, a touch on what is seen under it, a link to a place.
  for (const out of [pressBack, control.leave, control.linked]) {
    await act(async () => void out());
    await settle();
    expect(control.get().make).toBeNull();
    expect(controls()).toContain("New");
    expect(await begin()).toBe("Order the shelves");
  }
});

test("nobody is offered what they may not start, and who to talk to is there all the same", async () => {
  const state = seedState();
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "create_channels");
  await overChats(null, 34, { state });
  await press("New");
  const offered = controls();
  expect(offered).toEqual(expect.arrayContaining(["Task", "Ada"]));
  for (const thing of ["Channel", "Agent"]) expect(offered).not.toContain(thing);
});

test("the × that was the +, what is seen under it and Android's back close it, and the search opens in its place", async () => {
  const { control } = await overChats();
  const closed = async (by: () => unknown) => {
    await press("New");
    expect(control.get().make).toBe("all");
    await act(async () => void (await by()));
    return control.get().make === null;
  };
  expect(await closed(() => press("Close"))).toBe(true);
  expect(await closed(pressBack)).toBe(true);
  expect(await closed(() => field("Person or agent").focus())).toBe(true);
  expect(control.get().searching).toBe(true);
});

test("the Drive's + offers its files, and one being made says so where it was pressed until it is there", async () => {
  function Files() {
    useBarCreate(useDriveCreate({ folderId: null, newFolder: () => {}, onSaved: () => {} }).create);
    return null;
  }
  const made = Promise.withResolvers<void>();
  const { control } = await overChats(<Files />, 34, {
    server: (api) => {
      const create = api.live.create;
      return Object.assign(api.live, {
        create: async (...sent: Parameters<typeof create>) => {
          await made.promise;
          return create(...sent);
        },
      });
    },
  });
  await press("Make a new file");
  expect(controls()).toEqual([
    "Document",
    "Spreadsheet",
    "Presentation",
    "Canvas",
    "New folder",
    "Upload file",
    "Close",
  ]);
  await press("Spreadsheet");
  expect(control.get().make).toBe("all");
  expect(document.querySelector('[aria-busy="true"]')?.getAttribute("aria-label")).toBe("Spreadsheet");
  await act(async () => made.resolve());
  await settle(4);
  expect(phone.opened.at(-1)).toMatchObject({ pathname: "/spreadsheet/[id]" });
  expect(control.get().make).toBeNull();
});

test("a screen over the tabs draws no place again behind it", async () => {
  const drawn = { chats: 0, drive: 0 };
  function Place({ tab }: { tab: "chats" | "drive" }) {
    const inFront = useInFront(tab);
    drawn[tab]++;
    return <p>{`${tab} ${inFront}`}</p>;
  }
  const { control } = await overChats(
    <>
      <Place tab="chats" />
      <Place tab="drive" />
    </>,
  );
  await settle();
  const before = { ...drawn };
  await act(async () => goTo({ focused: false }));
  await act(async () => goTo({ focused: true }));
  expect(drawn).toEqual(before);
  expect(words()).toContain("chats true");
  await act(async () => control.arrive("drive"));
  expect(words()).toMatch(/chats false.*drive true/s);
});
