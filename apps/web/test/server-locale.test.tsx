import { afterEach, beforeEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { keys, type Me } from "@agenteschat/client";
import { act, cleanup, render } from "@testing-library/react";
import { useTranslation } from "react-i18next";
import { AppProviders } from "@/app/providers";
import { createI18n, rememberLocale, useServerLocale } from "@/i18n";
import { createFakeApi, seedState } from "./fake-api";
import { makeServices, settle } from "./render";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function Page() {
  useServerLocale();
  return <p>{useTranslation().t("shell.language")}</p>;
}

/** A tab that opens in English on the account this browser kept (`kept`), and what the server says of it (`now`). */
function openTab(kept: Me, now: Me) {
  const api = createFakeApi(seedState());
  let arrive = () => {};
  api.account.me = () =>
    new Promise((done) => {
      arrive = () => done(now);
    });
  const services = { ...makeServices(api), i18n: createI18n("en") };
  services.queryClient.setQueryData<Me>(keys.me, kept, { updatedAt: Date.now() - 60_000 });
  const { container } = render(
    <AppProviders services={services}>
      <Page />
    </AppProviders>,
  );
  return {
    says: () => container.textContent,
    answered: async () => {
      await act(async () => arrive());
      await settle();
    },
  };
}

test("tabs that open together all show the language picked on another device", async () => {
  rememberLocale("en", false);
  const me = seedState().me as Me;
  const kept: Me = { ...me, user: { ...me.user, locale: "en", localeAuto: false } };
  const now: Me = { ...me, user: { ...me.user, locale: "pt-BR", localeAuto: false } };
  const tabs = [openTab(kept, now), openTab(kept, now)];
  await settle();
  expect(tabs.map((tab) => tab.says())).toEqual(["Language", "Language"]);
  for (const tab of tabs) await tab.answered();
  expect(tabs.map((tab) => tab.says())).toEqual(["Idioma", "Idioma"]);
});
