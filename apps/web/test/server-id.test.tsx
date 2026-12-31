import { afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { createApiClient, keys } from "@agenteschat/client";
import { environmentManager } from "@tanstack/react-query";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, type FakeState, ORG_ID, seedState } from "./fake-api";
import { fakeVoiceCalls } from "./fakes/calls";
import { renderApp, screen, settle } from "./render";

/** This server's id in Settings › About, for its owner (ADR 0298). */

const ID = "3f6d2c18-7a41-8e52-9b07-c5d1e48a6f93";
const copied: string[] = [];
beforeAll(() => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (s: string) => void copied.push(s) },
  });
});

/** The page's timers of a minute, run by the test alone. */
const minutes = new Map<unknown, () => void>();
let spies: { mockRestore(): void }[] = [];
const server = environmentManager.isServer();
beforeEach(() => {
  // The query client was loaded before the page's DOM: without this it takes itself for a server and sets no timers.
  environmentManager.setIsServer(() => false);
  copied.length = 0;
  minutes.clear();
  const every = globalThis.setInterval;
  const stop = globalThis.clearInterval;
  spies = [
    spyOn(globalThis, "setInterval").mockImplementation(((run: () => void, ms?: number) => {
      if (ms !== 60_000) return every(run, ms);
      const id = {};
      minutes.set(id, run);
      return id;
    }) as never),
    spyOn(globalThis, "clearInterval").mockImplementation(((id: never) => {
      if (!minutes.delete(id)) stop(id);
    }) as never),
  ];
});
afterEach(() => {
  cleanup();
  for (const s of spies) s.mockRestore();
  environmentManager.setIsServer(() => server);
  delete (window as { __agentesDesktop?: unknown }).__agentesDesktop;
});

/** A self-hosted server with calls off, seen by its owner unless `serverId` is left out. */
function world(serverId?: FakeState["serverId"]) {
  const state = seedState({ authConfig: { cloud: false } });
  state.serverId = serverId;
  state.voiceCalls = fakeVoiceCalls({ available: false });
  return state;
}
const about = async (state: FakeState, api = createFakeApi(state)) => {
  const r = await renderApp(`/org/${ORG_ID}/settings/about`, { api });
  await settle(6);
  return { ...r, api };
};
const asked = (state: FakeState, method: "copiedServerId" | "checkServerId") =>
  state.calls.filter((c) => c.method === `system.${method}`).length;
const row = () => {
  const el = document.querySelector<HTMLElement>(".about-server-id");
  if (!el) throw new Error("no Server ID");
  return el;
};
const callButton = () => screen().queryAllByRole("button", { name: "Iniciar chamada" })[0] ?? null;

test("whoever isn't the server's owner, and a server with the feature off, see no Server ID and ask nothing", async () => {
  const state = world();
  await about(state);
  expect(screen().getByText("Versão")).toBeTruthy();
  expect(screen().queryByText("ID do servidor")).toBeNull();
  expect(asked(state, "copiedServerId") + asked(state, "checkServerId")).toBe(0);

  // The server says so with a 404.
  const api = createApiClient({
    fetch: async () => Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 }),
  });
  expect(await api.system.serverId()).toBeNull();
});

test("the id is read, and its copy and each question sent with a body, as every write", async () => {
  const sent: unknown[][] = [];
  const api = createApiClient({
    fetch: async (url, init) => {
      sent.push([init.method, url, init.body]);
      return Response.json({ id: ID, waiting: true, outdated: false });
    },
  });
  expect(await api.system.serverId()).toEqual({ id: ID, waiting: true, outdated: false });
  await api.system.copiedServerId();
  await api.system.checkServerId();
  expect(sent).toEqual([
    ["GET", "/api/app/server-id", undefined],
    ["POST", "/api/app/server-id/copied", "{}"],
    ["POST", "/api/app/server-id/check", "{}"],
  ]);
});

test("while the id loads, About shows the rest and no word of it; then the id whole, and nothing is asked", async () => {
  const state = world({ id: ID, waiting: false, outdated: false });
  const api = createFakeApi(state);
  const { promise, resolve } = Promise.withResolvers<FakeState["serverId"]>();
  api.system.serverId = async () => (await promise) ?? null;
  await about(state, api);
  expect(screen().getByText("Versão")).toBeTruthy();
  expect(screen().queryByText("ID do servidor")).toBeNull();
  await act(async () => resolve(state.serverId));
  await settle(4);
  expect(screen().getByText("ID do servidor")).toBeTruthy();
  expect(within(row()).getByText(ID)).toBeTruthy();
  // Nothing about calls beside it.
  expect(document.querySelector('[aria-labelledby="about-made"]')?.textContent).not.toMatch(/chamada|liga/i);
  expect(asked(state, "copiedServerId") + asked(state, "checkServerId")).toBe(0);
});

test("Copy puts the id on the clipboard, says Copied, and has the server ask; with a no, again each minute", async () => {
  const state = world({ id: ID, waiting: false, outdated: false });
  await about(state);
  await act(async () => fireEvent.click(within(row()).getByRole("button")));
  await settle(4);
  expect(copied).toEqual([ID]);
  expect(within(row()).getByRole("button", { name: "Copiado" })).toBeTruthy();
  expect(asked(state, "copiedServerId")).toBe(1);
  expect(asked(state, "checkServerId")).toBe(1);
  await act(async () => {
    for (const run of [...minutes.values()]) run();
  });
  await settle(4);
  expect(asked(state, "checkServerId")).toBe(2);
});

test("the id copied by hand counts as the press, once", async () => {
  const state = world({ id: ID, waiting: false, outdated: false });
  await about(state);
  await act(async () => fireEvent.copy(within(row()).getByText(ID)));
  await settle(4);
  expect(asked(state, "copiedServerId")).toBe(1);
  // The clipboard is the browser's own there.
  expect(copied).toEqual([]);
});

test("the desktop app's own Copy, on the selected id, counts too", async () => {
  (window as { __agentesDesktop?: unknown }).__agentesDesktop = { version: "0.6.0" };
  const state = world({ id: ID, waiting: false, outdated: false });
  await about(state);
  const id = within(row()).getByText(ID);
  const range = document.createRange();
  range.selectNode(id);
  window.getSelection()?.addRange(range);
  await act(async () => fireEvent.contextMenu(id));
  await settle(2);
  await act(async () => fireEvent.click(within(screen().getByRole("menu")).getByRole("menuitem", { name: /^Copiar/ })));
  await settle(4);
  expect(copied).toEqual([ID]);
  expect(asked(state, "copiedServerId")).toBe(1);
});

test("too old for calls: the line to update stands under the id, and goes by itself once the server heard otherwise", async () => {
  const state = world({ id: ID, waiting: false, outdated: true });
  await about(state);
  const line = () => screen().queryByText("Atualize este servidor para usar chamadas.");
  expect(line()?.closest(".ac-setrow")).toBe(row().closest(".ac-setrow"));
  expect(callButton()).toBeNull();
  state.serverId = { id: ID, waiting: false, outdated: false };
  await act(async () => {
    for (const run of [...minutes.values()]) run();
  });
  await settle(4);
  expect(line()).toBeNull();
  expect(within(row()).getByText(ID)).toBeTruthy();
  expect(asked(state, "copiedServerId") + asked(state, "checkServerId")).toBe(0);
});

test("a yes while About is open: the call button is there at once, with no reload, and the asking ends", async () => {
  const state = world({ id: ID, waiting: true, outdated: false });
  const { router, services } = await about(state);
  // Copied on another day: the page asks as it opens, however fresh the last answer is.
  expect(asked(state, "checkServerId")).toBe(1);
  const question = services.queryClient.getQueryCache().find({ queryKey: keys.serverIdCheck });
  expect(question?.observers[0]?.options.staleTime).toBe(0);
  // Of the minute's timers, the one that asks about the id: another brings the call button a minute late by itself.
  const askingTimer = async () => {
    for (const run of [...minutes.values()]) {
      const before = asked(state, "checkServerId");
      await act(async () => run());
      await settle(2);
      // An answer starts its timer again, so the one that just asked is the last.
      if (asked(state, "checkServerId") > before) return [...minutes.values()].at(-1);
    }
    throw new Error("nothing asks each minute");
  };
  await act(() => router.navigate({ to: "/org/$orgId/c/$channelId", params: { orgId: ORG_ID, channelId: ENG_ID } }));
  await settle(6);
  expect(callButton()).toBeNull();
  const away = asked(state, "checkServerId");
  await act(() =>
    router.navigate({ to: "/org/$orgId/settings/$section", params: { orgId: ORG_ID, section: "about" } }),
  );
  await settle(6);
  expect(asked(state, "checkServerId")).toBe(away + 1);

  const ask = await askingTimer();
  const timers = minutes.size;
  if (state.voiceCalls) state.voiceCalls.available = true;
  await act(async () => ask?.());
  await settle(6);
  expect(minutes.size).toBe(timers - 1);
  await act(() => router.navigate({ to: "/org/$orgId/c/$channelId", params: { orgId: ORG_ID, channelId: ENG_ID } }));
  await settle(6);
  expect(callButton()).not.toBeNull();
});
