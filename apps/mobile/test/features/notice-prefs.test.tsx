import { expect, test } from "bun:test";
import { ATLAS_ID, asked, ORG_ID, press, pressable, seedState, show, words } from "../render";

const { NotificationsPage } = await import("../../src/features/me/PreferencePages");

/** Notificações: how much notifies in one choice, over each kind's own switch (ADR 0071 §8). */

test("a level is asked of the server whole, and a kind changed after it reads as my own mix", async () => {
  const state = seedState();
  await show(<NotificationsPage />, { state });
  await press(/^People, Mentions/);
  expect(asked(state, "notifications.setPrefLevel").at(-1)).toEqual([ORG_ID, "people"]);
  expect(words()).not.toContain("Customized");
  await press("Routine results");
  expect(asked(state, "notifications.setPref").at(-1)).toEqual([ORG_ID, "routineReports", true]);
  expect(words()).toContain("Customized");
});

test("people, roles and agents are picked together, and their kinds alone are listed", async () => {
  const state = seedState();
  await show(<NotificationsPage />, { state });
  await press(/^Selected/);
  await press(/^Atlas/);
  await press("Save");
  const [, from] = asked(state, "notifications.setPrefFrom").at(-1) ?? [];
  const atlas = { allPeople: false, allAgents: false, roleIds: [], userIds: [], agentIds: [ATLAS_ID] };
  expect(from).toEqual(atlas);
  expect(words()).toContain("Agents' replies");
  expect(words()).not.toContain("When a person mentions you");

  await press(/^Selected/);
  await press(/^João/);
  await press(/^All agents/);
  expect(pressable(/^Atlas/)).toBeNull();
  await press("Save");
  expect(asked(state, "notifications.setPrefFrom").at(-1)?.[1]).toEqual({
    ...atlas,
    allAgents: true,
    userIds: ["u-joao"],
    agentIds: [],
  });
});

test("on a server from before the split, its switches say all they hold and no level is offered", async () => {
  await show(<NotificationsPage />, {
    state: seedState(),
    server: (api) => {
      api.notifications.prefs = async () => ({
        categories: [
          { id: "mentions", on: true },
          { id: "agentMentions", on: true },
        ],
        phones: 0,
      });
    },
  });
  expect(words()).toContain("Mentions and direct messages");
  expect(words()).not.toContain("People and agents");
});
