import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { act } from "react";
import { RECOVERY_CODES } from "../../../web/test/fake-api";
import { SIGN_INS } from "../../../web/test/sign-ins";
import { given } from "../native";
import {
  asked,
  type FakeState,
  phone,
  press,
  pressable,
  Stacked,
  seedState,
  session,
  settle,
  show,
  type,
  words,
} from "../render";

/* Two-step sign-in on the phone (ADR 0352): the sign-in's second step, its page in Conta, a workspace that asks for it. */

const { SignInScreen } = await import("../../src/features/auth/SignInScreen");
const { TwoStepStep } = await import("../../src/features/auth/SignInSteps");
const { AccountPage } = await import("../../src/features/me/AccountPage");
const { RecentSignInsPage } = await import("../../src/features/me/RecentSignIns");
const { TwoStepPage } = await import("../../src/features/me/TwoStepPage");
const { GeneralScreen } = await import("../../src/features/settings/GeneralScreen");
const { TwoStepWorkspace } = await import("../../src/ui/auth/TwoStepWorkspace");

const APP_CODE = "Code from the app";

describe("the second step of a sign-in", () => {
  const atSecondStep = async (emails = true) => {
    const state = seedState();
    state.me = null;
    state.authConfig = { passwordReset: emails };
    state.signInOptions = { account: true, password: true, providers: [], canSignUp: false };
    session.says = (what) => (what === "signIn" ? { twoFactorRedirect: true } : {});
    await show(<Stacked first={<SignInScreen start="in" />} screens={{ "/sign-in/two-step": TwoStepStep }} />, {
      state,
    });
    session.says = (what) => (what === "signIn" ? { twoFactorRedirect: true } : {});
    await type("Email", "ana@example.com");
    await press("Continue");
    await type("Password", "correct horse battery");
    await press("Sign in");
  };

  test("a right password asks for the app's code, sent once its six digits are in", async () => {
    await atSecondStep();
    expect(words()).toContain("What's the code in your app?");
    await type(APP_CODE, "123456");
    expect(session.asked.at(-1)).toEqual(["/two-factor/verify-totp", { code: "123456" }]);
  });

  test("a wrong code says so; one that ran out goes back to signing in", async () => {
    await atSecondStep();
    session.answer = () => ({ status: 401, code: "INVALID_CODE" });
    await type(APP_CODE, "111111");
    expect(words()).toContain("Wrong code. Try again.");
    session.answer = () => ({ status: 401, code: "INVALID_TWO_FACTOR_COOKIE" });
    await type(APP_CODE, "222222");
    expect(words()).toContain("ran out. Start again.");
    await press("Back to sign in");
    expect(words()).not.toContain("ran out");
  });

  test("a recovery code; with everything lost, a mailed code and the day it turns off", async () => {
    await atSecondStep();
    await press("Use a recovery code");
    await type("Recovery code", "k7q4-zp2m");
    await press("Sign in");
    expect(session.asked.at(-1)).toEqual(["/two-factor/verify-backup-code", { code: "K7Q4-ZP2M" }]);
    await press("I lost the app and the codes");
    await press("Send a code");
    session.says = () => ({ offAt: "2027-01-05T18:00:00.000Z" });
    await type("Code from the email", "482913");
    expect(session.asked.at(-1)).toEqual(["/two-factor/lost", { code: "482913" }]);
    expect(words()).toContain("It turns off on Jan\u00a05");
  });
});

const withTwoStep = (on: boolean, offAt: string | null = null) => {
  const state = seedState();
  if (state.me) state.me = { ...state.me, user: { ...state.me.user, twoStep: on } };
  state.twoStep = { on, codesLeft: on ? 8 : 0, offAt };
  return state;
};

describe("its page in Conta", () => {
  test("off: the password proves it's them, the app's first code turns it on, and the codes show", async () => {
    const state = withTwoStep(false);
    state.twoStepAsks = "reauth.password";
    await show(<TwoStepPage />, { state });
    await type("Your password", "correct horse battery");
    await press("Continue");
    expect(words()).toContain("JBSW Y3DP EHPK 3PXP");
    await type(APP_CODE, "123456");
    await press("Turn on");
    for (const code of RECOVERY_CODES) expect(words()).toContain(code);
    await press("I saved them");
    expect(state.me?.user.twoStep).toBe(true);
  });

  test("off, with an address never confirmed: it says to open the link, and sends a new one", async () => {
    const state = withTwoStep(false);
    state.twoStepAsks = "two_step.confirm_email";
    await show(<TwoStepPage />, { state });
    const email = state.me?.user.email;
    expect(words()).toContain(`Open the link we sent to ${email} to go on.`);
    await press("Send a new link");
    expect(session.asked.at(-1)).toEqual(["sendVerificationEmail", { email }]);
  });

  test("on: turning it off takes a code, and a wrong one keeps it on", async () => {
    const state = withTwoStep(true);
    state.twoStepError = new ApiError(400, "two_step.code_wrong", "That code isn't right.");
    await show(<TwoStepPage />, { state });
    expect(words()).toContain("8 recovery codes left");
    await press("Turn off");
    await type("Code from the app, or a recovery code", "000000");
    await press("Turn off");
    expect(words()).toContain("Wrong code. Try again.");
    expect(state.twoStep?.on).toBe(true);
  });

  test("about to turn off: it says when, and stays on with one press", async () => {
    const state = withTwoStep(true, "2027-01-05T18:00:00.000Z");
    await show(<TwoStepPage />, { state });
    expect(words()).toContain("turns off on Jan\u00a05");
    await press("Keep it on");
    expect(asked(state, "account.keepTwoStep")).toHaveLength(1);
  });
});

test("Conta: two-step sign-in and the recent sign-ins are one group", async () => {
  const state = withTwoStep(true);
  state.recentSignIns = SIGN_INS;
  await show(<AccountPage />, { state });
  expect(words()).toMatch(/Two-step sign-in\s*On\s*Recent sign-ins/);
  await press("Recent sign-ins");
  expect(phone.opened.at(-1)).toBe("/me/sign-ins");
});

const views = () => [...document.querySelectorAll("*")].map((el) => ({ el, props: given.get(el) }));
/** Lays out, `width` wide, the innermost view that measures itself and says this. */
const laidOut = (says: RegExp, width: number) => {
  const view = views().findLast(({ el, props }) => props?.onLayout && says.test(el.textContent ?? ""));
  return act(async () => view?.props?.onLayout({ nativeEvent: { layout: { width } } }));
};
const THE_TABLE = /Chrome.*Firefox/s;

test("Recent sign-ins: a tap on a line shows it whole, with its address to copy", async () => {
  const state = seedState();
  const address = "2001:db8:4f3a:9c1e:7d20:11ff:fe82:a4b6";
  state.recentSignIns = SIGN_INS.map((s) => (s.country === "PT" ? { ...s, address } : s));
  await show(<RecentSignInsPage />, { state });
  await laidOut(THE_TABLE, 5000);
  expect(words()).toContain("2001:db8:…:a4b6");
  expect(words()).not.toContain(address);
  expect(words()).toContain("Yesterday");
  expect(words()).not.toMatch(/\d:\d\d/);
  await press(/^Firefox · Windows/);
  expect(words()).toContain(`Portugal · ${address}`);
  await press("Copy address");
  expect(phone.copied).toEqual([address]);
});

test("Recent sign-ins: every row has the same columns, and one with no room goes from all of them", async () => {
  const state = seedState();
  state.recentSignIns = SIGN_INS;
  await show(<RecentSignInsPage />, { state });
  const wide = (width: number) =>
    views().filter(({ props }) => [props?.style].flat(9).some((s) => s?.minWidth === width)).length;
  await laidOut(THE_TABLE, 5000);
  // Wider than the window, which is what every view here is at first.
  const columns = {
    "^Firefox$": 401,
    "^Windows$": 411,
    "^Password$": 421,
    "^This device$": 431,
    "^198.51.100.9$": 441,
  };
  for (const [says, width] of Object.entries(columns)) await laidOut(new RegExp(says), width);
  for (const width of Object.values(columns)) expect(wide(width)).toBe(SIGN_INS.length);
  await laidOut(THE_TABLE, 1378);
  expect(words()).toContain("198.51.100.9");
  expect(words()).not.toMatch(/Windows|macOS|Password/);
  // No room for the addresses: the systems take it.
  await laidOut(THE_TABLE, 1349);
  expect(words()).toContain("Windows");
  expect(words()).not.toMatch(/203\.0\.113\.7|198\.51\.100\.9|Password/);
  await laidOut(THE_TABLE, 800);
  expect(words()).toContain("Firefox");
  expect(words()).not.toContain("Windows");
  expect(wide(401)).toBe(0);
});

test("Recent sign-ins: a refreshed list without its longest name gives that column's room back", async () => {
  const state = seedState();
  state.recentSignIns = SIGN_INS;
  const { client } = await show(<RecentSignInsPage />, { state });
  await laidOut(THE_TABLE, 1378);
  await laidOut(/^Firefox$/, 1300);
  expect(words()).not.toContain("203.0.113.7");
  state.recentSignIns = SIGN_INS.filter((s) => s.program !== "firefox");
  await act(async () => void (await client.invalidateQueries()));
  await settle();
  expect(words()).not.toContain("Firefox");
  await laidOut(/Chrome.*Desktop/s, 1378);
  await laidOut(/^Chrome$/, 401);
  expect(words()).toContain("203.0.113.7");
});

describe("a workspace that asks everybody for it", () => {
  test("its screen: set it up, or leave", async () => {
    const state = withTwoStep(false);
    const orgs = state.me?.organizations ?? [];
    const org = orgs[0];
    await show(
      <TwoStepWorkspace state={{ orgs, orgId: org?.id ?? "", org: org ?? null, setOrgId: () => {} } as never} />,
      { state },
    );
    expect(words()).toContain("Acme asks for");
    expect(pressable("Sign out")).not.toBeNull();
    await press("Set it up");
    expect(phone.opened).toEqual(["/me/two-step"]);
  });

  test("an owner turns it on once their own is on; until then the row opens their own", async () => {
    const setting = "Require two-step sign-in";
    const policy = (state: FakeState) => Object.assign(state, { twoStepPolicy: { required: false, missing: 3 } });
    const without = policy(withTwoStep(false));
    await show(<GeneralScreen />, { state: without });
    await press(setting);
    expect(phone.opened).toEqual(["/me/two-step"]);
    expect(without.twoStepPolicy?.required).toBe(false);
    const state = policy(withTwoStep(true));
    await show(<GeneralScreen />, { state });
    await press(setting);
    expect(state.twoStepPolicy?.required).toBe(true);
    expect(words()).toContain("3 people don't have it yet");
  });
});
