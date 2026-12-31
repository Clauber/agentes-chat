import { expect, test } from "bun:test";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { goesBack } from "../native";

// Before anything of the app loads: some of it asks once which phone it is on.
const { Platform } = await import("react-native");
Object.assign(Platform, { OS: "android" });
const { asked, controls, ENG_ID, ORG_ID, on, phone, press, show } = await import("../render");
const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { AgentsScreen } = await import("../../src/features/agents/AgentsScreen");
const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");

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

test("a conversation held opens what is done with it at the finger", async () => {
  const { state } = await show(<ChatsScreen />);
  await press(/^#?eng/, { hold: 500 });
  expect(controls()).toEqual(["Add to favorites", "Mute", "Members", "Move to section", "Duplicate channel"]);
  await press(/^Mute/);
  expect(asked(state, "reads.mute")).toEqual([[ORG_ID, ENG_ID, true]]);
});
