import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ConnectionResources } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { openConnection, toastAction, toasts } from "./catalog";
import { createFakeApi, meWithRole, ORG_ID, seedState } from "./fake-api";
import { connectMetaAds, listMetaAds, manyAccounts, oneAccount, sharedByMeta, twoClients } from "./fakes/meta-ads";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const TITLE = "Contas de anúncio e Páginas";
const dialog = () => screen().getAllByRole("dialog").at(-1) as HTMLElement;
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(3);
};
const press = (name: string | RegExp) => click(within(dialog()).getByRole("button", { name }));
const group = (name: string) => within(within(dialog()).getByRole("region", { name }));
const checks = (name: string) =>
  group(name)
    .queryAllByRole("checkbox")
    .map((x) => x.getAttribute("aria-checked"));

async function world(shared: ConnectionResources, { search = "", member = false } = {}) {
  const state = connectMetaAds(seedState(), shared);
  if (member) meWithRole(state, []);
  const api = createFakeApi(state);
  listMetaAds(api);
  await renderApp(`/org/${ORG_ID}/settings/connectors${search}`, { api });
  await settle(8);
  const saved = () => state.calls.filter((c) => c.method === "connectors.setResources").map((c) => c.args[2]);
  return { state, api, saved };
}
const open = async () => {
  await openConnection("Meta Ads");
  await settle(4);
};

describe("which ad accounts and Pages a Meta Ads connection's agents use", () => {
  test("connecting asks it after who uses it, all on; a check saves at once, in words, and Undo brings it back", async () => {
    const { saved } = await world(twoClients(), { search: "?connected=meta-ads&outcome=connected" });
    await settle(8);
    expect(dialog().textContent).toContain("Quem usa");
    await press("Pronto");
    await settle(6);
    expect(within(dialog()).getByRole("heading", { name: TITLE })).toBeTruthy();
    expect(checks("Contas de anúncio")).toEqual(["true", "true", "true"]);
    expect(group("Contas de anúncio").getByText(/^act_\d+ · Empresa: Harbor Books Inc$/)).toBeTruthy();

    const pages = group("Páginas");
    await click(pages.getByRole("checkbox", { name: "Selecionar tudo" }));
    expect(checks("Páginas")).toEqual(["false", "false", "false", "false"]);
    await click(pages.getByRole("checkbox", { name: /^Harbor Books \d/ }));
    expect(pages.getByText("1 de 3 Páginas")).toBeTruthy();
    expect(toasts().at(-1)).toContain("Agora os agentes usam 1 de 3 Páginas.");
    await toastAction("Desfazer");
    await settle(3);
    expect(checks("Páginas")).toEqual(["false", "false", "false", "false"]);
    // All of them again is no list: what is shared later is on too.
    await click(pages.getByRole("checkbox", { name: "Selecionar tudo" }));
    const [none, one, undone, all] = saved() as { pages: string[] | null }[];
    expect([none, undone, all]).toEqual([{ pages: [] }, { pages: [] }, { pages: null }]);
    expect(one?.pages).toHaveLength(1);
    await press("Pronto");
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("signing in again opens it too, as the server says it is now", async () => {
    const shared = twoClients();
    shared.adAccounts.chosen = [shared.adAccounts.items?.[0]?.id ?? ""];
    await world(shared, { search: "?connected=meta-ads&outcome=reconnected" });
    await settle(6);
    expect(within(dialog()).getByRole("heading", { name: TITLE })).toBeTruthy();
    expect(checks("Contas de anúncio")).toEqual(["mixed", "true", "false"]);
  });

  test("later it is a row of the connection's dialog, which says the choice", async () => {
    const shared = twoClients();
    shared.pages.chosen = [];
    await world(shared);
    await open();
    const row = within(dialog()).getByRole("button", { name: new RegExp(`^${TITLE}`) });
    expect(row.textContent).toContain("2 de 2 contas de anúncio e 0 de 3 Páginas");
    await click(row);
    await press("Voltar");
    expect(within(dialog()).getByRole("button", { name: /^Quem usa/ })).toBeTruthy();
  });

  test("one ad account has its own check too, and no Page says how to share one", async () => {
    const { saved } = await world(oneAccount(), { search: "?connected=meta-ads&outcome=reconnected" });
    await settle(6);
    expect(group("Contas de anúncio").getByText("1 de 1 conta de anúncio")).toBeTruthy();
    expect(checks("Contas de anúncio")).toEqual(["true"]);
    expect(dialog().textContent).toContain("Nenhuma Página foi compartilhada");
    expect(group("Páginas").getByRole("button", { name: "Reconectar" })).toBeTruthy();
    expect(group("Contas de anúncio").queryByRole("button")).toBeNull();
    await click(group("Contas de anúncio").getByRole("checkbox", { name: /^Acme Coffee/ }));
    expect(checks("Contas de anúncio")).toEqual(["false"]);
    expect(saved()).toEqual([{ adAccounts: [] }]);
  });

  test("the only one shared, off from a choice made before, can be turned on", async () => {
    const shared = oneAccount();
    shared.adAccounts.chosen = ["act_9"];
    const { saved } = await world(shared, { search: "?connected=meta-ads&outcome=reconnected" });
    await settle(6);
    expect(checks("Contas de anúncio")).toEqual(["false"]);
    await click(group("Contas de anúncio").getByRole("checkbox"));
    expect(saved()).toEqual([{ adAccounts: null }]);
  });

  test("a list Meta didn't send says so with a retry; the other one works", async () => {
    const { state } = await world(sharedByMeta(twoClients().adAccounts.items, null));
    await open();
    await press(new RegExp(`^${TITLE}`));
    expect(checks("Contas de anúncio")).toHaveLength(3);
    expect(dialog().textContent).toContain("A Meta não enviou esta lista.");
    state.connectionResources = { "conn-meta": twoClients() };
    await press("Tentar de novo");
    expect(checks("Páginas")).toHaveLength(4);
  });

  test("a save the server refuses puts the check back", async () => {
    const { api } = await world(twoClients(), { search: "?connected=meta-ads&outcome=reconnected" });
    await settle(6);
    api.connectors.setResources = async () => {
      throw new Error("down");
    };
    await click(group("Páginas").getByRole("checkbox", { name: /^Acme Coffee/ }));
    await settle(4);
    expect(checks("Páginas")).toEqual(["true", "true", "true", "true"]);
  });

  test("who doesn't manage apps reads the checks", async () => {
    await world(twoClients(), { member: true });
    await click(screen().getByRole("radio", { name: /^Equipe/ }));
    await open();
    await press(new RegExp(`^${TITLE}`));
    const all = within(dialog()).getAllByRole("checkbox");
    expect(all).toHaveLength(5);
    expect(all.every((x) => (x as HTMLButtonElement).disabled)).toBe(true);
    expect(dialog().textContent).toContain("Só quem gerencia os aplicativos muda isto.");
  });

  test("200 ad accounts: the first ones, with the Pages in sight, and a search by name, id or business for the rest", async () => {
    const { saved } = await world(manyAccounts(), { search: "?connected=meta-ads&outcome=reconnected" });
    await settle(6);
    expect(group("Contas de anúncio").getByText("200 de 200 contas de anúncio")).toBeTruthy();
    expect(checks("Contas de anúncio")).toHaveLength(7);
    expect(checks("Páginas")).toHaveLength(3);
    const search = within(dialog()).getByRole("searchbox", { name: "Buscar por nome ou ID" });
    await act(async () => fireEvent.change(search, { target: { value: "store 1" } }));
    await settle(2);
    // Stores 10 to 19 and 100 to 199, under the row that turns them all.
    expect(checks("Contas de anúncio")).toHaveLength(111);
    await click(group("Contas de anúncio").getByRole("checkbox", { name: "Selecionar tudo" }));
    expect((saved().at(-1) as { adAccounts: string[] }).adAccounts).toHaveLength(90);
    await act(async () => fireEvent.change(search, { target: { value: "zzz" } }));
    await settle(2);
    expect(dialog().textContent).toContain("Nada encontrado com “zzz”.");
    await act(async () => fireEvent.change(search, { target: { value: "" } }));
    await press("Mostrar mais 194");
    expect(checks("Contas de anúncio")).toHaveLength(201);
  });
});
