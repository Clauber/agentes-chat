import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { type ApiClient, ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { COMPACT_QUERY, DESKTOP_QUERY } from "@/components/NavDrawer";
import { setMenuLook } from "@/lib/context-menu";
import { ADA_ID, createFakeApi, ENG_ID, type FakeState, GENERAL_ID, meWithRole, ORG_ID, seedState } from "./fake-api";
import { openChannelSettings, renderApp, screen, settle } from "./render";

const win = () => window as { __agentesDesktop?: unknown; __TAURI_INTERNALS__?: unknown };
let media: { mockRestore: () => void } | null = null;
const widthIs = (query: string) => {
  media = spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({
        matches: q === query,
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
};
afterEach(() => {
  cleanup();
  media?.mockRestore();
  media = null;
  localStorage.clear();
  setMenuLook("ours");
  delete win().__agentesDesktop;
  delete win().__TAURI_INTERNALS__;
});
const toggle = () => screen().getByRole("button", { name: "Detalhes" });
const column = () => screen().queryByRole("complementary", { name: "Membros de #eng" });
const sheet = () => screen().queryByRole("dialog", { name: "Membros de #eng" });
const row = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll<HTMLElement>(".members-side__row")].find(
    (r) => r.querySelector(".members-side__label")?.textContent === name,
  ) ?? null;
const open = async (state: FakeState = seedState(), configure?: (api: ApiClient) => void) => {
  const api = createFakeApi(state);
  configure?.(api);
  const r = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(6);
  await act(async () => r.sockets.last().open());
  return { state, sockets: r.sockets, router: r.router };
};

describe("removing an agent from the members column", () => {
  const context = async (name = "Ada", keyboard = false, root = column()) => {
    const target = row(root as HTMLElement, name) as HTMLElement;
    await act(async () =>
      keyboard
        ? fireEvent.keyDown(target, { key: "F10", shiftKey: true })
        : fireEvent.contextMenu(target, { clientX: 40, clientY: 60 }),
    );
    await settle(3);
  };
  const pickRemove = async () => {
    await act(async () => fireEvent.click(screen().getByRole("menuitem", { name: "Tirar do canal" })));
    await settle(3);
  };
  const confirm = () => screen().getByRole("dialog", { name: "Tirar Ada de #eng?" });

  test("asks first, cancel preserves membership, and confirm removes only this channel membership", async () => {
    widthIs(DESKTOP_QUERY);
    const { state } = await open();
    const before = structuredClone(state.messages);
    state.channelMembers[GENERAL_ID]?.push({ type: "agent", id: ADA_ID });
    await context();
    await pickRemove();
    expect(state.calls.filter((c) => c.method === "chat.removeMember")).toHaveLength(0);
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Cancelar" })));
    await settle(2);
    expect(row(column() as HTMLElement, "Ada")).not.toBeNull();
    await context("Ada", true);
    await pickRemove();
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Tirar do canal" })));
    await settle(8);
    expect(state.calls.filter((c) => c.method === "chat.removeMember").map((c) => c.args)).toEqual([
      [ORG_ID, ENG_ID, { agentId: ADA_ID }],
    ]);
    expect(row(column() as HTMLElement, "Ada")).toBeNull();
    expect(state.channelMembers[GENERAL_ID]).toContainEqual({ type: "agent", id: ADA_ID });
    expect(state.agents.some((a) => a.id === ADA_ID)).toBe(true);
    expect(state.messages).toEqual(before);
  });

  test("an eligible agent placer can remove it without changing its reply mode or lead", async () => {
    widthIs(DESKTOP_QUERY);
    const state = seedState();
    meWithRole(state, ["post"]);
    const agent = state.agents.find((a) => a.id === ADA_ID);
    Object.assign(agent as object, { ownerUserId: "u-joao", canManage: true });
    const channel = state.channels.find((c) => c.id === ENG_ID);
    Object.assign(channel as object, { createdByUserId: "u-joao" });
    await open(state);
    await context();
    await pickRemove();
    expect(confirm()).toBeTruthy();
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Cancelar" })));
    await openChannelSettings();
    const more = screen().getByRole("button", { name: "Opções de Ada" });
    more.focus();
    await act(async () => {
      fireEvent.keyDown(more, { key: "Enter" });
      fireEvent.keyUp(more, { key: "Enter" });
    });
    await settle(2);
    expect(screen().getByRole("menuitem", { name: "Tirar do canal" })).toBeTruthy();
    expect(screen().queryByRole("menuitemcheckbox", { name: /^Responsável pelo canal/ })).toBeNull();
    expect(screen().queryByRole("menuitemradio")).toBeNull();
  });

  test("a member who neither owns nor manages the agent gets no removal entry", async () => {
    widthIs(DESKTOP_QUERY);
    const state = seedState();
    meWithRole(state, ["post"]);
    Object.assign(state.channels.find((c) => c.id === ENG_ID) as object, { createdByUserId: "u-joao" });
    Object.assign(state.agents.find((a) => a.id === ADA_ID) as object, { ownerUserId: "u-joao", canManage: false });
    await open(state);
    await context();
    expect(screen().queryByRole("menuitem", { name: "Tirar do canal" })).toBeNull();
  });

  test("the compact member sheet opens the same confirmation and stays behind it", async () => {
    widthIs(COMPACT_QUERY);
    await open();
    await act(async () => fireEvent.click(toggle()));
    await settle(2);
    await context("Ada", false, sheet());
    await pickRemove();
    expect(confirm()).toBeTruthy();
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Cancelar" })));
    await settle(2);
    expect(sheet()).not.toBeNull();
    expect(row(sheet() as HTMLElement, "Ada")).not.toBeNull();
  });

  test("the desktop bridge uses the same member menu and confirmation", async () => {
    widthIs(DESKTOP_QUERY);
    win().__agentesDesktop = { version: "0.6.0" };
    win().__TAURI_INTERNALS__ = { invoke: async (cmd: string) => (cmd === "this_mac" ? { orgs: [] } : {}) };
    const { state } = await open();
    await context();
    await pickRemove();
    expect(confirm()).toBeTruthy();
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Cancelar" })));
    await settle(2);
    expect(row(column() as HTMLElement, "Ada")).not.toBeNull();
    expect(state.calls.filter((c) => c.method === "chat.removeMember")).toHaveLength(0);
  });

  test("changing channels dismisses the pending target", async () => {
    widthIs(DESKTOP_QUERY);
    const { router, state } = await open();
    await context();
    await pickRemove();
    await act(async () =>
      router.navigate({ to: "/org/$orgId/c/$channelId", params: { orgId: ORG_ID, channelId: GENERAL_ID } }),
    );
    await settle(5);
    expect(screen().queryByRole("dialog", { name: "Tirar Ada de #eng?" })).toBeNull();
    expect(state.calls.filter((c) => c.method === "chat.removeMember")).toHaveLength(0);
  });
  test("a failed removal keeps the member and confirmation, shows an error, and allows retry", async () => {
    widthIs(DESKTOP_QUERY);
    const state = seedState();
    let attempts = 0;
    await open(state, (api) => {
      const original = api.chat.removeMember;
      api.chat.removeMember = async (...args) => {
        attempts++;
        if (attempts === 1) throw new ApiError(403, "forbidden", "Denied");
        return original(...args);
      };
    });
    const list = column() as HTMLElement;
    await context();
    await pickRemove();
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Tirar do canal" })));
    await settle(5);
    expect(row(list, "Ada")).not.toBeNull();
    expect(screen().getByRole("alert").textContent).toBeTruthy();
    expect(confirm()).toBeTruthy();
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Tirar do canal" })));
    await settle(8);
    expect(attempts).toBe(2);
    expect(row(column() as HTMLElement, "Ada")).toBeNull();
  });

  test("pending removal keeps the member visible and prevents repeated requests", async () => {
    widthIs(DESKTOP_QUERY);
    let release = () => {};
    const waits = new Promise<void>((resolve) => {
      release = resolve;
    });
    let attempts = 0;
    await open(seedState(), (api) => {
      const original = api.chat.removeMember;
      api.chat.removeMember = async (...args) => {
        attempts++;
        await waits;
        return original(...args);
      };
    });
    const list = column() as HTMLElement;
    await context();
    await pickRemove();
    const submit = within(confirm()).getByRole("button", { name: "Tirar do canal" }) as HTMLButtonElement;
    await act(async () => fireEvent.click(submit));
    await settle(2);
    expect(row(list, "Ada")).not.toBeNull();
    expect(submit.disabled).toBe(true);
    await act(async () => fireEvent.click(submit));
    expect(attempts).toBe(1);
    await act(async () => release());
    await settle(8);
    expect(row(column() as HTMLElement, "Ada")).toBeNull();
  });

  test("the details confirmation waits for both active membership reads before closing", async () => {
    widthIs(DESKTOP_QUERY);
    const state = seedState();
    meWithRole(state, ["post"]);
    Object.assign(state.channels.find((c) => c.id === ENG_ID) as object, { createdByUserId: "u-joao" });
    Object.assign(state.agents.find((a) => a.id === ADA_ID) as object, { ownerUserId: "u-joao", canManage: true });
    let changed = false;
    let releaseMembers = () => {};
    let releaseRoster = () => {};
    const membersWait = new Promise<void>((resolve) => {
      releaseMembers = resolve;
    });
    const rosterWait = new Promise<void>((resolve) => {
      releaseRoster = resolve;
    });
    await open(state, (api) => {
      const remove = api.chat.removeMember;
      const members = api.chat.members;
      const roster = api.chat.roster;
      api.chat.removeMember = async (...args) => {
        await remove(...args);
        changed = true;
      };
      api.chat.members = async (...args) => {
        if (changed && args[1] === ENG_ID) await membersWait;
        return members(...args);
      };
      api.chat.roster = async (...args) => {
        if (changed && args[1] === ENG_ID) await rosterWait;
        return roster(...args);
      };
    });
    await openChannelSettings();
    const more = screen().getByRole("button", { name: "Opções de Ada" });
    more.focus();
    await act(async () => {
      fireEvent.keyDown(more, { key: "Enter" });
      fireEvent.keyUp(more, { key: "Enter" });
    });
    await settle(2);
    await pickRemove();
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Tirar do canal" })));
    await settle(3);
    expect((within(confirm()).getByRole("button", { name: "Tirar do canal" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await act(async () => releaseMembers());
    await settle(3);
    expect(confirm()).toBeTruthy();
    await act(async () => releaseRoster());
    await settle(6);
    expect(screen().queryByRole("dialog", { name: "Tirar Ada de #eng?" })).toBeNull();
    expect(screen().queryByRole("button", { name: "Opções de Ada" })).toBeNull();
  });

  test("confirming after another session removed the agent succeeds without removing anything else", async () => {
    widthIs(DESKTOP_QUERY);
    const { state } = await open();
    await context();
    await pickRemove();
    state.channelMembers[ENG_ID] = (state.channelMembers[ENG_ID] ?? []).filter((m) => m.id !== ADA_ID);
    await act(async () => fireEvent.click(within(confirm()).getByRole("button", { name: "Tirar do canal" })));
    await settle(8);
    expect(row(column() as HTMLElement, "Ada")).toBeNull();
    expect(state.calls.filter((c) => c.method === "chat.removeMember").map((c) => c.args)).toEqual([
      [ORG_ID, ENG_ID, { agentId: ADA_ID }],
    ]);
  });

  test("message author and sidebar menus never receive the channel membership action", async () => {
    widthIs(DESKTOP_QUERY);
    await open();
    const sidebar = document.getElementById("app-nav") as HTMLElement;
    const agentLink = within(sidebar).getByRole("link", { name: /^Ada/ });
    await act(async () => fireEvent.contextMenu(agentLink, { clientX: 40, clientY: 60 }));
    await settle(2);
    expect(screen().queryByRole("menuitem", { name: "Tirar do canal" })).toBeNull();
    await act(async () => fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" }));
    const author =
      document.querySelector<HTMLElement>(".msg-line [aria-label='Perfil de Ada']") ??
      screen()
        .getAllByRole("button", { name: "Perfil de Ada" })
        .find((el) => !el.closest(".members-side"));
    expect(author).toBeTruthy();
    await act(async () => fireEvent.contextMenu(author as HTMLElement, { clientX: 40, clientY: 60 }));
    await settle(2);
    expect(screen().queryByRole("menuitem", { name: "Tirar do canal" })).toBeNull();
  });
});
