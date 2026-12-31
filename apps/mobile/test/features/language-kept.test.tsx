import { afterAll, beforeEach, expect, test } from "bun:test";
import { type ApiClient, keys, type Me } from "@agenteschat/client";
import { asked, type FakeState, press, saved, seedState, session, settle, show, tell, words } from "../render";

const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { LanguagePage } = await import("../../src/features/me/PreferencePages");
const { rememberLocale, setLocale } = await import("../../src/providers/i18n");
const inEnglish = (store: "en" | "auto") => {
  rememberLocale(store, false);
  setLocale("en");
};
beforeEach(() => inEnglish("en"));
afterAll(() => inEnglish("auto"));

/** This phone saves the account as it is now, and a minute goes by away from it. */
async function awayAMinute(client: Awaited<ReturnType<typeof show>>["client"]) {
  client.setQueryData<Me | null>(keys.me, (me) => me, { updatedAt: Date.now() - 60_000 });
  await saved(client);
}

/** Idioma as the app opens on what this phone kept, its server slow to say whose account it is: `answers` lets it. */
async function openedSlowly(state: FakeState, server: (api: ApiClient) => void = () => {}) {
  await awayAMinute((await show(<LanguagePage />, { state })).client);
  let answers = () => {};
  const slow = new Promise<void>((done) => {
    answers = done;
  });
  await show(<LanguagePage />, {
    state,
    kept: true,
    server: (api) => {
      const { me } = api.account;
      api.account.me = async () => {
        const before = structuredClone(await me());
        await slow;
        return before;
      };
      server(api);
    },
  });
  return async () => {
    await tell(answers);
    await settle();
  };
}

/** Someone signs in on the app still open, as `me`; null: whoever is in signs out. */
async function signedInAs(state: FakeState, me: Me | null) {
  state.me = me;
  session.user = me?.user ?? null;
  await tell(() => session.read());
  await settle();
}

test("a language picked on another device shows as the app opens, over the one this phone kept", async () => {
  const state = seedState();
  const { client } = await show(<ChatsScreen />, { state });
  expect(words()).toContain("Unread");
  await awayAMinute(client);
  if (state.me) state.me.user = { ...state.me.user, locale: "pt-BR", localeAuto: false };
  await show(<ChatsScreen />, { state, kept: true });
  expect(words()).toContain("Não lidas");
});

test("a language picked here while the app still opens stays, though the answer it waited for is from before", async () => {
  const answers = await openedSlowly(seedState());
  await press("Português (Brasil)");
  await answers();
  expect(words()).toContain("Idioma");
});

test("a pick the server didn't hear while the app opened is sent again as it answers", async () => {
  const state = seedState();
  const answers = await openedSlowly(state, ({ account }) => {
    const { updateMe } = account;
    account.updateMe = async () => {
      account.updateMe = updateMe;
      throw new Error("offline");
    };
  });
  await press("Português (Brasil)");
  expect(asked(state, "account.updateMe")).toEqual([]);
  await answers();
  expect(asked(state, "account.updateMe")).toEqual([[{ locale: "pt-BR", auto: false }]]);
});

test("back in after somebody else used the app, a person has their own language, not the other's", async () => {
  const state = seedState();
  const walter = state.me as Me;
  walter.user = { ...walter.user, locale: "en", localeAuto: false };
  const joao: Me = {
    ...walter,
    user: { ...walter.user, id: "u-joao", name: "João", email: "joao@acme.com.br", locale: "pt-BR" },
  };
  await awayAMinute((await show(<LanguagePage />, { state })).client);
  await show(<LanguagePage />, { state, kept: true });
  expect(words()).toContain("Language");
  await signedInAs(state, null);
  await signedInAs(state, joao);
  expect(words()).toContain("Idioma");
  await signedInAs(state, null);
  await signedInAs(state, walter);
  expect(words()).toContain("Language");
});
