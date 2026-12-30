import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import {
  type ApiClient,
  ApiProvider,
  type IssuesView,
  keys,
  type SidebarItem,
  type SidebarView,
  useIssuesView,
  useSetIssuesView,
  useSetSidebarView,
  useSidebarView,
} from "@agenteschat/client";
import { ISSUES_VIEW_DEFAULT } from "@agenteschat/client/lib/issues-view";
import { sidebarItemOrder } from "@agenteschat/client/lib/sidebar-items";
import { SIDEBAR_VIEW_DEFAULT } from "@agenteschat/client/lib/sidebar-view";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, renderHook, waitFor, within } from "@testing-library/react";
import {
  ADA_ID,
  createFakeApi,
  ENG_ID,
  type FakeState,
  GENERAL_ID,
  LODI_ID,
  ORG_ID,
  seedState,
  withRightHand,
} from "./fake-api";
import { createFakeAuth } from "./fake-auth";
import type { createFakeAccess } from "./fakes/access";
import { openChannelSettings, renderApp, screen, settle } from "./render";

/*
 * A form that starts from saved data, opened before that data is here (still on its way, or failed): nothing in it can
 * be changed, so nothing saves over what is there.
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const click = async (el: Element, rounds = 6) => {
  await act(async () => fireEvent.click(el));
  await settle(rounds);
};
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
/** Past the pause after which a text saves by itself. */
const pause = () => act(() => new Promise((done) => setTimeout(done, 900)));
const sent = (state: FakeState, method: string) => state.calls.filter((c) => c.method === method).map((c) => c.args);
const retry = (inside: HTMLElement = document.body) =>
  within(inside).getAllByRole("button", { name: "Tentar de novo" })[0] as HTMLElement;

/** `read`, held until `answer()`, or failing until `heal()`. */
function held<A extends unknown[], R>(read: (...args: A) => Promise<R>, how: "slow" | "fails") {
  let open = () => {};
  const gate = new Promise<void>((done) => {
    open = done;
  });
  let down = how === "fails";
  return {
    read: async (...args: A) => {
      if (how === "slow") await gate;
      if (down) throw new Error("no answer");
      return read(...args);
    },
    answer: async () => {
      open();
      await settle(8);
    },
    heal: () => {
      down = false;
    },
  };
}

describe("Settings › Workspace", () => {
  const open = async (how: "slow" | "fails") => {
    const state = seedState({ context: "Acme builds an app for clinics." });
    const api = createFakeApi(state);
    const settings = held(api.orgs.settings, how);
    api.orgs.settings = settings.read;
    await renderApp(`/org/${ORG_ID}/settings`, { api });
    await settle(8);
    return { state, api, settings };
  };
  const context = () => screen().queryByLabelText<HTMLTextAreaElement>("Contexto do workspace");
  const name = () => document.querySelector<HTMLInputElement>("#set-name");

  test("its data failed: why and Try again in place of the fields, then the saved values, and only what changed is sent", async () => {
    const { state, settings } = await open("fails");
    expect(Boolean(context())).toBe(false);
    expect(Boolean(name())).toBe(false);
    expect(Boolean(screen().queryByRole("combobox", { name: "Fuso horário" }))).toBe(false);
    // What doesn't come from it stays in reach.
    expect(screen().getByRole("button", { name: /Apagar/ })).toBeTruthy();
    settings.heal();
    await click(retry());
    expect(context()?.value).toBe("Acme builds an app for clinics.");
    await type(name() as HTMLElement, "Acme Labs");
    await act(async () => fireEvent.blur(name() as HTMLElement));
    await settle(4);
    expect(sent(state, "orgs.updateSettings")).toEqual([[ORG_ID, { name: "Acme Labs" }]]);
  });

  test("its data on its way: no field yet, then the saved text, which a change starts from", async () => {
    const { state, settings } = await open("slow");
    expect(Boolean(context())).toBe(false);
    expect(Boolean(name())).toBe(false);
    await settings.answer();
    expect(context()?.value).toBe("Acme builds an app for clinics.");
    await type(context() as HTMLElement, "Acme builds an app for clinics. Never on Sundays.");
    await pause();
    expect(sent(state, "orgs.updateSettings")).toEqual([
      [ORG_ID, { context: "Acme builds an app for clinics. Never on Sundays." }],
    ]);
  });

  test("changed elsewhere since the form was drawn: the fields follow, and leaving one untouched sends nothing", async () => {
    const { state, settings } = await open("slow");
    await settings.answer();
    const elsewhere = async (nextName: string, nextContext: string) => {
      const org = state.me?.organizations[0];
      if (org) org.name = nextName;
      state.context = nextContext;
      // A save of my own reads the settings again.
      await click(screen().getByRole("switch", { name: "Agentes conferem o que o time já fez" }));
    };
    const leave = async () => {
      for (const field of [name(), context()] as HTMLElement[])
        await act(async () => {
          fireEvent.focus(field);
          fireEvent.blur(field);
        });
      await settle(4);
    };
    await elsewhere("Acme Labs", "Acme runs clinics.");
    await leave();
    expect([name()?.value, context()?.value]).toEqual(["Acme Labs", "Acme runs clinics."]);
    expect(sent(state, "orgs.updateSettings")).toEqual([[ORG_ID, { actionCheck: false }]]);
    // The same after a change of mine: once saved, what I typed is no longer mine to send.
    await type(name() as HTMLElement, "Acme Clinics");
    await type(context() as HTMLElement, "Acme runs clinics in Porto.");
    await leave();
    await elsewhere("Acme Group", "Acme runs clinics in Lisbon.");
    await leave();
    expect([name()?.value, context()?.value]).toEqual(["Acme Group", "Acme runs clinics in Lisbon."]);
    expect(sent(state, "orgs.updateSettings").map((args) => args[1])).toEqual([
      { actionCheck: false },
      { name: "Acme Clinics" },
      { context: "Acme runs clinics in Porto." },
      { actionCheck: true },
    ]);
  });

  test("a save that fails keeps what was typed, and leaving the field sends it again", async () => {
    const { state, api, settings } = await open("slow");
    await settings.answer();
    const save = held(api.orgs.updateSettings, "fails");
    api.orgs.updateSettings = save.read;
    await type(context() as HTMLElement, "Acme runs clinics in Porto.");
    await act(async () => fireEvent.blur(context() as HTMLElement));
    await settle(6);
    expect(context()?.value).toBe("Acme runs clinics in Porto.");
    save.heal();
    await act(async () => fireEvent.blur(context() as HTMLElement));
    await settle(6);
    expect(state.context).toBe("Acme runs clinics in Porto.");
  });

  test("the context put back as it was while its save is on its way goes too", async () => {
    const { state, api, settings } = await open("slow");
    await settings.answer();
    const save = api.orgs.updateSettings;
    let answer = () => {};
    const gate = new Promise<void>((done) => {
      answer = done;
    });
    api.orgs.updateSettings = async (...args) => {
      const saved = await save(...args);
      await gate;
      return saved;
    };
    await type(context() as HTMLElement, "Acme runs clinics in Porto.");
    await act(async () => fireEvent.blur(context() as HTMLElement));
    await settle(4);
    await type(context() as HTMLElement, "Acme builds an app for clinics.");
    await pause();
    await act(async () => answer());
    await settle(8);
    expect(state.context).toBe("Acme builds an app for clinics.");
    expect(context()?.value).toBe("Acme builds an app for clinics.");
  });

  test("the name's save fails with another change on its way: the name stays typed and goes again", async () => {
    const { state, api, settings } = await open("slow");
    await settings.answer();
    const save = held(api.orgs.updateSettings, "fails");
    api.orgs.updateSettings = save.read;
    await type(name() as HTMLElement, "Acme Labs");
    await act(async () => {
      fireEvent.blur(name() as HTMLElement);
      fireEvent.click(screen().getByRole("switch", { name: "Agentes conferem o que o time já fez" }));
    });
    await settle(6);
    expect(name()?.value).toBe("Acme Labs");
    save.heal();
    await act(async () => fireEvent.blur(name() as HTMLElement));
    await settle(6);
    expect(sent(state, "orgs.updateSettings")).toEqual([[ORG_ID, { name: "Acme Labs" }]]);
  });
});

test("the first run's About you: saved over nothing it hasn't read", async () => {
  const state = withRightHand(seedState({ agents: [], context: "Quero ajuda com: Finanças." }), {
    setup: { role: null, done: [] },
  });
  state.members = state.members.slice(0, 1);
  const org = state.me?.organizations[0];
  if (org) org.mode = "personal";
  state.aiStatus = { any: true, agents: [{ agentId: LODI_ID, state: "ready" }] };
  const api = createFakeApi(state);
  const settings = held(api.orgs.settings, "fails");
  api.orgs.settings = settings.read;
  await renderApp(`/org/${ORG_ID}/dm/agent/${LODI_ID}`, { api });
  await settle(12);
  await click(screen().getByRole("button", { name: "Contar" }));
  const dialog = screen().getByRole("dialog", { name: "Com o que você quer ajuda?" });
  expect(Boolean(within(dialog).queryByRole("button", { name: "Finanças" }))).toBe(false);
  expect(Boolean(within(dialog).queryByRole("textbox"))).toBe(false);
  expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(true);
  settings.heal();
  await click(retry(dialog));
  expect(within(dialog).getByRole("button", { name: "Finanças" }).getAttribute("aria-pressed")).toBe("true");
});

describe("my profile", () => {
  const open = async (how: "slow" | "fails") => {
    const state = seedState();
    const me = state.members.find((m) => m.userId === state.me?.user.id);
    if (me) me.timezone = "Europe/Lisbon";
    const api = createFakeApi(state);
    const members = held(api.orgs.members, how);
    api.orgs.members = members.read;
    const { auth, calls } = createFakeAuth();
    const { services } = await renderApp(`/org/${ORG_ID}/settings/account`, { api, auth });
    await settle(8);
    await click(screen().getByRole("button", { name: /^Walter/ }));
    return {
      state,
      members,
      calls,
      services,
      dialog: screen().getByRole("dialog", { name: "Seu perfil neste workspace" }),
    };
  };

  test("the people list failed: no field and no Save, then my own zone, kept when only the name changes", async () => {
    const { state, members, dialog } = await open("fails");
    expect(Boolean(within(dialog).queryByRole("textbox"))).toBe(false);
    expect(Boolean(within(dialog).queryByRole("combobox", { name: "Fuso horário" }))).toBe(false);
    expect(Boolean(within(dialog).queryByRole("button", { name: "Salvar" }))).toBe(false);
    members.heal();
    await click(retry(dialog));
    expect(within(dialog).getByRole("combobox", { name: "Fuso horário" }).textContent).toContain("Lisboa");
    await type(within(dialog).getByLabelText("Seu nome"), "Walter Lima");
    await click(within(dialog).getByRole("button", { name: "Salvar" }));
    expect(sent(state, "orgs.updateMe")).toEqual([[ORG_ID, {}]]);
  });

  test("the people list on its way: no field to type in until it is here", async () => {
    const { members, dialog } = await open("slow");
    expect(Boolean(within(dialog).queryByRole("textbox"))).toBe(false);
    await members.answer();
    expect(within(dialog).getByLabelText<HTMLInputElement>("Seu @").value).toBe("walter");
  });

  test("my name changed on another device while it is open: saving the @ alone leaves the new name", async () => {
    const { state, members, calls, services, dialog } = await open("slow");
    await members.answer();
    if (state.me) state.me = { ...state.me, user: { ...state.me.user, name: "Walter Novo" } };
    await act(() => services.queryClient.invalidateQueries({ queryKey: keys.me }));
    await type(within(dialog).getByLabelText("Seu @"), "wal");
    await click(within(dialog).getByRole("button", { name: "Salvar" }));
    expect(calls.filter((c) => c.method === "updateName")).toEqual([]);
    expect(sent(state, "orgs.updateMe")).toEqual([[ORG_ID, { handle: "wal" }]]);
  });
});

test("whether an agent learns on its own: no switch until the server says", async () => {
  const state = seedState();
  const api = createFakeApi(state);
  const learns = held(async () => false, "fails");
  api.skills.learns = learns.read;
  await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=skills`, { api });
  await settle(8);
  const card = screen().getByRole("region", { name: "O que a Ada sabe fazer" });
  const toggle = () => within(card).queryByRole("switch", { name: "Aprende sozinha" });
  expect(Boolean(toggle())).toBe(false);
  learns.heal();
  await click(retry(card));
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(sent(state, "skills.setLearns")).toEqual([]);
});

test("a channel's exceptions failed to load: nothing to change, never a new list over the saved one", async () => {
  const api = createFakeApi(seedState());
  const permissions = held(api.chat.permissions, "fails");
  api.chat.permissions = permissions.read;
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(8);
  await openChannelSettings();
  const dialog = screen().getByRole("dialog", { name: "#eng" });
  await click(within(dialog).getByRole("button", { name: /^Permissões/ }));
  const post = () => within(dialog).queryByRole("radiogroup", { name: "Enviar mensagens para Todos" });
  expect(Boolean(post())).toBe(false);
  permissions.heal();
  await click(retry(dialog));
  expect(post()).toBeTruthy();
});

test("a person's card without their roles: no way to give one, which would replace the ones they have", async () => {
  const state = seedState();
  const api = createFakeApi(state);
  const members = held(api.orgs.members, "slow");
  const people = held(api.orgs.people, "slow");
  api.orgs.members = members.read;
  api.orgs.people = people.read;
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(8);
  await click(screen().getAllByRole("button", { name: "Perfil de Pessoa" })[0] as HTMLElement);
  const card = screen().getByRole("dialog", { name: "Perfil" });
  const add = () => within(card).queryByRole("button", { name: /^Cargos de/ });
  expect(Boolean(add())).toBe(false);
  await members.answer();
  await people.answer();
  expect(Boolean(add())).toBe(true);
});

describe("a new agent's setup, opened before its data is here", () => {
  const okOf = (dialog: HTMLElement) =>
    within(dialog).getByRole("button", { name: "Cancelar" }).nextElementSibling as HTMLButtonElement;
  const open = async (over: (api: ApiClient) => { answer: () => Promise<void> }, row: string, button: string) => {
    const state = seedState();
    const ada = state.agents.find((a) => a.id === ADA_ID);
    if (ada) ada.setup = { role: "dev", done: [] };
    // In #eng, which its role suggests, and #general, which it doesn't; GitHub whole.
    state.channelMembers[GENERAL_ID]?.push({ type: "agent", id: ADA_ID });
    const api = createFakeApi(state);
    (api.access as ReturnType<typeof createFakeAccess>).connected("conn-gh", [ADA_ID]);
    const read = over(api);
    const { services } = await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}`, { api });
    await settle(8);
    const line = [...document.querySelectorAll<HTMLElement>(".setup-row")].find((r) => r.textContent?.includes(row));
    if (!line) throw new Error(`no row ${row}: ${document.querySelector(".setup-cl")?.textContent}`);
    await click(within(line).getByRole("button", { name: button }));
    return { state, api, read, services, dialog: screen().getByRole("dialog") };
  };

  test("where it works: the channels it is in come ticked, and a save takes it out of none", async () => {
    const { state, read, dialog } = await open(
      (api) => {
        const detail = held(api.agents.detail, "slow");
        api.agents.detail = detail.read;
        return detail;
      },
      "#eng",
      "Entrar",
    );
    expect(Boolean(within(dialog).queryByRole("checkbox"))).toBe(false);
    await read.answer();
    expect(
      within(dialog)
        .getByRole("checkbox", { name: /#general/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await click(okOf(dialog));
    expect(sent(state, "agents.setChannels")).toEqual([]);
  });

  test("where it works: a refresh of the channels that fails keeps the list", async () => {
    const { api, read, services, dialog } = await open(
      (api) => {
        const detail = held(api.agents.detail, "slow");
        api.agents.detail = detail.read;
        return detail;
      },
      "#eng",
      "Entrar",
    );
    await read.answer();
    const boxes = within(dialog).getAllByRole("checkbox").length;
    api.chat.channels = held(api.chat.channels, "fails").read;
    await act(() => services.queryClient.invalidateQueries({ queryKey: keys.channels(ORG_ID) }));
    await settle(4);
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(boxes);
    expect(okOf(dialog).disabled).toBe(false);
  });

  test("what it can use: each app at the level it has, and a save takes none away", async () => {
    const { state, read, dialog } = await open(
      (api) => {
        const access = held(api.access.get, "slow");
        api.access.get = access.read;
        return access;
      },
      "GitHub",
      "Conectar",
    );
    expect(okOf(dialog).disabled).toBe(true);
    await read.answer();
    expect(okOf(dialog).disabled).toBe(false);
    await click(okOf(dialog));
    expect(sent(state, "access.set")).toEqual([]);
  });
});

describe("a view of my own changed before it is here", () => {
  const world = (over: (api: ApiClient) => void, state = seedState()) => {
    const api = createFakeApi(state);
    over(api);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>
        <ApiProvider client={api}>{children}</ApiProvider>
      </QueryClientProvider>
    );
    return { state, wrapper };
  };

  test("the sidebar's: a change is made to what the server keeps, and fails when that can't be read", async () => {
    const mine = {
      agentSort: "mine" as const,
      pins: { agents: [ADA_ID], channels: [], people: [] },
      favorites: [`agent:${ADA_ID}`],
    };
    let view = held(async () => mine, "slow");
    const { state, wrapper } = world((api) => {
      api.orgs.sidebarView = () => view.read();
    });
    const { result } = renderHook(() => ({ view: useSidebarView(ORG_ID), set: useSetSidebarView(ORG_ID) }), {
      wrapper,
    });
    await act(async () =>
      result.current.set((now) => ({ ...now, favorites: [...(now.favorites ?? []), "channel:c"] })),
    );
    expect(sent(state, "orgs.setSidebarView")).toEqual([]);
    await view.answer();
    await waitFor(() => expect(sent(state, "orgs.setSidebarView")).toHaveLength(1));
    expect(sent(state, "orgs.setSidebarView")[0]?.[1]).toEqual({
      agentSort: "mine",
      pins: mine.pins,
      favorites: [`agent:${ADA_ID}`, "channel:c"],
    });
    cleanup();

    view = held(async () => mine, "fails");
    const lost = world((api) => {
      api.orgs.sidebarView = () => view.read();
    });
    const again = renderHook(() => useSetSidebarView(ORG_ID), { wrapper: lost.wrapper });
    let said: unknown = null;
    await act(async () =>
      again.result.current(
        (now) => ({ ...now, dms: "recent" }),
        (e) => {
          said = e;
        },
      ),
    );
    await waitFor(() => expect(said).toBeInstanceOf(Error));
    expect(sent(lost.state, "orgs.setSidebarView")).toEqual([]);
  });

  test("a second change, made once the view is here but the first still waits, keeps both", async () => {
    // Each read answers when told to: the screen's, then the first change's.
    const reads: (() => void)[] = [];
    const slow =
      <T,>(now: () => T) =>
      () =>
        new Promise<T>((done) => reads.push(() => done(now())));
    const answer = async () => {
      await act(async () => reads.shift()?.());
      await settle(4);
    };
    let mine: SidebarView = { ...SIDEBAR_VIEW_DEFAULT, favorites: [`agent:${ADA_ID}`] };
    let tasks: IssuesView = { ...ISSUES_VIEW_DEFAULT, priorities: ["high"] };
    const { wrapper } = world((api) => {
      api.orgs.sidebarView = slow(() => mine);
      api.orgs.issuesView = slow(() => tasks);
      api.orgs.setSidebarView = async (_org, view) => {
        mine = { ...mine, ...view };
        return mine;
      };
      api.orgs.setIssuesView = async (_org, view) => {
        tasks = view;
        return tasks;
      };
    });
    const add = (id: string) => (now: SidebarView) => ({ ...now, favorites: [...(now.favorites ?? []), id] });
    const sidebar = renderHook(() => ({ view: useSidebarView(ORG_ID), set: useSetSidebarView(ORG_ID) }), { wrapper });
    await act(async () => sidebar.result.current.set(add("channel:one")));
    await answer();
    await act(async () => sidebar.result.current.set(add("channel:two")));
    while (reads.length) await answer();
    expect(mine.favorites).toEqual([`agent:${ADA_ID}`, "channel:one", "channel:two"]);
    expect(sidebar.result.current.view.favorites).toEqual(mine.favorites);

    const issues = renderHook(() => ({ view: useIssuesView(ORG_ID), set: useSetIssuesView(ORG_ID) }), { wrapper });
    await act(async () => issues.result.current.set({ done: "all" }));
    await answer();
    await act(async () => issues.result.current.set({ layout: "list" }));
    while (reads.length) await answer();
    expect(tasks).toEqual({ ...ISSUES_VIEW_DEFAULT, priorities: ["high"], done: "all", layout: "list" });
    expect(issues.result.current.view.data).toEqual(tasks);
  });

  test("the tasks': one part changed keeps the rest as saved", async () => {
    const saved = { ...ISSUES_VIEW_DEFAULT, layout: "list" as const, priorities: ["high" as const] };
    const view = held(async () => saved, "slow");
    const { state, wrapper } = world((api) => {
      api.orgs.issuesView = () => view.read();
    });
    const { result } = renderHook(() => useSetIssuesView(ORG_ID), { wrapper });
    await act(async () => result.current({ done: "all" }));
    await view.answer();
    await waitFor(() => expect(sent(state, "orgs.setIssuesView")).toHaveLength(1));
    expect(sent(state, "orgs.setIssuesView")[0]?.[1]).toEqual({ ...saved, done: "all" });
  });
});

test("the sidebar's setup: no order to change until mine is here", async () => {
  const mine = [...sidebarItemOrder(false)].reverse() as SidebarItem[];
  const state = seedState({ sidebarToolOrder: mine });
  const api = createFakeApi(state);
  const order = held(api.orgs.sidebarToolOrder, "fails");
  api.orgs.sidebarToolOrder = order.read;
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(8);
  const nav = document.getElementById("app-nav") as HTMLElement;
  await click(within(nav).getByRole("button", { name: "Mais" }));
  const more = screen().getByRole("dialog", { name: "Mais" });
  await click(within(more).getByRole("button", { name: "Personalizar a barra lateral" }));
  const dialog = screen().getByRole("dialog", { name: "Personalizar a barra lateral" });
  const moves = () => [...dialog.querySelectorAll<HTMLButtonElement>("[data-move]")].filter((b) => !b.disabled).length;
  expect(moves()).toBe(0);
  order.heal();
  await click(retry(dialog));
  expect(moves()).toBeGreaterThan(0);
  expect(sent(state, "orgs.setSidebarToolOrder")).toEqual([]);
});

test("the right hand's budget, changed elsewhere while its page is open: leaving the field sends nothing", async () => {
  const state = withRightHand(seedState(), { monthlyBudgetUsd: 10 });
  state.aiStatus = { any: true, agents: [{ agentId: LODI_ID, state: "ready" }] };
  const { services } = await renderApp(`/org/${ORG_ID}/settings/right_hand`, { api: createFakeApi(state) });
  await settle(8);
  const budget = () => screen().getByRole<HTMLInputElement>("textbox", { name: "Orçamento mensal" });
  expect(budget().value).toBe("10");
  state.agents = state.agents.map((a) => (a.id === LODI_ID ? { ...a, monthlyBudgetUsd: 25 } : a));
  await act(() => services.queryClient.invalidateQueries({ queryKey: keys.agents(ORG_ID) }));
  await settle(4);
  await act(async () => fireEvent.blur(budget()));
  expect(budget().value).toBe("25");
  expect(sent(state, "agents.update")).toEqual([]);
});

test("the right hand's budget: a save that failed goes again, and put back while a save is on its way it goes too", async () => {
  const state = withRightHand(seedState(), { monthlyBudgetUsd: 10 });
  state.aiStatus = { any: true, agents: [{ agentId: LODI_ID, state: "ready" }] };
  const api = createFakeApi(state);
  const save = api.agents.update;
  let down = true;
  let answer = () => {};
  const gate = new Promise<void>((done) => {
    answer = done;
  });
  api.agents.update = async (...args) => {
    if (down) throw new Error("no answer");
    const saved = await save(...args);
    await gate;
    return saved;
  };
  await renderApp(`/org/${ORG_ID}/settings/right_hand`, { api });
  await settle(8);
  const budget = () => screen().getByRole<HTMLInputElement>("textbox", { name: "Orçamento mensal" });
  const leave = async (value?: string) => {
    if (value) await type(budget(), value);
    await act(async () => fireEvent.blur(budget()));
    await settle(4);
  };
  await leave("25");
  expect(budget().value).toBe("25");
  down = false;
  await leave();
  await leave("10");
  expect(sent(state, "agents.update").map((args) => args[2])).toEqual([
    { monthlyBudgetUsd: 25 },
    { monthlyBudgetUsd: 10 },
  ]);
  await act(async () => answer());
  await settle(8);
  expect(budget().value).toBe("10");
});
