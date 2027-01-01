import type { BillingHold } from "@agenteschat/client/lib/billing";
import type { PlanNextKey } from "@agenteschat/client/lib/no-ai";

/**
 * What the iPhone app leaves out for the App Store (its guideline 3.1.3(f)): a free app beside a service paid for
 * on the web has no purchase inside, and no call to one outside. So on iOS nobody reads where the plan is paid, and a
 * tap never opens the plan's page. Pure: the platform comes in as `os`.
 */

/**
 * The words' last sentence on a workspace that waits for its plan (`hold`): who else can sort it out, for someone who
 * may not pay; where the plan is chosen, for who may. On iOS that person is told their email has the rest (guideline
 * 3.1.3 leaves an email free to say what the app can't), for a first plan alone, the one that has an email
 * (`plan.waiting`); else null, never someone to wait for.
 */
export const planNextKey = (mayPay: boolean, hold: BillingHold | null, os: string): PlanNextKey | null => {
  if (!mayPay) return "standing.billing.askAdmin";
  if (os !== "ios") return "connectAi.billingWeb";
  return hold === "payment" ? "connectAi.billingEmail" : null;
};

/** Whether what a renewal costs may be said: on iOS a price beside a plan paid for on the web reads as an offer. */
export const planPriceShows = (os: string) => os !== "ios";

/** The plan's page on the website (`/org/<id>/settings/billing`), the one page a tap never opens on iOS. */
export const webPathOpens = (path: string, os: string) =>
  !(os === "ios" && /\/settings\/billing(?:[/?#]|$)/.test(path));
