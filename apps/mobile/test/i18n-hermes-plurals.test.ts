import { afterAll, expect, mock, test } from "bun:test";

mock.module("expo-localization", () => ({ getLocales: () => [{ languageTag: "ru" }] }));
mock.module("expo-constants", () => ({ default: {} }));
mock.module("expo-secure-store", () => ({
  getItem: () => null,
  setItem: () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
}));

// The phone's Hermes has no Intl.PluralRules.
const NativePlural = Intl.PluralRules;
Reflect.deleteProperty(Intl, "PluralRules");
afterAll(() => void Object.assign(Intl, { PluralRules: NativePlural }));

const { setLocale, setupI18n } = await import("../src/providers/i18n");

test("without Intl.PluralRules, a count is in its language's own form, and never in English", () => {
  const i18n = setupI18n();
  const days = (count: number) => i18n.t("format.daysAgo", { count });
  expect([1, 3, 5, 11, 21, 1284].map(days)).toEqual([
    "1 день назад",
    "3 дня назад",
    "5 дней назад",
    "11 дней назад",
    "21 день назад",
    "1284 дня назад",
  ]);
  setLocale("pl");
  expect([1, 3, 5, 21].map(days)).toEqual(["1 dzień temu", "3 dni temu", "5 dni temu", "21 dni temu"]);
  setLocale("ja");
  expect([1, 2].map(days)).toEqual(["1日前", "2日前"]);
  setLocale("pt-BR");
  expect([0, 1, 2].map(days)).toEqual(["há 0 dias", "há 1 dia", "há 2 dias"]);
});
