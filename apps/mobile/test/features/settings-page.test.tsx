import { expect, test } from "bun:test";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { controls, field, meAsAdmin, phone, press, pressable, seedState, settle, show, type, words } from "../render";

const { WorkspaceScreen } = await import("../../src/features/settings/WorkspaceScreen");

/** The workspace's settings for who manages it, their search in one's hands. */
async function searching() {
  const state = seedState();
  meAsAdmin(state);
  await show(<WorkspaceScreen />, { state });
  expect(words()).toContain("AI and agents");
  await press("Search settings");
}

test("a setting is found from the page's foot, in the place of its rows, and opens: the person's own ones too", async () => {
  await searching();
  await type("Search settings", "audit");
  expect(words()).not.toContain("AI and agents");
  await press(/^Audit log/);
  await type("Search settings", "notifications");
  await press(/^Notifications/);
  expect(phone.opened).toEqual(["/settings/audit", "/me/notifications"]);
});

test("leaving the field keeps what was looked for, and taking it off brings the rows back", async () => {
  await searching();
  await type("Search settings", "audit");
  await act(async () => field("Search settings").blur());
  await settle(4);
  expect(pressable("Search settings, audit")).not.toBeNull();
  await press("Clear search");
  expect(controls()).toContain("Search settings");
  expect(words()).toContain("AI and agents");
});
