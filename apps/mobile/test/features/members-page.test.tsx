import { expect, test } from "bun:test";
import type { MySuggestion } from "@agenteschat/client";
import {
  asked,
  controls,
  type FakeState,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  show,
  type,
  words,
} from "../render";

const { MembersPage } = await import("../../src/features/members/MembersPage");

/** I hold no role, and what everyone may do doesn't take inviting. */
function mayNotInvite(): FakeState {
  const state = seedState();
  meWithRole(state, []);
  for (const role of state.roles ?? []) role.permissions = role.permissions.filter((key) => key !== "invite_people");
  return state;
}

test("a press on a person opens our conversation, and what may be done to them is a hold away", async () => {
  const { state } = await show(<MembersPage />);
  await press(/^João/);
  expect(asked(state, "dms.open")).toEqual([[ORG_ID, { userId: "u-joao" }]]);

  await press(/^João/, { hold: 600 });
  expect(controls()).toEqual(expect.arrayContaining(["Chat", "Roles", "Remove from workspace"]));
  await press("Roles");
  expect(JSON.stringify(phone.opened.at(-1))).toContain("u-joao");
});

test("the search finds a person by what they are here, and says so when nobody is", async () => {
  await show(<MembersPage />);
  await press("Search people");
  await type("Search people", "joao");
  expect(controls().filter((name) => /^(João|Walter)/.test(name))).toEqual([expect.stringMatching(/^João/)]);
  await type("Search people", "nobody like this");
  expect(words()).toContain("nobody like this");
  expect(controls().some((name) => name.startsWith("João"))).toBe(false);
});

test("who may not invite suggests somebody, and takes back what still waits", async () => {
  const waits: MySuggestion = {
    id: "s-1",
    email: "bruna@example.com",
    note: "Designs our new site",
    createdAt: new Date().toISOString(),
  };
  const { state } = await show(<MembersPage />, { state: { ...mayNotInvite(), suggestions: [waits] } });
  expect(controls()).not.toContain("Invite people");
  await press("Suggest someone");
  expect(phone.opened.at(-1)).toBe("/suggest-person");

  expect(words()).toContain("Designs our new site");
  await press(/^bruna@example\.com/);
  await press("Cancel suggestion");
  expect(asked(state, "joinRequests.cancel").at(-1)).toEqual([ORG_ID, "s-1"]);
});
