import { afterEach, expect, test } from "bun:test";
import { offersReferrals } from "../../src/features/me/logic";
import { asked, meWithRole, phone, press, pressable, seedState, show } from "../render";

const { Platform } = await import("react-native");
const { MeScreen } = await import("../../src/features/me/MeScreen");

const os = Platform.OS;
afterEach(() => {
  Platform.OS = os;
});

const selfHosted = () => {
  const state = seedState();
  state.authConfig = { ...state.authConfig, cloud: false };
  return state;
};

test("Affiliates shows only where the server has a referral service", () => {
  const server = { socialProviders: { google: false, github: false }, signupOpen: false, firstRun: false };
  expect(offersReferrals(undefined)).toBe(false);
  expect(offersReferrals(server)).toBe(false);
  expect(offersReferrals({ ...server, referralsUrl: null })).toBe(false);
  expect(offersReferrals({ ...server, referralsUrl: "https://refer.example.com" })).toBe(true);
});

test("on a self-hosted server an owner's Android opens the Cloud's affiliate program, asking the server nothing", async () => {
  Platform.OS = "android";
  const { state } = await show(<MeScreen />, { state: selfHosted() });
  await press("Affiliates");
  expect(phone.links).toEqual(["https://app.agentes.chat/refer"]);
  expect(asked(state, "account.referralsLink")).toEqual([]);
});

test("a member there has no such row, nor has an iPhone, which leads to no paid service", async () => {
  Platform.OS = "android";
  const member = selfHosted();
  meWithRole(member, ["configure"]);
  await show(<MeScreen />, { state: member });
  expect(pressable("Affiliates")).toBeNull();
  Platform.OS = "ios";
  await show(<MeScreen />, { state: selfHosted() });
  expect(pressable("Affiliates")).toBeNull();
});
