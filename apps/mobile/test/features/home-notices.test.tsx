import { expect, test } from "bun:test";
import { asked, controls, press, seedState, show, words } from "../render";

const { HomeNotices } = await import("../../src/features/chats/HomeNotices");

const waiting = (token: string) => {
  const state = seedState();
  if (state.me) {
    Object.assign(state.me.user, { email: `${token}@example.com`, emailConfirmation: "reminder" });
    state.me.invitations = [{ token, orgName: "Northwind" } as never];
  }
  return state;
};

test("one notice shows, the rest behind their count", async () => {
  await show(<HomeNotices />, { state: waiting("one") });
  expect(words()).toContain("Confirm your email");
  expect(words()).not.toContain("Northwind");
  await press("+1 more");
  expect(words()).toContain("Northwind");
  await press("Show less");
  expect(words()).not.toContain("Northwind");
});

test("the email and the invitation can wait: closed, each stays closed, and the next one shows", async () => {
  const state = waiting("two");
  await show(<HomeNotices />, { state });
  await press("Close");
  expect(words()).toContain("Northwind");
  expect(controls().filter((name) => name.includes("more"))).toEqual([]);
  await press("Close");
  expect(controls()).toEqual([]);
  await show(<HomeNotices />, { state });
  expect(controls()).toEqual([]);
});

test("two-step sign-in about to turn off says when, and one press keeps it on", async () => {
  const state = seedState();
  if (state.me) Object.assign(state.me.user, { twoStep: true, twoStepOffAt: "2027-01-05T18:00:00.000Z" });
  await show(<HomeNotices />, { state });
  expect(words()).toContain("turns off on Jan\u00a05");
  await press("Keep it on");
  expect(asked(state, "account.keepTwoStep")).toHaveLength(1);
  expect(controls()).toEqual([]);
});
