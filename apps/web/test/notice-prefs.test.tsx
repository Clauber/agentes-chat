import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ATLAS_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** Settings › Notifications: how much notifies in one choice, and each kind on its own (ADR 0071 §8). */

afterEach(cleanup);

const click = async (el: HTMLElement) => {
  await act(async () => fireEvent.click(el));
  await settle(8);
};
/** A level by its name: what it holds is said beside it, in the same choice. */
const level = (name: string) =>
  screen().getByRole("radio", { name: new RegExp(`^${name} ?(Menções|Também|Pessoas, cargos)`) });
const kind = (name: string) => screen().getByRole("switch", { name });
const on = (el: HTMLElement) => el.getAttribute("aria-checked") === "true";

test("only people leaves on what people say and what waits; one kind changed by hand is my own mix", async () => {
  await renderApp(`/org/${ORG_ID}/settings/notifications`, { api: createFakeApi(seedState()) });
  await settle(8);
  expect(on(level("Pessoas e agentes"))).toBe(true);

  await click(level("Pessoas"));
  const names = ["Menções", "Mensagens diretas", "Esperando você", "Mensagens diretas de agentes"];
  expect(names.map((n) => on(kind(n)))).toEqual([true, true, true, false]);
  expect(on(kind("Resultados de rotinas"))).toBe(false);

  await click(kind("Mensagens diretas de agentes"));
  expect(["Pessoas", "Pessoas e agentes", "Tudo"].some((n) => on(level(n)))).toBe(false);
  screen().getByText(/^Personalizado/);
});

test("people, roles and agents are picked together in one list, and the page says who and opens it again", async () => {
  const state = seedState();
  await renderApp(`/org/${ORG_ID}/settings/notifications`, { api: createFakeApi(state) });
  await settle(8);
  const dialog = () => within(screen().getByRole("dialog", { name: "Receber notificações de" }));
  const save = () => dialog().getByRole("button", { name: "Salvar" });
  const box = (name: RegExp) => dialog().getByRole("checkbox", { name });
  await click(level("Selecionados"));
  // Nobody would be silence: there is nothing to save yet, and leaving changes nothing.
  expect(save()).toHaveProperty("disabled", true);
  await click(box(/^João/));
  await click(dialog().getByRole("button", { name: "Cancelar" }));
  expect(on(level("Pessoas e agentes"))).toBe(true);

  await click(level("Selecionados"));
  await click(box(/^Atlas/));
  // One kind alone, then a search: what was picked before stays picked.
  await click(dialog().getByRole("radio", { name: /^Pessoas/ }));
  expect(dialog().queryByRole("checkbox", { name: /^Atlas/ })).toBeNull();
  await click(box(/^João/));
  await click(dialog().getByRole("radio", { name: "Tudo" }));
  await act(async () => fireEvent.change(dialog().getByRole("searchbox"), { target: { value: "atl" } }));
  expect(dialog().getAllByRole("checkbox")).toHaveLength(1);
  dialog().getByText("2 selecionados");
  await click(save());
  const saved = () => state.calls.filter((c) => c.method === "notifications.setPrefFrom").map((c) => c.args[1]);
  const both = { allPeople: false, allAgents: false, roleIds: [], userIds: ["u-joao"], agentIds: [ATLAS_ID] };
  expect(saved()).toEqual([both]);
  expect(on(level("Selecionados"))).toBe(true);
  const listed = () => within(screen().getByRole("list", { name: "Receber notificações de" })).getAllByRole("listitem");
  expect(listed().map((li) => li.textContent)).toEqual([expect.stringMatching(/João/), expect.stringMatching(/Atlas/)]);

  // Every agent takes Atlas's place: each of them is in, and none can be left out alone.
  await click(screen().getByRole("button", { name: "Editar" }));
  await click(dialog().getByText("Todos os agentes"));
  expect(on(box(/^Atlas/))).toBe(true);
  expect(box(/^Atlas/)).toHaveProperty("disabled", true);
  await click(save());
  expect(saved().at(-1)).toEqual({ ...both, allAgents: true, agentIds: [] });
});

test("only the kinds of whoever was picked keep their switches", async () => {
  const state = seedState();
  await renderApp(`/org/${ORG_ID}/settings/notifications`, { api: createFakeApi(state) });
  await settle(8);
  await click(level("Selecionados"));
  await click(screen().getByRole("checkbox", { name: /^Atlas/ }));
  await click(screen().getByRole("button", { name: "Salvar" }));
  kind("Mensagens diretas de agentes");
  kind("Esperando você");
  expect(screen().queryByRole("switch", { name: "Mensagens diretas" })).toBeNull();
});
