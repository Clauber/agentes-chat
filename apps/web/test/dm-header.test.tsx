import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import {
  ADA_ID,
  createFakeApi,
  type FakeState,
  GENERAL_ID,
  LODI_ID,
  ORG_ID,
  seedDm,
  seedState,
  withChatPrefs,
  withRightHand,
} from "./fake-api";
import { renderApp, screen, settle, workspaceSearchBox } from "./render";

/** A DM's header: who it is with as one button to their profile, and Find through the workspace field. */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const go = async (state: FakeState, path: string) => {
  await renderApp(`/org/${ORG_ID}/${path}`, { api: createFakeApi(state) });
  await settle(8);
  return document.querySelector(".channel__header") as HTMLElement;
};
const click = async (el: Element, rounds = 6) => {
  await act(async () => fireEvent.click(el));
  await settle(rounds);
};

describe("who the DM is with, one button", () => {
  test("an agent's opens its page in the panel; no Ver perfil beside it; the name stays the heading", async () => {
    const header = await go(seedState(), `dm/agent/${ADA_ID}`);
    expect(within(header).getByRole("heading", { level: 1, name: "Ada" })).toBeTruthy();
    expect(within(header).queryByRole("button", { name: "Ver perfil" })).toBeNull();
    await click(within(header).getByRole("button", { name: "Perfil de Ada" }));
    expect(screen().getByRole("complementary", { name: "Perfil da Ada" })).toBeTruthy();
  });

  test("an agent's line keeps one line; the button over it shows the whole of it in its tip", async () => {
    const state = seedState();
    const ada = state.agents.find((a) => a.id === ADA_ID);
    if (ada) ada.role = "Engenheira de plataforma, infraestrutura, deploys e observabilidade de tudo";
    const header = await go(state, `dm/agent/${ADA_ID}`);
    const line = header.querySelector(".dm-who .channel__topic") as HTMLElement;
    expect(line.classList.contains("channel__topic--line")).toBe(true);
    expect(within(header).getByRole("button", { name: "Perfil de Ada" }).getAttribute("title")).toBe(line.textContent);
    expect(line.textContent).toContain("observabilidade de tudo · de");
  });

  test("on a phone the line says only what it is, as the phone app's bar: whose goes, and stays in the tip", async () => {
    // The tail is what a phone's CSS hides (`.channel__topic-tail`, at the width the AI's pill turns into its mark).
    const head = (h: HTMLElement) => h.querySelector(".dm-who .channel__topic--line")?.firstChild?.textContent;
    const tail = (h: HTMLElement) => h.querySelector(".dm-who .channel__topic-tail")?.textContent;
    const tip = (h: HTMLElement) => h.querySelector(".dm-who__hit")?.getAttribute("title");
    let header = await go(seedState(), `dm/agent/${ADA_ID}`);
    expect([head(header), tail(header), tip(header)]).toEqual(["Dev", " · de João", "Dev · de João"]);
    cleanup();
    header = await go(withRightHand(seedState()), `dm/agent/${LODI_ID}`);
    // The right hand has no owner to say.
    expect([head(header), tail(header)]).toEqual(["seu braço direito", undefined]);
  });

  test("a person's opens their profile card, as their name in a message does", async () => {
    const header = await go(seedState(), "dm/person/u-joao");
    await click(within(header).getByRole("button", { name: "Perfil de João" }));
    const card = screen().getByRole("dialog", { name: "Perfil" });
    expect(card.textContent).toContain("João");
  });
});

describe("the header's glyphs, one group after who it is with", () => {
  test("an agent's: the face and the name, then the search and the side panel's toggle, in an action line", async () => {
    const header = await go(seedState(), `dm/agent/${ADA_ID}`);
    const line = header.querySelector(":scope > .ac-actline.channel__line") as HTMLElement;
    expect(header.querySelectorAll(":scope > :not(.nav-toggle, .channel__line)")).toHaveLength(0);
    expect(line.firstElementChild?.matches(".dm-who")).toBe(true);
    const acts = line.querySelector(":scope > .channel__acts") as HTMLElement;
    expect(line.lastElementChild).toBe(acts);
    expect(within(acts).getByRole("button", { name: "Buscar nesta conversa" })).toBeTruthy();
    expect(within(acts).getByRole("button", { name: "Detalhes" }).classList.contains("dm-side-toggle")).toBe(true);
  });

  test("a person's: the face, the name and the email, then the search", async () => {
    const header = await go(seedState(), "dm/person/u-joao");
    const acts = header.querySelector(":scope > .channel__line > .channel__acts") as HTMLElement;
    expect(within(acts).getByRole("button", { name: "Buscar nesta conversa" })).toBeTruthy();
    expect(header.querySelector(".dm-who .channel__topic")?.textContent).toBe("joao@acme.com.br");
  });
});

describe("DM Find scopes the shared workspace search", () => {
  const seeded = () => {
    const state = seedState();
    const dm = seedDm(state, { type: "agent", id: ADA_ID }, { body: "zebra na DM" });
    state.messages.push({
      id: "m-general",
      channelId: GENERAL_ID,
      threadId: null,
      author: { type: "agent", id: ADA_ID },
      body: "uma zebra no general",
      mentionedAgentIds: [],
      agentRunId: null,
      createdAt: new Date().toISOString(),
    });
    return { state, dm };
  };

  test("the shared field holds the DM and full results open only its messages", async () => {
    const { state, dm } = seeded();
    await go(state, `dm/agent/${ADA_ID}`);
    const box = workspaceSearchBox();
    expect(screen().queryByRole("button", { name: /Remover em:/ })).toBeNull();
    await act(async () => fireEvent.keyDown(window, { key: "f", ctrlKey: true }));
    await settle(4);
    expect(screen().getByRole("button", { name: /Remover em:/ })).toBeTruthy();
    await act(async () => fireEvent.focus(box));
    await act(async () => fireEvent.change(box, { target: { value: "zebra" } }));
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    await settle(6);
    const results = screen().getByRole("main");
    expect(results.textContent).toContain("zebra na DM");
    expect(results.textContent).not.toContain("uma zebra no general");
    await click(within(results).getByRole("link", { name: /zebra na DM/ }));
    const row = document.querySelector(`article[data-message-id="m-${dm}"]`);
    expect(row?.hasAttribute("data-message-focus")).toBe(true);
  });

  test("Find scopes a newly opened DM after its channel becomes available", async () => {
    const { state } = seeded();
    const { router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: createFakeApi(state) });
    await settle(8);
    await act(() =>
      router.navigate({ to: "/org/$orgId/dm/person/$userId", params: { orgId: ORG_ID, userId: "u-joao" } }),
    );
    await settle(8);
    const box = workspaceSearchBox();
    expect(screen().queryByRole("button", { name: /Remover em:/ })).toBeNull();
    await act(async () => fireEvent.keyDown(window, { key: "f", ctrlKey: true }));
    await settle(4);
    expect(screen().getByRole("button", { name: /Remover em:/ })).toBeTruthy();
    await act(async () => fireEvent.change(box, { target: { value: "zebra" } }));
    await act(async () => fireEvent.keyDown(box, { key: "Enter" }));
    await settle(6);
    expect(screen().getByRole("main").textContent).not.toContain("uma zebra no general");
    const request = state.calls.filter((call) => call.method === "search.query").at(-1)?.args[1] as {
      filters: { in: string[] };
    };
    const dm = state.dms.find((entry) => entry.with.id === "u-joao");
    if (!dm) throw new Error("Missing DM fixture");
    expect(request.filters.in).toEqual([dm.channelId]);
  });
});

describe("where Lodi's name comes from", () => {
  const story = "O nome vem de lodestar, a estrela que guia os navegantes.";
  const cardOf = async (state: FakeState) => {
    seedDm(state, { type: "agent", id: LODI_ID });
    await go(withChatPrefs(state, { dmStyle: "comfortable" }), `dm/agent/${LODI_ID}`);
    await click(document.querySelector("article .profile-trigger--name") as HTMLElement);
    return screen().getByRole("dialog", { name: "Perfil" });
  };

  test("its profile card and its page tell it while it keeps its name", async () => {
    const card = await cardOf(withRightHand(seedState()));
    expect(card.textContent).toContain(story);
    cleanup();
    const header = await go(withRightHand(seedState()), `dm/agent/${LODI_ID}`);
    await click(within(header).getByRole("button", { name: "Perfil de Lodi" }));
    await click(screen().getByRole("button", { name: "Como funciona" }));
    expect(screen().getByRole("dialog", { name: "Como funciona" }).textContent).toContain(story);
  });

  test("renamed, it has another story: none is told", async () => {
    const card = await cardOf(withRightHand(seedState(), { name: "Tuca", handle: "tuca" }));
    expect(card.textContent).toContain("Tuca");
    expect(card.textContent).not.toContain(story);
  });
});

describe("the profile in the panel closes", () => {
  const PANEL = { name: "Perfil da Ada" };
  const openAda = async (state = seedState()) => {
    const header = await go(state, `dm/agent/${ADA_ID}`);
    const trigger = within(header).getByRole("button", { name: "Perfil de Ada" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    trigger.focus();
    await click(trigger);
    return { trigger, panel: screen().getByRole("complementary", PANEL) };
  };

  test("by Esc inside it: it had the focus, the trigger gets it back", async () => {
    const { trigger, panel } = await openAda();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(panel);
    await act(async () => fireEvent.keyDown(panel, { key: "Escape" }));
    await settle(2);
    expect(screen().queryByRole("complementary", PANEL)).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  test("by its trigger again, and by its × at the top", async () => {
    const { trigger } = await openAda();
    await click(trigger);
    expect(screen().queryByRole("complementary", PANEL)).toBeNull();
    await click(trigger);
    const panel = screen().getByRole("complementary", PANEL);
    const close = within(panel).getByRole("button", { name: "Fechar" });
    expect(close.classList.contains("thread-panel__close")).toBe(true);
    expect(within(panel).getAllByRole("button", { name: "Fechar" })).toHaveLength(1);
    await click(close);
    expect(screen().queryByRole("complementary", PANEL)).toBeNull();
  });

  test("an agent's public card closes too, by its ×, and by a click on its scrim", async () => {
    const state = seedState();
    if (state.me?.organizations[0]) state.me.organizations[0].role = "member";
    const ada = state.agents.find((a) => a.id === ADA_ID);
    if (ada) ada.seesDetails = false;
    const { trigger, panel } = await openAda(state);
    await click(within(panel).getByRole("button", { name: "Fechar" }));
    expect(screen().queryByRole("complementary", PANEL)).toBeNull();
    await click(trigger);
    await click(screen().getByRole("complementary", PANEL).previousElementSibling as HTMLElement);
    expect(screen().queryByRole("complementary", PANEL)).toBeNull();
  });

  test("Lodi's, for an admin (its settings, no tabs): its × and Esc close it", async () => {
    const state = withRightHand(seedState());
    seedDm(state, { type: "agent", id: LODI_ID });
    const header = await go(state, `dm/agent/${LODI_ID}`);
    const trigger = within(header).getByRole("button", { name: "Perfil de Lodi" });
    await click(trigger);
    const panel = () => screen().queryByRole("complementary", { name: /Lodi/ });
    await click(within(panel() as HTMLElement).getByRole("button", { name: "Fechar" }));
    expect(panel()).toBeNull();
    await click(trigger);
    await act(async () => fireEvent.keyDown(panel() as HTMLElement, { key: "Escape" }));
    await settle(2);
    expect(panel()).toBeNull();
  });
});

describe("the profile in the panel is part of the address", () => {
  const PANEL = { name: "Perfil da Ada" };
  const panel = () => screen().queryByRole("complementary", PANEL);
  const searchOf = (router: { state: { location: { search: unknown } } }) =>
    router.state.location.search as Record<string, unknown>;
  const tab = (name: RegExp) =>
    within(screen().getByRole("tablist", { name: "Seções da Ada" })).getByRole("tab", { name });

  test("opening adds it, a tab picked inside replaces it, and Back and Forward close and reopen it", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, { api: createFakeApi(seedState()) });
    await settle(8);
    const header = document.querySelector(".channel__header") as HTMLElement;
    await click(within(header).getByRole("button", { name: "Perfil de Ada" }));
    expect(searchOf(router)).toMatchObject({ agent: ADA_ID });
    const entries = router.history.length;
    // Radix's tabs move on the press.
    await act(async () => fireEvent.mouseDown(tab(/^Memória/), { button: 0 }));
    await settle(4);
    expect(searchOf(router)).toMatchObject({ agent: ADA_ID, agentTab: "memory" });
    expect(router.history.length).toBe(entries);
    await act(async () => router.history.back());
    await settle(6);
    expect(panel()).toBeNull();
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ADA_ID}`);
    await act(async () => router.history.forward());
    await settle(6);
    expect(panel()).toBeTruthy();
    expect(tab(/^Memória/).getAttribute("aria-selected")).toBe("true");
  });

  test("a reload, or Back from another page, opens it at its tab", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/dm/agent/${ADA_ID}?agent=${ADA_ID}&agentTab=memory`, {
      api: createFakeApi(seedState()),
    });
    await settle(8);
    expect(panel()).toBeTruthy();
    expect(tab(/^Memória/).getAttribute("aria-selected")).toBe("true");
    await act(async () => router.navigate({ to: "/org/$orgId/notifications", params: { orgId: ORG_ID } }));
    await settle(6);
    expect(panel()).toBeNull();
    await act(async () => router.history.back());
    await settle(8);
    expect(panel()).toBeTruthy();
  });
});

describe("agent settings keyboard shortcut", () => {
  const PANEL = { name: "Perfil da Ada" };
  const panel = () => screen().queryByRole("complementary", PANEL);
  const settingsTab = () =>
    within(screen().getByRole("tablist", { name: "Seções da Ada" })).getByRole("tab", { name: /^Configurações/ });

  test("Ctrl+. toggles the Settings panel even from the composer, stays open on incoming messages, and ignores presses while a listbox or dialog is open", async () => {
    const state = seedState();
    const dmId = seedDm(state, { type: "agent", id: ADA_ID }, { body: "Primeira resposta" });
    const { router, sockets } = await renderApp(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, { api: createFakeApi(state) });
    await settle(8);
    const composer = document.querySelector<HTMLTextAreaElement>('textarea[id^="composer-"]');
    composer?.focus();
    await act(async () => fireEvent.keyDown(composer ?? window, { key: ".", code: "Period", ctrlKey: true }));
    await settle(6);
    expect(panel()).toBeTruthy();
    expect(settingsTab().getAttribute("aria-selected")).toBe("true");
    expect(router.state.location.search).toMatchObject({ agent: ADA_ID, agentTab: "settings" });

    const ws = sockets.last();
    await act(async () => {
      ws.open();
      ws.push({
        type: "message.created",
        channelId: dmId,
        message: {
          id: "m-dm-incoming",
          channelId: dmId,
          threadId: null,
          author: { type: "agent", id: ADA_ID },
          body: "Segunda resposta",
          mentionedAgentIds: [],
          agentRunId: null,
          createdAt: new Date().toISOString(),
        },
      });
    });
    await settle(4);
    expect(panel()).toBeTruthy();
    expect(settingsTab().getAttribute("aria-selected")).toBe("true");

    await act(async () => fireEvent.keyDown(window, { key: ".", code: "Period", ctrlKey: true }));
    await settle(4);
    expect(panel()).toBeNull();

    await act(async () => fireEvent.keyDown(window, { key: "k", metaKey: true }));
    await settle(2);
    expect(screen().getByRole("listbox")).toBeTruthy();
    await act(async () => fireEvent.keyDown(window, { key: ".", code: "Period", ctrlKey: true }));
    await settle(4);
    expect(panel()).toBeNull();
    expect(router.state.location.search).not.toHaveProperty("agent");

    await act(async () => fireEvent.keyDown(document.activeElement ?? window, { key: "Escape" }));
    await settle(2);
    expect(screen().queryByRole("listbox")).toBeNull();
    await act(async () => fireEvent.keyDown(screen().getByRole("button", { name: "Novo canal" }), { key: "Enter" }));
    await settle(2);
    await click(screen().getByRole("menuitem", { name: "Novo canal" }));
    expect(screen().getByRole("dialog", { name: "Criar canal" })).toBeTruthy();
    await act(async () => fireEvent.keyDown(window, { key: ".", code: "Period", ctrlKey: true }));
    await settle(4);
    expect(panel()).toBeNull();
    expect(router.state.location.search).not.toHaveProperty("agent");
  });

  test("ignores a physical Period key that types a Latin letter (such as Ctrl+V on Dvorak)", async () => {
    await go(seedState(), `dm/agent/${ADA_ID}`);
    const paste = new KeyboardEvent("keydown", {
      key: "v",
      code: "Period",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(paste);
    });
    await settle(4);
    expect(paste.defaultPrevented).toBe(false);
    expect(panel()).toBeNull();
  });

  test("works for named editors with Cmd+. and stays silent for members without edit rights and in person DMs", async () => {
    const editorState = seedState();
    if (editorState.me?.organizations[0]) editorState.me.organizations[0].role = "member";
    const editableAda = editorState.agents.find((a) => a.id === ADA_ID);
    if (editableAda) editableAda.editors = { userIds: ["u-walter"], roleIds: [] };
    await go(editorState, `dm/agent/${ADA_ID}`);
    await act(async () => fireEvent.keyDown(window, { key: ".", code: "Period", metaKey: true }));
    await settle(6);
    expect(panel()).toBeTruthy();
    expect(settingsTab().getAttribute("aria-selected")).toBe("true");
    cleanup();

    const memberState = seedState();
    if (memberState.me?.organizations[0]) memberState.me.organizations[0].role = "member";
    await go(memberState, `dm/agent/${ADA_ID}`);
    await act(async () => fireEvent.keyDown(window, { key: ".", code: "Period", ctrlKey: true }));
    await settle(4);
    expect(panel()).toBeNull();
    cleanup();

    const noDetailsState = seedState();
    if (noDetailsState.me?.organizations[0]) noDetailsState.me.organizations[0].role = "member";
    const restrictedAda = noDetailsState.agents.find((a) => a.id === ADA_ID);
    if (restrictedAda) restrictedAda.seesDetails = false;
    await go(noDetailsState, `dm/agent/${ADA_ID}`);
    await act(async () => fireEvent.keyDown(window, { key: ".", code: "Period", ctrlKey: true }));
    await settle(4);
    expect(panel()).toBeNull();
    cleanup();

    await go(seedState(), "dm/person/u-joao");
    await act(async () => fireEvent.keyDown(window, { key: ".", code: "Period", ctrlKey: true }));
    await settle(4);
    expect(screen().queryByRole("complementary", { name: /Perfil/ })).toBeNull();
  });
});
