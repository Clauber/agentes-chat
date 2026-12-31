import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { CallView } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { openMenu } from "./catalog";
import { ADA_ID, ATLAS_ID, createFakeApi, NOW, ORG_ID, seedDm, seedState } from "./fake-api";
import { fakeVoiceCalls } from "./fakes/calls";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

const click = async (el: HTMLElement) => {
  await act(async () => fireEvent.click(el));
  await settle(8);
};

const atlas = (joinedAt: string | null): CallView["participants"][number] => ({
  kind: "agent",
  id: ATLAS_ID,
  guest: true,
  state: joinedAt ? "in" : "joining",
  voice: "on",
  joinedAt,
});

/** In my direct call with Ada, on its page, Atlas brought into it (`joinedAt` null: still on the way). */
async function inCall({
  joinedAt = null as string | null,
  came = true,
  guest = false,
  change = (_: ReturnType<typeof seedState>) => {},
} = {}) {
  const state = seedState();
  change(state);
  const channelId = seedDm(state, { type: "agent", id: ADA_ID });
  const call: CallView = {
    id: "call-ada",
    channelId,
    kind: "dm",
    state: "live",
    startedAt: NOW.toISOString(),
    endedAt: null,
    endReason: null,
    ...(guest && { guest: true as const }),
    participants: [
      { kind: "agent", id: ADA_ID, state: "in", voice: "on", joinedAt: NOW.toISOString() },
      ...(came ? [atlas(joinedAt)] : []),
    ],
  };
  state.voiceCalls = fakeVoiceCalls({ visits: true, live: [call] });
  const r = await renderApp(`/org/${ORG_ID}/call/${channelId}`, { api: createFakeApi(state) });
  await settle(6);
  const socket = r.sockets.sockets.find((s) => s.url.includes("/api/ws")) ?? r.sockets.last();
  await act(async () => socket.open());
  await click(screen().getByRole("button", { name: "Entrar" }));
  return { state };
}

const taken = (state: ReturnType<typeof seedState>) =>
  state.calls.filter((c) => c.method === "calls.removeAgent").map((c) => c.args[1]);
describe("an agent that comes into another agent's direct call", () => {
  test("its tile's menu says it isn't of this conversation and takes it out while it comes", async () => {
    const { state } = await inCall();
    const menu = await openMenu("Ações para Atlas");
    expect(menu.textContent).toContain("Não está nesta conversa");
    await click(within(menu).getByRole("menuitem", { name: "Tirar da chamada" }));
    expect(taken(state)).toEqual([ATLAS_ID]);
  });

  test("once there, its tile alone says it came in, and the same menu takes it out", async () => {
    const { state } = await inCall({ joinedAt: NOW.toISOString() });
    expect(document.querySelector(`[data-call-identity="a:${ATLAS_ID}"]`)).toBeTruthy();
    expect(document.querySelector(".call-notice")).toBeNull();
    await click(within(await openMenu("Ações para Atlas")).getByRole("menuitem", { name: "Tirar da chamada" }));
    expect(taken(state)).toEqual([ATLAS_ID]);
  });

  test("it goes out too when I may no longer talk to it", async () => {
    const { state } = await inCall({
      joinedAt: NOW.toISOString(),
      change: (s) => {
        const atlas = s.agents.find((a) => a.id === ATLAS_ID);
        if (atlas) atlas.audience = { mode: "people", userIds: [], roleIds: [] };
        const org = s.me?.organizations[0];
        if (org) org.role = "member";
      },
    });
    const menu = await openMenu("Ações para Atlas");
    expect(within(menu).queryByRole("menuitem", { name: "Parar de falar" })).toBeNull();
    await click(within(menu).getByRole("menuitem", { name: "Tirar da chamada" }));
    expect(taken(state)).toEqual([ATLAS_ID]);
  });

  test("a guest of the call takes it out nowhere", async () => {
    await inCall({ guest: true, joinedAt: NOW.toISOString() });
    const menu = await openMenu("Ações para Atlas");
    expect(within(menu).queryByRole("menuitem", { name: "Tirar da chamada" })).toBeNull();
  });

  test("the invite list offers it as any other agent, by what it does", async () => {
    await inCall({ came: false });
    await click(screen().getByRole("button", { name: "Convidar" }));
    expect(within(screen().getByRole("dialog")).getByRole("button", { name: /^Atlas/ }).textContent).toBe("AtlasOps");
  });
});
