import { expect, test } from "bun:test";
import { openTarget } from "@agenteschat/client/lib/notifications";
import { notificationHref } from "../../src/features/links/logic";
import { notification } from "./fixtures";

test("a sign-in on another device opens the recent sign-ins on the phone and on the web", () => {
  const n = notification({
    id: "n-sign-in",
    kind: "new_sign_in",
    source: {},
    latest: { reason: "code", browser: "chrome 142", os: "windows", ip: "203.0.113.7" },
  });
  expect(notificationHref(n)).toBe("/me/sign-ins");
  expect(openTarget(n)).toEqual({
    to: "/org/$orgId/settings/$section",
    params: { section: "account" },
    search: { account: "sign-ins" },
  });
});
