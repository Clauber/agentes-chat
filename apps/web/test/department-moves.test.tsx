import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, ATLAS_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});
const DEST = "00000000-0000-4000-8000-0000000000e1";
const SOURCE = "00000000-0000-4000-8000-0000000000e2";
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(3);
};
async function start(destination: string[] = []) {
  const state = seedState();
  state.agentGroups = [
    { id: SOURCE, name: "Origem", agentIds: [ADA_ID, ATLAS_ID].filter((id) => !destination.includes(id)) },
    { id: DEST, name: "Destino", agentIds: destination },
  ];
  const api = createFakeApi(state);
  localStorage.setItem("agentes.team.view", "sectors");
  await renderApp(`/org/${ORG_ID}/team`, { api });
  await settle(8);
  return { state, api };
}
const moves = (state: ReturnType<typeof seedState>) => state.calls.filter((c) => c.method === "agentGroups.move");
const selected = (name: string) => screen().getByRole("checkbox", { name: `Selecionar ${name}` });
const dialog = () => screen().getByRole("dialog", { name: "Mover para setor" });
async function choose(name: string) {
  const input = within(dialog()).getByRole("combobox");
  input.focus();
  await act(async () => fireEvent.keyDown(input, { key: "Enter" }));
  await click(screen().getByRole("option", { name }));
}
async function drop(name: string, destination: string) {
  const source = within(screen().getByRole("region", { name: "Origem" })).getByRole("link", { name });
  const target = screen().getByRole("region", { name: destination });
  const dataTransfer = { setData: () => {}, effectAllowed: "", dropEffect: "" };
  await act(async () => fireEvent.dragStart(source, { dataTransfer }));
  await act(async () => fireEvent.dragOver(target, { dataTransfer }));
  await act(async () => fireEvent.drop(target, { dataTransfer }));
  await settle(3);
}

test("selection survives filtering, starts without a destination, and Cancel writes nothing", async () => {
  const { state } = await start();
  await click(selected("Ada"));
  await click(selected("Atlas"));
  await act(async () => fireEvent.change(screen().getByRole("searchbox"), { target: { value: "Ada" } }));
  await click(screen().getByRole("button", { name: "Mover para setor" }));
  expect(within(dialog()).getByText("Ada, Atlas")).toBeTruthy();
  expect(
    within(dialog())
      .getByRole("button", { name: /Aplicar/ })
      .hasAttribute("disabled"),
  ).toBe(true);
  await choose("Destino");
  expect(within(dialog()).getByRole("status").textContent).toBe("Mover 2 agentes para Destino");
  await click(within(dialog()).getByRole("button", { name: "Cancelar" }));
  expect(moves(state)).toHaveLength(0);
  expect(selected("Ada").getAttribute("aria-checked")).toBe("true");
});

test("a selected drag confirms its concrete count before moving each agent", async () => {
  const { state } = await start();
  await click(selected("Ada"));
  await click(selected("Atlas"));
  await drop("Ada", "Destino");
  expect(moves(state)).toHaveLength(0);
  expect(within(dialog()).getByRole("status").textContent).toBe("Mover 2 agentes para Destino");
  await click(within(dialog()).getByRole("button", { name: "Aplicar a 2 agentes" }));
  await settle(8);
  expect(moves(state).map((c) => c.args.slice(1))).toEqual([
    [ADA_ID, { groupId: DEST, index: undefined }],
    [ATLAS_ID, { groupId: DEST, index: undefined }],
  ]);
  expect(state.agentGroups?.find((g) => g.id === DEST)?.agentIds).toEqual([ADA_ID, ATLAS_ID]);
  expect(within(dialog()).getByRole("status").textContent).toBe("Movidos 2 de 2");
});

test("a same-department drop and a cancelled drag preserve the previous selection", async () => {
  const { state } = await start();
  await click(selected("Atlas"));
  await drop("Ada", "Origem");
  expect(moves(state)).toHaveLength(0);
  expect(screen().queryByRole("dialog")).toBeNull();
  expect(state.agentGroups?.find((g) => g.id === SOURCE)?.agentIds).toEqual([ADA_ID, ATLAS_ID]);
  expect(selected("Atlas").getAttribute("aria-checked")).toBe("true");
  expect(selected("Ada").getAttribute("aria-checked")).toBe("false");

  await drop("Ada", "Destino");
  expect(within(dialog()).getByRole("status").textContent).toBe("Mover 1 agente para Destino");
  await click(within(dialog()).getByRole("button", { name: "Cancelar" }));
  expect(moves(state)).toHaveLength(0);
  expect(selected("Atlas").getAttribute("aria-checked")).toBe("true");
  expect(selected("Ada").getAttribute("aria-checked")).toBe("false");
});

test("a destination deleted after confirmation opens never becomes no department", async () => {
  const { state } = await start();
  await drop("Ada", "Destino");
  state.agentGroups = state.agentGroups?.filter((g) => g.id !== DEST);
  await click(within(dialog()).getByRole("button", { name: "Aplicar a 1 agente" }));
  await settle(8);
  expect(moves(state)).toHaveLength(0);
  expect(within(dialog()).getByRole("status").textContent).toContain("não está mais disponível");
});

test("an agent already at the destination is excluded from the confirmed total and marked unchanged", async () => {
  const { state } = await start([ATLAS_ID]);
  await click(selected("Ada"));
  await click(selected("Atlas"));
  await click(screen().getByRole("button", { name: "Mover para setor" }));
  await choose("Destino");
  await click(within(dialog()).getByRole("button", { name: "Aplicar a 1 agente" }));
  await settle(8);
  expect(moves(state).map((c) => c.args[1])).toEqual([ADA_ID]);
  expect(within(dialog()).getByRole("status").textContent).toBe("Movidos 1 de 1");
  expect(within(dialog()).getByText("Atlas: Já está neste setor")).toBeTruthy();
});

test("a refreshed membership never expands the confirmed pending set", async () => {
  const { state } = await start([ATLAS_ID]);
  await click(selected("Ada"));
  await click(selected("Atlas"));
  await click(screen().getByRole("button", { name: "Mover para setor" }));
  await choose("Destino");
  expect(within(dialog()).getByRole("status").textContent).toBe("Mover 1 agente para Destino");
  state.agentGroups = [
    { id: SOURCE, name: "Origem", agentIds: [ADA_ID, ATLAS_ID] },
    { id: DEST, name: "Destino", agentIds: [] },
  ];
  await click(within(dialog()).getByRole("button", { name: "Aplicar a 1 agente" }));
  await settle(8);
  expect(moves(state).map((c) => c.args[1])).toEqual([ADA_ID]);
  expect(state.agentGroups?.find((g) => g.id === SOURCE)?.agentIds).toEqual([ATLAS_ID]);
  expect(within(dialog()).getByText("Atlas: Não movido")).toBeTruthy();
  await click(within(dialog()).getAllByRole("button", { name: "Fechar" })[0] as HTMLElement);
  expect(selected("Atlas").getAttribute("aria-checked")).toBe("true");
});

test("a partial response reports the actual count and leaves the rejected agent selected", async () => {
  const { state, api } = await start();
  const move = api.agentGroups.move;
  api.agentGroups.move = async (orgId, agentId, input) => {
    if (agentId === ATLAS_ID) throw new Error("refused");
    return move(orgId, agentId, input);
  };
  await click(selected("Ada"));
  await click(selected("Atlas"));
  await drop("Ada", "Destino");
  await click(within(dialog()).getByRole("button", { name: "Aplicar a 2 agentes" }));
  await settle(8);
  expect(within(dialog()).getByRole("status").textContent).toBe("Movidos 1 de 2");
  expect(state.agentGroups?.find((g) => g.id === DEST)?.agentIds).toEqual([ADA_ID]);
  expect(state.agentGroups?.find((g) => g.id === SOURCE)?.agentIds).toEqual([ATLAS_ID]);
  expect(within(dialog()).getByText("Atlas: Não movido")).toBeTruthy();
  await click(within(dialog()).getAllByRole("button", { name: "Fechar" })[0] as HTMLElement);
  expect(selected("Atlas").getAttribute("aria-checked")).toBe("true");
  expect(selected("Ada").getAttribute("aria-checked")).toBe("false");
});
