import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { Memory } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, LODI_ID, meWithRole, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** "Suas instruções" and "Instruções para todos" on the right hand's page (ADR 0137). */

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

/** A rule of the right hand's as the server lists it to the viewer. */
const rule = (id: string, text: string, at: string): Memory => ({
  ...(seedState().memories[0] as Memory),
  id,
  agentId: LODI_ID,
  kind: "rule",
  text,
  onlyYou: true,
  removable: true,
  archived: false,
  origin: { by: "person", name: "Walter", channel: null, at },
});

const member = () => {
  const state = withRightHand(seedState(), {
    ownerUserId: "u-joao",
    canManage: false,
    canEdit: false,
    canWrite: false,
    instructions: "Assine como o time da Acme.",
  });
  meWithRole(state, []);
  return state;
};
const open = async (state: FakeState, query = "") => {
  await renderApp(`/org/${ORG_ID}/agents/${LODI_ID}${query}`, { api: createFakeApi(state) });
  await settle(8);
};
const press = async (name: string | RegExp, within_: ReturnType<typeof within> = screen()) => {
  await act(async () => fireEvent.click(within_.getByRole("button", { name })));
  await settle(4);
};
const write = (name: string, value: string) =>
  act(async () => fireEvent.change(mine().getByRole("textbox", { name }), { target: { value } }));
const mine = () => within(screen().getByRole("dialog", { name: "Suas instruções" }));

test("a member reads what they said in the DM, adds one, changes it and takes one back with Undo", async () => {
  const state = member();
  state.memories.push(rule("said", "Me responda sempre em português.", "2026-12-01T10:00:00.000Z"));
  await open(state);
  expect(screen().queryByRole("button", { name: /^Instruções para todos/ })).toBeNull();
  const row = screen().getByRole("button", { name: /^Suas instruções/ });
  expect(row.closest(".ac-setrow")?.textContent).toContain("Só você vê e muda");
  await press(/^Suas instruções/);
  const texts = () =>
    mine()
      .queryAllByRole("listitem")
      .map((li) => li.querySelector("span")?.textContent);
  expect(texts()).toEqual(["Me responda sempre em português."]);

  const add = () => mine().getByRole("button", { name: "Adicionar" }) as HTMLButtonElement;
  expect(add().disabled).toBe(true);
  await act(async () =>
    fireEvent.change(mine().getByRole("textbox", { name: "Nova instrução" }), {
      target: { value: " Comece pelo próximo passo. " },
    }),
  );
  await press("Adicionar", mine());
  expect(state.calls.find((c) => c.method === "memory.addOwnInstruction")?.args).toEqual([
    ORG_ID,
    "Comece pelo próximo passo.",
  ]);
  expect(texts()).toEqual(["Comece pelo próximo passo.", "Me responda sempre em português."]);
  // Ready for the next one.
  expect(document.activeElement === mine().getByRole("textbox", { name: "Nova instrução" })).toBe(true);

  const first = () => within(mine().getAllByRole("listitem")[0] as HTMLElement);
  await press("Editar", first());
  await act(async () =>
    fireEvent.change(first().getByRole("textbox", { name: "Editar instrução" }), {
      target: { value: "Comece pelo resultado." },
    }),
  );
  await press("Salvar", first());
  expect(texts()).toEqual(["Comece pelo resultado.", "Me responda sempre em português."]);

  await press("Remover", first());
  expect(texts()).toEqual(["Me responda sempre em português."]);
  await press("Desfazer");
  expect(texts()).toEqual(["Comece pelo resultado.", "Me responda sempre em português."]);
});

test("on the keyboard, Cancel and Save give the focus back to that instruction's Edit, never to its Remove", async () => {
  const state = member();
  state.memories.push(rule("said", "Me responda sempre em português.", "2026-12-01T10:00:00.000Z"));
  await open(state);
  await press(/^Suas instruções/);
  await press("Editar", mine());
  const cancel = mine().getByRole("button", { name: "Cancelar" });
  cancel.focus();
  await press("Cancelar", mine());
  expect(cancel.isConnected).toBe(false);
  const edit = () => mine().getByRole("button", { name: "Editar" });
  expect(document.activeElement === edit()).toBe(true);
  await press("Editar", mine());
  await write("Editar instrução", "Me responda em português.");
  await press("Salvar", mine());
  expect(document.activeElement === edit()).toBe(true);
});

test("both fields grow with the text, so a long one is read whole while it is changed", async () => {
  const height = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "scrollHeight");
  Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
    configurable: true,
    get(this: HTMLTextAreaElement) {
      return 20 * this.value.split("\n").length;
    },
  });
  try {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `Linha ${i + 1}`).join("\n");
    const state = member();
    state.memories.push(rule("said", lines(6), "2026-12-01T10:00:00.000Z"));
    await open(state);
    await press(/^Suas instruções/);
    const box = (name: string) => mine().getByRole("textbox", { name }).style.height;
    await write("Nova instrução", lines(9));
    expect(box("Nova instrução")).toBe("180px");
    await press("Editar", mine());
    expect(box("Editar instrução")).toBe("120px");
  } finally {
    if (height) Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", height);
    else Reflect.deleteProperty(HTMLTextAreaElement.prototype, "scrollHeight");
  }
});

test("over the workspace's instructions a member can't change, their own stand in a card apart, with how many", async () => {
  const state = member();
  state.memories.push(rule("said", "Me responda sempre em português.", "2026-12-01T10:00:00.000Z"));
  await open(state, "?tab=instructions");
  const everyones = screen().getByRole("region", { name: "Instruções para todos" });
  expect(everyones.textContent).toContain("time da Acme");
  expect(everyones.textContent).toContain("Só admins mudam, porque Lodi segue isso com todo mundo");
  const row = screen().getByRole("button", { name: /^Suas instruções/ });
  expect(everyones.contains(row)).toBe(false);
  expect(row.closest(".ac-setrow")?.textContent).toContain("1");
});

test("with none for everyone and none of their own, a member reads that and not what only an admin can do", async () => {
  const state = member();
  const lodi = state.agents.find((a) => a.id === LODI_ID);
  if (lodi) lodi.instructions = "";
  await open(state, "?tab=instructions");
  expect(screen().getByRole("region", { name: "Instruções para todos" }).textContent).toContain(
    "Nenhuma instrução para todos ainda.",
  );
  expect(document.body.textContent).not.toContain("Diga como deve trabalhar");
  await press(/^Suas instruções/);
  expect(mine().getByText(/^Nenhuma ainda/)).toBeTruthy();
  expect(mine().getByText(/^Por exemplo: Responda em tópicos curtos/)).toBeTruthy();
});

test("an administrator has both rows, each saying whose it is, and the workspace's opens its tab", async () => {
  await open(withRightHand(seedState()));
  const group = (name: RegExp) =>
    screen().getByRole("button", { name }).closest(".rh-group")?.querySelector(".ac-grouphead__title")?.textContent;
  expect(group(/^Suas instruções/)).toBe("Só para você");
  expect(group(/^Instruções para todos/)).toContain("Para todo o workspace");
  await press(/^Instruções para todos/);
  await settle(4);
  expect(screen().getByRole("textbox", { name: "Instruções" })).toBeTruthy();
  expect(document.body.textContent).toContain("O Lodi de cada pessoa daqui segue");
});

test("on the Memory tab the same row stands for them, and the list of rules holds none of them", async () => {
  const state = member();
  state.memories.push(rule("said", "Me responda sempre em português.", "2026-12-01T10:00:00.000Z"));
  await open(state, "?tab=memory");
  expect(document.body.textContent).not.toContain("Me responda sempre em português.");
  await press(/^Suas instruções/);
  expect(mine().getByText("Me responda sempre em português.")).toBeTruthy();
});

test("together they hold as much as an agent's instructions: the field says when one more is too long", async () => {
  const state = member();
  for (let i = 0; i < 7; i++) state.memories.push(rule(`r${i}`, "a".repeat(7_142), "2026-12-01T10:00:00.000Z"));
  await open(state);
  await press(/^Suas instruções/);
  await act(async () =>
    fireEvent.change(mine().getByRole("textbox", { name: "Nova instrução" }), { target: { value: "Dez letras" } }),
  );
  expect((mine().getByRole("button", { name: "Adicionar" }) as HTMLButtonElement).disabled).toBe(true);
});
