import type { TFunction } from "i18next";
import type { Me, TwoStep } from "../api/types";
import { formatShortDate } from "./format";
import { normalizeUserCode } from "./machines";

/** The sign-in that waited ran out (10 minutes, 5 wrong codes): it starts over from the password. */
export const twoStepOver = (code: string | null | undefined) =>
  code === "INVALID_TWO_FACTOR_COOKIE" || code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE";

/** What a person may prove a change to their two-step sign-in with: the app's 6 digits or a recovery code. */
export const isTwoStepCode = (typed: string) => /^\d{6}$/.test(typed.replace(/\s/g, "")) || isRecoveryCode(typed);
export const isRecoveryCode = (typed: string) => normalizeUserCode(typed).length === 8;

/** The key as an authenticator app shows it, in groups of four. */
export const keyGroups = (secret: string) => secret.match(/.{1,4}/g)?.join(" ") ?? secret;

/** The workspace asks everybody for it and this person has none. An older server says neither. */
export const mustSetUpTwoStep = (me: Me, org: { twoStepRequired?: true }) =>
  org.twoStepRequired === true && me.user.twoStep === false;

/** The day two-step sign-in goes off ("Jan 5"), never split over two lines. */
export const twoStepDay = (locale: string, iso: string) => formatShortDate(locale, iso).replace(/ /g, "\u00a0");

/** Its row in Your account: on, off, or the day it goes off. `on`: what `GET /me` says until the rest is here. */
export const twoStepStatus = (t: TFunction, locale: string, state: TwoStep | undefined, on: boolean) =>
  state?.offAt ? t("twoStep.turnsOff", { day: twoStepDay(locale, state.offAt) }) : t(on ? "twoStep.on" : "twoStep.off");
