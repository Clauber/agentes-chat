import { expect, test } from "bun:test";
import { controls, press, seedState, show, words } from "../render";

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
