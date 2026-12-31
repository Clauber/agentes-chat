import { expect, test } from "bun:test";
import { resources } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { AppNotification, RecentSignIn } from "../src/api/types";
import { newSignInLine } from "../src/lib/devices";
import { normalizeUserCode, systemOfUserAgent } from "../src/lib/machines";
import { openTarget } from "../src/lib/notifications";
import { signInLink } from "../src/lib/server";
import { shortAddress, signInWhen } from "../src/lib/sign-ins";

const tFor = (lng: string) => {
  const instance = i18next.createInstance();
  void instance.init({ lng, fallbackLng: "en", resources, initAsync: false });
  return instance.t.bind(instance) as TFunction;
};

const notice = (latest: AppNotification["latest"]) =>
  ({ kind: "new_sign_in", source: {}, latest, actors: [] }) as unknown as AppNotification;

test("a new sign-in says what the device said of itself, and opens the recent sign-ins", () => {
  const en = tFor("en");
  const chrome = notice({ reason: "code", browser: "chrome 142", os: "windows", ip: "203.0.113.7" });
  expect(newSignInLine(en, chrome)).toBe("New sign-in to your account: Chrome 142 · Windows · 203.0.113.7");
  expect(newSignInLine(tFor("pt-BR"), notice({ reason: "link", browser: "app", os: "iOS" }))).toBe(
    "Nova entrada na sua conta: App de celular · iOS",
  );
  expect(newSignInLine(en, notice({}))).toBe("Your account signed in on another device");
  expect(newSignInLine(en, notice({ reason: "github", title: "eve-gh" }))).toBe(
    "GitHub account @eve-gh was linked to your account. Not you? Unlink it in your account.",
  );
  expect(newSignInLine(en, notice({ browser: "desktop", os: "darwin" }))).toBe(
    "New sign-in to your account: Desktop app · macOS",
  );
  const account = { to: "/org/$orgId/settings/$section", params: { section: "account" } } as const;
  expect(openTarget(chrome)).toEqual({ ...account, search: { account: "sign-ins" } });
  expect(openTarget(notice({ reason: "github", title: "eve-gh" }))).toEqual(account);
});

test("a sign-in by the second step says which code it was", () => {
  const at = new Date().toISOString();
  const by = (way: string) =>
    signInWhen(tFor("en"), "en", { at, client: "web", program: "chrome", os: "windows", way } as RecentSignIn);
  expect(by("second_step")).toEndWith("Second step");
  expect(by("recovery_code")).toEndWith("Recovery code");
});

test("a long IPv6 keeps its start and its end; an IPv4 and a short one stay whole", () => {
  expect(shortAddress("2001:db8:4f3a:9c1e:7d20:11ff:fe82:a4b6")).toBe("2001:db8:…:a4b6");
  for (const whole of ["198.151.100.109", "2001:db8::1", "::1"]) expect(shortAddress(whole)).toBe(whole);
});

test("the device's system from its user agent; the code as typed; the token only in the link's fragment", () => {
  expect(systemOfUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iOS");
  expect(systemOfUserAgent("Mozilla/5.0 (Linux; Android 15)")).toBe("Android");
  expect(systemOfUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("darwin");
  expect(systemOfUserAgent("curl/8.0")).toBeNull();
  expect(normalizeUserCode(" abcd-efgh ")).toBe("ABCDEFGH");
  expect(signInLink("https://box.example.com/", "t/k+n")).toBe(
    "https://box.example.com/desktop/handover#token=t%2Fk%2Bn",
  );
});
