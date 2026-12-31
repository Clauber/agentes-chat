import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/** Ada's DM, with what she said there, opened after she left the team. */
async function open(former: { deleted?: boolean; canManage?: boolean } = {}) {
  const state = seedState();
  seedDm(state, { type: "agent", id: ADA_ID }, { body: "The report is ready." });
  const api = createFakeApi(state);
  await api.agents.archive(ORG_ID, ADA_ID);
  Object.assign(state.former?.[0] ?? {}, former);
  await renderApp(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, { api });
  await settle(8);
  return state;
}
const field = () => screen().queryByRole("combobox", { name: "Mensagem para Ada" });
const restore = () => screen().queryByRole("button", { name: "Restaurar" });

test("an archived agent's DM stays to read, with that in the field's place, and who manages it brings it back", async () => {
  const state = await open();
  expect(screen().getByText("The report is ready.")).toBeTruthy();
  expect(screen().getByRole("heading", { level: 1, name: "Ada" })).toBeTruthy();
  expect(screen().getByText("Este agente foi arquivado.")).toBeTruthy();
  expect(field()).toBeNull();
  // A DM still: its messages stand where they did, with no face beside them.
  expect(document.querySelectorAll(".ac-msg .ac-avatar").length).toBe(0);

  const back = restore();
  if (!back) throw new Error("no way back");
  await act(async () => fireEvent.click(back));
  await settle(8);
  expect(state.agents.some((a) => a.id === ADA_ID)).toBe(true);
  expect(screen().queryByText("Este agente foi arquivado.")).toBeNull();
  expect(field()).not.toBeNull();
});

test("who doesn't manage it reads that alone", async () => {
  await open({ canManage: false });
  expect(screen().getByText("Este agente foi arquivado.")).toBeTruthy();
  expect(restore()).toBeNull();
});

test("in a channel, an archived agent's face doesn't say it is free", async () => {
  const state = seedState();
  const api = createFakeApi(state);
  const badges = () => document.querySelectorAll(".ac-msg .ac-avatar--agent .ac-avatar__badge").length;
  const faces = () => document.querySelectorAll(".ac-msg .ac-avatar--agent").length;
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(8);
  const before = { faces: faces(), badges: badges() };
  expect(before.badges).toBeGreaterThan(0);
  cleanup();

  for (const a of [...state.agents]) await api.agents.archive(ORG_ID, a.id);
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(8);
  expect(faces()).toBe(before.faces);
  expect(badges()).toBe(0);
});
