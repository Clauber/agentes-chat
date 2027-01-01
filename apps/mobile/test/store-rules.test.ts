import { describe, expect, test } from "bun:test";
import { lookUpStep } from "../src/features/auth/human-check";
import { planNextKey, planPriceShows, webPathOpens } from "../src/lib/store-rules";

describe("what the iPhone app leaves out for the App Store", () => {
  test("whoever pays the plan is never sent to an admin: on iOS their email has the rest, with no place to pay said", () => {
    expect(planNextKey(true, "payment", "android")).toBe("connectAi.billingWeb");
    expect(planNextKey(true, "payment", "ios")).toBe("connectAi.billingEmail");
    // No email is promised past the first plan, and still nobody else to wait for.
    expect(planNextKey(true, "unpaid", "ios")).toBeNull();
    expect(planNextKey(true, "ended", "ios")).toBeNull();
    for (const os of ["ios", "android"]) expect(planNextKey(false, "payment", os)).toBe("standing.billing.askAdmin");
  });

  test("a new e-mail makes its account on every system, the Cloud included", () => {
    const fresh = { account: false, password: false, providers: [], canSignUp: true } as never;
    expect(lookUpStep(fresh, false)).toBe("name");
    // An account that exists signs in as always.
    const known = { account: true, password: true, providers: [], canSignUp: false } as never;
    expect(lookUpStep(known, false)).toBe("password");
  });

  test("what a renewal costs isn't said on iOS", () => {
    expect(planPriceShows("ios")).toBe(false);
    expect(planPriceShows("android")).toBe(true);
  });

  test("only the plan's page stays closed on iOS", () => {
    expect(webPathOpens("/org/o1/settings/billing", "ios")).toBe(false);
    expect(webPathOpens("/org/o1/settings/billing?paid=1", "ios")).toBe(false);
    expect(webPathOpens("/org/o1/settings/billing", "android")).toBe(true);
    expect(webPathOpens("/org/o1/settings/roles", "ios")).toBe(true);
  });
});
