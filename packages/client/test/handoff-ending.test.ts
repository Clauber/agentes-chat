import { expect, test } from "bun:test";
import { resources } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import type { BrowserHandoff } from "../src/api/types";
import { handoffEnding } from "../src/browser";

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const YESTERDAY = at(-24 * 60);
type Ended = Pick<BrowserHandoff, "status" | "controllerUserId" | "resolvedAt" | "expiresAt">;
const ended = (over: Partial<Ended>): Ended => ({
  status: "expired",
  controllerUserId: null,
  resolvedAt: YESTERDAY,
  expiresAt: null,
  ...over,
});

/** Each end a request can have, as "me" reads it: Ana is the one other person this screen can name. */
const ENDS: [string, Ended, boolean, string][] = [
  ["I pressed Hand back", ended({ status: "done", controllerUserId: "me" }), true, "Done by you"],
  ["someone else did", ended({ status: "done", controllerUserId: "ana" }), true, "Done by Ana"],
  ["someone no longer here did", ended({ status: "done", controllerUserId: "gone" }), true, "Done"],
  ["I left without it", ended({ controllerUserId: "me" }), false, "You opened it and left without handing it back"],
  ["someone else left", ended({ controllerUserId: "ana" }), false, "Ana opened it and left without handing it back"],
  [
    "someone no longer here left",
    ended({ controllerUserId: "gone" }),
    false,
    "Someone opened it and left without handing it back",
  ],
  ["nobody came", ended({}), false, "Nobody opened it in time"],
  [
    "it ran out while on screen",
    ended({ status: "pending", resolvedAt: null, expiresAt: YESTERDAY }),
    false,
    "Nobody opened it in time",
  ],
  ["they couldn't", ended({ status: "failed", controllerUserId: "ana" }), false, "Didn't work"],
  ["it was cancelled", ended({ status: "cancelled" }), false, "Request cancelled"],
  ["the agent took it back", ended({ status: "withdrawn" }), true, "Ada no longer needs this"],
];

test.each(ENDS)("a request for help when %s: what happened, and when, by its day", async (_, h, done, text) => {
  const i18n = i18next.createInstance();
  await i18n.init({ resources, lng: "en", interpolation: { escapeValue: false } });
  const helper = h.controllerUserId === "ana" ? "Ana" : undefined;
  const said = handoffEnding(i18n.t as TFunction, "en", h, { meId: "me", helper, agent: "Ada" });
  expect(said).toMatchObject({ done, text });
  expect(said.time).toStartWith("yesterday ");
});
