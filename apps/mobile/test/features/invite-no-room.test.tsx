import { expect, test } from "bun:test";
import type { InvitationPreview } from "@agenteschat/client";
import { asked, press, pressable, seedState, show, words } from "../render";

const { InviteScreen } = await import("../../src/features/auth/InviteScreen");

const INVITED: InvitationPreview = {
  orgName: "Acme",
  email: "rafael@example.com",
  role: "member",
  kind: "email",
  invitedBy: "João Prado",
  agents: [],
};
const open = async (patch: Partial<InvitationPreview>) => {
  const state = seedState({ previews: { "inv-token-1": { ...INVITED, ...patch } } });
  await show(<InviteScreen token="inv-token-1" />, { state });
  return state;
};

test.each(["email", "link"] as const)("no room left (%s): whoever invited is told, once", async (kind) => {
  const state = await open({ kind, full: true });
  await press("Tell João");
  expect(asked(state, "invites.requestNew")).toEqual([["inv-token-1"]]);
  expect(words()).toContain("João got your request by email.");
  expect(words()).toContain("Once there's room, this same link works.");
  expect(pressable("Tell João")).toBeNull();
});

test("a workspace that takes nobody now says so, and offers to tell no one", async () => {
  await open({ closed: true, paused: true, invitedBy: null });
  expect(words()).toContain("This workspace isn't taking anyone in right now.");
  expect(pressable(/^Tell/)).toBeNull();
});

test("a full link: who took its last place opens the workspace, and tells no one", async () => {
  const you = {
    member: true,
    orgId: "org-1",
    email: "rafael@example.com",
    request: { status: "approved", reason: null },
  } as const;
  await open({ kind: "link", full: true, you });
  expect(words()).toContain("You're in Acme");
  expect(pressable("Open Acme")).toBeTruthy();
  expect(pressable(/^Tell/)).toBeNull();
});
