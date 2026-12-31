import { describe, expect, test } from "bun:test";
import { ApiError, type InviteLink } from "@agenteschat/client";
import { INVITE_LINK_DEFAULTS } from "@agenteschat/client/lib/invite-start";
import { asked, controls, ORG_ID, phone, press, pressable, seedState, settle, show, type, words } from "../render";

const { EditLinkScreen } = await import("../../src/features/members/InviteEdit");
const { InvitePeopleScreen } = await import("../../src/features/members/InvitePeople");
const { RoleScreen } = await import("../../src/features/roles/RoleScreen");

test("a role's menu invites people with it", async () => {
  await show(<RoleScreen roleId="role-admin" />);
  await press("More options");
  await press("Invite with this role");
  expect(phone.opened).toEqual([{ pathname: "/invite-people", params: { role: "role-admin" } }]);
});

test("inviting with a role sends it, to the address still in the field too", async () => {
  const { state } = await show(<InvitePeopleScreen />, { params: { role: "role-admin" } });
  await type("To", "ana@example.com ");
  await type("To", "bruno@example.com");
  await press("Invite 2 people");
  expect(asked(state, "orgs.inviteMany")).toMatchObject([
    [ORG_ID, { emails: ["ana@example.com", "bruno@example.com"], roleIds: ["role-admin"] }],
  ]);
});

test("a note goes with the invitation, however its tray was left", async () => {
  const { state } = await show(<InvitePeopleScreen />);
  await type("To", "ana@example.com ");
  await press("Note in the email");
  await type("Note in the email", "See you on Monday");
  await press("Close");
  expect(words()).toContain("See you on Monday");
  await press("Invite 1 person");
  expect(asked(state, "orgs.inviteMany")).toMatchObject([[ORG_ID, { note: "See you on Monday" }]]);
});

describe("the workspace's link", () => {
  const URL = "https://chat.example.com/invite/made-up";
  const LISTED: InviteLink = {
    id: "link-1",
    url: URL,
    expiresAt: "2027-01-05T12:00:00.000Z",
    createdAt: "2026-12-01T12:00:00.000Z",
    createdBy: null,
    waiting: 0,
  };
  const RENEWED = { id: "link-1", url: URL, expiresAt: "2027-01-21T12:00:00.000Z" };
  const COPY = ["Copy link", "Share the link"];
  /** Opens "Link", its workspace's link already listed or not, the server renewing it as `renewal` says. */
  const open = async (renewal: () => Promise<typeof RENEWED>, listed = [LISTED]) => {
    const state = seedState();
    state.inviteLinks = listed;
    const sent: unknown[] = [];
    await show(<InvitePeopleScreen />, {
      state,
      server: (api) => {
        api.invites.createLink = async (...input) => {
          sent.push(input);
          return renewal();
        };
      },
    });
    await press("Link");
    return sent;
  };
  const copyable = () => COPY.map((name) => pressable(name) !== null);
  /** The address as drawn, without the joiners that keep it from breaking at a hyphen. */
  const said = () =>
    words()
      .replace(/\u200b/g, "")
      .replace(/\u2011/g, "-");

  test("listed, it may be off by now: shown at once, copied and shared once the server renews it", async () => {
    const renewal = Promise.withResolvers<typeof RENEWED>();
    const sent = await open(() => renewal.promise);
    expect(said()).toContain(URL);
    expect(words()).toContain("Works until Jan 5");
    expect(copyable()).toEqual([false, false]);
    renewal.resolve(RENEWED);
    await settle();
    expect(words()).toContain("Works until Jan 21");
    // Only the defaults renew it to 30 days: an empty ask gives it back as it is.
    expect(sent).toEqual([[ORG_ID, INVITE_LINK_DEFAULTS]]);
    await press("Copy link");
    expect(phone.copied).toEqual([URL]);
  });

  test("how long it works and how many people it takes are picked where they are pressed, for a link of its own", async () => {
    const sent = await open(async () => RENEWED);
    sent.length = 0;
    await press("Expires after, 30 days");
    await press("7 days");
    await press("Max people, No limit");
    await press("5 people");
    expect(said()).not.toContain(URL);
    await press("Make a link");
    expect(sent).toEqual([[ORG_ID, { ...INVITE_LINK_DEFAULTS, expiresIn: "7d", maxUses: 5 }]]);
  });

  test("a link changed later offers its own date first, and no fewer people than it already took", async () => {
    const state = seedState();
    state.inviteLinks = [{ ...LISTED, uses: 12, maxUses: 25 }];
    await show(<EditLinkScreen />, { state, params: { id: LISTED.id } });
    await press("Expires after, Until Jan 5");
    expect(controls().slice(0, 2)).toEqual(["Until Jan 5", "30 minutes"]);
    await press("Until Jan 5");
    await press("Max people, 25 people");
    expect(controls()).toEqual(["25 people", "50 people", "100 people", "No limit"]);
  });

  test("a renewal refused takes the listed address away and says why", async () => {
    await open(async () => {
      throw new ApiError(500, "internal", "Down");
    });
    expect(said()).not.toContain(URL);
    expect(words()).toContain("Couldn't make the link.");
    expect(controls()).toContain("Make a link");
  });

  test("none yet: nothing to copy or to make while the first one is on its way", async () => {
    await open(() => new Promise(() => {}), []);
    expect(copyable()).toEqual([false, false]);
    expect(controls()).not.toContain("Make a link");
    expect(words()).not.toContain("Make the link to copy it");
  });
});
