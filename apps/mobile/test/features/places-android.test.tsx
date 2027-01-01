import { expect, test } from "bun:test";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { goesBack, styleOf } from "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { asked, controls, ENG_ID, ORG_ID, on, phone, press, show, toPress } = await import("../render");
const { useSharedValue } = await import("react-native-reanimated");
const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { AgentsScreen } = await import("../../src/features/agents/AgentsScreen");
const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { ChoiceTitle } = await import("../../src/features/menu/ChoiceTitle");

/** The word over the list that is on. */
const chosen = () => on().getByRole("tab", { selected: true }).textContent;

test("Android's back gives the whole inbox back before it leaves the place", async () => {
  await show(<ActivityScreen />, { params: { filter: "mentions" } });
  await act(async () => goesBack());
  expect(phone.params).toEqual({ filter: "all" });
});

test("in Agentes it first ends the choice of several, then gives the whole team back", async () => {
  await show(<AgentsScreen />);
  await press("Free");
  await press("Show agents");
  await press("Select");
  expect(controls()).toContain("Cancel");
  await act(async () => goesBack());
  expect([controls().includes("Cancel"), chosen()]).toEqual([false, "Free"]);
  await act(async () => goesBack());
  expect(chosen()).toBe("All");
});

/** Ten archived agents picked to come back, in German: the longest word that ends the bar. */
function Picked() {
  return <ChoiceTitle y={useSharedValue(0)} title="10 ausgewählt" action="Wiederherstellen" onClose={() => {}} />;
}

test("the count of what is picked is whole beside the longest word that ends the bar, and clear of it", async () => {
  await show(<Picked />, { width: 360 });
  const { marginLeft, maxWidth } = styleOf(toPress("Cancel").parentElement as HTMLElement);
  const ends = 16 + Number(marginLeft) + Number(maxWidth);
  // Read off the emulator: the word is 104 wide and ends 16 from the side, the count starts at 52 and is 160 wide.
  expect(ends).toBeLessThanOrEqual(360 - 16 - 104 - 12);
  expect(ends - 52).toBeGreaterThanOrEqual(160);
});

test("a conversation held opens what is done with it at the finger", async () => {
  const { state } = await show(<ChatsScreen />);
  await press(/^#?eng/, { hold: 500 });
  expect(controls()).toEqual(["Add to favorites", "Mute", "Members", "Move to section", "Duplicate channel"]);
  await press(/^Mute/);
  expect(asked(state, "reads.mute")).toEqual([[ORG_ID, ENG_ID, true]]);
});
