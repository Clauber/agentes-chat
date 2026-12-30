import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});
const box = () => screen().getByRole("combobox", { name: "Buscar" }) as HTMLInputElement;
const typeIn = async (value: string) => {
  await act(async () => fireEvent.change(box(), { target: { value } }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 280)));
  await settle(6);
};
const key = async (key: string) => {
  await act(async () => fireEvent.keyDown(box(), { key }));
  await settle(6);
};
const focus = async () => {
  await act(async () => box().focus());
  await settle(6);
};

describe("one workspace search", () => {
  test("remote previews debounce rapid input while local matches and Enter stay immediate", async () => {
    const state = seedState();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await settle(6);
    await focus();
    await act(async () => fireEvent.change(box(), { target: { value: "Ada" } }));
    expect(screen().getByRole("option", { name: /^Ada/ })).toBeTruthy();
    await act(async () => fireEvent.change(box(), { target: { value: "log" } }));
    await act(async () => fireEvent.change(box(), { target: { value: "login" } }));
    expect(state.calls.filter((call) => call.method === "search.query")).toHaveLength(0);
    await act(() => new Promise((resolve) => setTimeout(resolve, 280)));
    await settle(4);
    expect(state.calls.filter((call) => call.method === "search.query")).toHaveLength(1);
    await act(async () => fireEvent.change(box(), { target: { value: "submit immediately" } }));
    await key("Enter");
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/search`);
    expect(state.calls.filter((call) => call.method === "search.query").at(-1)?.args[1]).toMatchObject({
      q: "submit immediately",
    });
  });

  test("an inaccessible scope link never searches the retained workspace draft", async () => {
    const state = seedState();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await focus();
    await typeIn("login");
    await key("Escape");
    const before = state.calls.filter((call) => call.method === "search.query").length;
    await act(async () =>
      router.navigate({ to: "/org/$orgId/search", params: { orgId: ORG_ID }, search: { in: "private-or-unknown" } }),
    );
    await settle(8);
    expect(state.calls.filter((call) => call.method === "search.query")).toHaveLength(before);
    expect(screen().queryByRole("link", { name: /o login está devolvendo 401/ })).toBeNull();
    expect(screen().queryByRole("status")).toBeNull();
  });

  test("filtering and sorting results preserve an unsubmitted workspace draft", async () => {
    await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await focus();
    await typeIn("login");
    await key("Enter");
    await typeIn("unsubmitted words");
    await key("Escape");
    await act(async () => fireEvent.click(screen().getByRole("radio", { name: "Mensagens" })));
    await settle(4);
    expect(box().value).toBe("unsubmitted words");
    await act(async () => fireEvent.click(screen().getByRole("combobox", { name: "Ordenar" })));
    await act(async () => fireEvent.click(screen().getByRole("option", { name: "Mais antigas" })));
    await settle(4);
    expect(box().value).toBe("unsubmitted words");
    expect(screen().getByRole("link", { name: /o login está devolvendo 401/ })).toBeTruthy();
  });

  test("focused agent creation suppresses the workspace bar and returning restores its draft", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await focus();
    await typeIn("retained draft");
    await act(async () => router.navigate({ to: "/org/$orgId/agents/new", params: { orgId: ORG_ID } }));
    await settle(8);
    expect(screen().queryByRole("combobox", { name: "Buscar" })).toBeNull();
    await act(async () => fireEvent.keyDown(window, { key: "k", ctrlKey: true }));
    await settle(4);
    expect(document.activeElement).toBe(box());
    await key("Escape");
    expect(screen().queryByRole("combobox", { name: "Buscar" })).toBeNull();
    await act(async () => router.history.back());
    await settle(8);
    expect(box().value).toBe("retained draft");
  });

  test("a full-result link loads and highlights a message older than the latest page", async () => {
    const state = seedState();
    const original = state.messages[0];
    if (!original) throw new Error("Missing message fixture");
    state.messages = [
      {
        ...original,
        id: "far-back",
        channelId: ENG_ID,
        threadId: null,
        body: "ancient zebra",
        createdAt: "2025-01-01T00:00:00Z",
      },
      ...Array.from({ length: 150 }, (_, index) => ({
        ...original,
        id: `newer-${index}`,
        channelId: ENG_ID,
        threadId: null,
        body: `later message ${index}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      })),
    ];
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await focus();
    await typeIn("ancient zebra");
    await key("Enter");
    await act(async () => fireEvent.click(screen().getByRole("link", { name: /ancient zebra/ })));
    await settle(10);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    expect(document.querySelector('[data-message-id="far-back"]')?.hasAttribute("data-message-focus")).toBe(true);
    expect(
      state.calls.some(
        (call) => call.method === "chat.messages" && (call.args[1] as { around?: string })?.around === "far-back",
      ),
    ).toBe(true);
  });

  test("a full-result link to a deleted message keeps the destination usable and explains the missing message", async () => {
    const state = seedState();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await focus();
    await typeIn("login");
    await key("Enter");
    const link = screen().getByRole("link", { name: /o login está devolvendo 401/ });
    state.messages = state.messages.filter((message) => message.id !== "m-1");
    await act(async () => fireEvent.click(link));
    await settle(10);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    expect(document.body.textContent).toContain("Essa mensagem não está disponível");
    expect(screen().getByRole("combobox", { name: "Mensagem para #eng" })).toBeTruthy();
  });

  test("the top field persists and Enter opens full search without another field or private query URL", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(6);
    const field = box();
    await focus();
    await typeIn("login");
    await key("Enter");
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/search`);
    expect(box()).toBe(field);
    expect(box().value).toBe("login");
    expect(screen().getAllByRole("combobox", { name: "Buscar" })).toHaveLength(1);
    expect(screen().getByRole("link", { name: /o login está devolvendo 401/ })).toBeTruthy();
    expect(router.state.location.href).not.toContain("login");
    await typeIn("another query");
    expect(screen().getByRole("link", { name: /o login está devolvendo 401/ })).toBeTruthy();
    await key("Enter");
    expect(screen().queryByRole("link", { name: /o login está devolvendo 401/ })).toBeNull();
  });

  test("Back to a cleared search keeps its field and results empty", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(6);
    await focus();
    await typeIn("login");
    await key("Enter");
    expect(screen().getByRole("link", { name: /o login está devolvendo 401/ })).toBeTruthy();
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Limpar busca" })));
    await settle(4);
    await typeIn("another search");
    await key("Enter");
    await act(async () => router.history.back());
    await settle(6);
    expect(box().value).toBe("");
    expect(screen().queryByRole("link", { name: /o login está devolvendo 401/ })).toBeNull();
  });

  test("Back between submitted searches restores each query and its results", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(6);
    await focus();
    await typeIn("login");
    await key("Enter");
    await act(async () => fireEvent.click(screen().getByRole("radio", { name: "Mensagens" })));
    await settle(4);
    await typeIn("no matches");
    await key("Enter");
    expect(screen().queryByRole("link", { name: /o login está devolvendo 401/ })).toBeNull();
    await act(async () => router.history.back());
    await settle(6);
    expect(box().value).toBe("login");
    expect(screen().getByRole("radio", { name: "Mensagens" }).getAttribute("aria-checked")).toBe("true");
    expect(screen().getByRole("link", { name: /o login está devolvendo 401/ })).toBeTruthy();
  });

  test("destinations are grouped and arrows select without implicitly choosing the first match", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(6);
    await act(async () => fireEvent.keyDown(window, { key: "k", ctrlKey: true }));
    await settle(6);
    expect(document.activeElement).toBe(box());
    await typeIn("Ada");
    const list = screen().getByRole("listbox", { name: "Resultados" });
    expect(within(list).getByRole("option", { name: /Ada/ })).toBeTruthy();
    expect(list.textContent).toContain("Agentes");
    expect(box().getAttribute("aria-activedescendant")).toBeNull();
    await key("ArrowDown");
    expect(box().getAttribute("aria-activedescendant")).toBeTruthy();
    await key("Enter");
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ADA_ID}`);
    await act(async () => fireEvent.keyDown(window, { key: "k", ctrlKey: true }));
    await settle(4);
    expect(box().getAttribute("aria-activedescendant")).toBeNull();
  });

  test("greater-than opens Commands and selecting an agent request preserves an unsent draft", async () => {
    const state = seedState();
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await settle(6);
    await focus();
    await typeIn(">Ada, resume a semana");
    expect(screen().getByRole("button", { name: "Comandos" }).getAttribute("aria-pressed")).toBe("true");
    await act(async () => fireEvent.click(screen().getByRole("option", { name: /Pedir a Ada: resume a semana/ })));
    await settle(8);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ADA_ID}`);
    expect((screen().getByRole("combobox", { name: "Mensagem para Ada" }) as HTMLTextAreaElement).value).toBe(
      "resume a semana",
    );
    expect(state.calls.filter((c) => c.method === "chat.send")).toHaveLength(0);
  });

  test("Find scopes a conversation and leaves native Find on other pages", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(seedState()) });
    await settle(8);
    const find = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true, bubbles: true });
    await act(async () => window.dispatchEvent(find));
    await settle(6);
    expect(find.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(box());
    expect(screen().getByRole("button", { name: "Remover em: #eng" })).toBeTruthy();
    await act(async () => router.navigate({ to: "/org/$orgId/home", params: { orgId: ORG_ID } }));
    await settle(6);
    const native = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true, bubbles: true });
    await act(async () => window.dispatchEvent(native));
    expect(native.defaultPrevented).toBe(false);
  });

  test("DM Find adds a removable scope and K opens workspace search from the DM and results", async () => {
    const state = seedState();
    const channelId = seedDm(state, { type: "agent", id: ADA_ID }, { body: "private zebra" });
    await renderApp(`/org/${ORG_ID}/dm/agent/${ADA_ID}`, { api: createFakeApi(state) });
    await settle(8);
    expect(screen().queryByRole("button", { name: /Remover em:/ })).toBeNull();
    await act(async () => fireEvent.keyDown(window, { key: "f", ctrlKey: true }));
    await settle(4);
    const remove = screen().getByRole("button", { name: /Remover em:/ });
    await act(async () => fireEvent.click(remove));
    expect(screen().queryByRole("button", { name: /Remover em:/ })).toBeNull();
    await act(async () => fireEvent.keyDown(window, { key: "f", ctrlKey: true }));
    await typeIn("zebra");
    await key("Enter");
    const last = state.calls.filter((c) => c.method === "search.query").at(-1)?.args[1] as {
      filters: { in: string[] };
    };
    expect(last.filters.in).toEqual([channelId]);
    await act(async () => fireEvent.keyDown(window, { key: "k", ctrlKey: true }));
    await settle(4);
    expect(document.activeElement).toBe(box());
    expect(screen().queryByRole("button", { name: /Remover em:/ })).toBeNull();
    await typeIn("login");
    await key("Enter");
    expect(screen().getByRole("link", { name: /o login está devolvendo 401/ })).toBeTruthy();
  });

  test("workspace search accepts typing over a thread and Escape returns focus to the thread", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`, { api: createFakeApi(seedState()) });
    await settle(8);
    const opener = document.activeElement;
    expect(opener?.closest(".thread-panel")).toBeTruthy();
    await act(async () => fireEvent.keyDown(window, { key: "k", ctrlKey: true }));
    await settle(4);
    expect(document.activeElement === box()).toBe(true);
    for (let node: HTMLElement | null = box(); node; node = node.parentElement) expect(node.inert).not.toBe(true);
    await typeIn("login");
    await key("Escape");
    expect(document.activeElement === opener).toBe(true);
    expect(router.state.location.search).toMatchObject({ thread: "m-1" });
  });

  test("Escape restores the shortcut opener and workspace Find uses the same field", async () => {
    await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(6);
    const opener = document.querySelector<HTMLAnchorElement>('nav a[href*="/threads"]');
    expect(opener).toBeTruthy();
    await act(async () => opener?.focus());
    await act(async () => fireEvent.keyDown(window, { key: "k", ctrlKey: true }));
    await settle(4);
    await key("Escape");
    expect(document.activeElement).toBe(opener);
    await act(async () => fireEvent.keyDown(window, { key: "F", ctrlKey: true, shiftKey: true }));
    await settle(4);
    expect(document.activeElement).toBe(box());
  });

  test("recent queries are separate from destinations, can be recalled, and can be cleared", async () => {
    await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(6);
    await focus();
    await typeIn("login");
    await key("Enter");
    await typeIn("");
    await focus();
    await act(async () => fireEvent.click(screen().getByRole("option", { name: "login" })));
    expect(box().value).toBe("login");
    await typeIn("");
    await focus();
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Limpar" })));
    expect(screen().queryByRole("option", { name: "login" })).toBeNull();
  });

  test("server-authorized hits remain available without local channel membership", async () => {
    const state = seedState();
    state.channels = state.channels.map((channel) =>
      channel.id === ENG_ID ? { ...channel, isMember: false } : channel,
    );
    await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await settle(6);
    await focus();
    await typeIn("login");
    expect(screen().getByRole("option", { name: /o login está devolvendo 401/ })).toBeTruthy();
    await key("Enter");
    expect(screen().getByRole("link", { name: /o login está devolvendo 401/ })).toBeTruthy();
    expect(screen().getByRole("status").textContent).toContain("2 resultados");
  });

  test("a superseded preview request is cancelled and cannot replace newer suggestions", async () => {
    const api = createFakeApi(seedState());
    const original = api.search.query;
    const oldHits = await original(ORG_ID, { q: "login" });
    let release: ((hits: typeof oldHits) => void) | undefined;
    let signal: AbortSignal | undefined;
    api.search.query = (orgId, request, options) => {
      if (request.q !== "slow") return original(orgId, request, options);
      signal = options?.signal;
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(6);
    await focus();
    await typeIn("slow");
    await typeIn("login");
    expect(signal?.aborted).toBe(true);
    await act(async () => release?.(oldHits.map((hit) => ({ ...hit, snippet: "superseded private words" }))));
    await settle(4);
    expect(screen().queryByRole("option", { name: /superseded private words/ })).toBeNull();
    expect(screen().getByRole("option", { name: /o login está devolvendo 401/ })).toBeTruthy();
  });

  test("preview errors keep local destinations usable and retry without exposing server details", async () => {
    const api = createFakeApi(seedState());
    const original = api.search.query;
    let fails = true;
    api.search.query = (orgId, request, options) => {
      if (fails) return Promise.reject(new Error("private server detail"));
      return original(orgId, request, options);
    };
    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(6);
    await focus();
    await typeIn("Ada");
    expect(screen().getByRole("option", { name: /^Ada/ })).toBeTruthy();
    expect(document.body.textContent).not.toContain("private server detail");
    const retry = screen().getByRole("button", { name: /Tentar/ });
    fails = false;
    await act(async () => fireEvent.click(retry));
    await settle(6);
    expect(screen().queryByRole("button", { name: /Tentar/ })).toBeNull();
    expect(screen().getByRole("option", { name: /^Ada/ })).toBeTruthy();
  });

  test("localized filter-only search preserves chips and sorting", async () => {
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(seedState()) });
    await settle(6);
    await focus();
    await typeIn("de:ad");
    await act(async () => fireEvent.click(screen().getByRole("option", { name: /Ada/ })));
    await key("Enter");
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/search`);
    expect(screen().getByRole("button", { name: "Remover de: Ada" })).toBeTruthy();
    expect(screen().getByRole("link", { name: /Achei a causa/ })).toBeTruthy();
  });

  test("authorized message suggestions and full results jump to an exact reply and Back preserves the query", async () => {
    const state = seedState();
    const message = state.messages[0];
    if (!message) throw new Error("Missing message fixture");
    state.messages.push({
      ...message,
      id: "reply-unified",
      channelId: ENG_ID,
      threadId: "m-1",
      body: "zebra na resposta",
    });
    const { router } = await renderApp(`/org/${ORG_ID}/home`, { api: createFakeApi(state) });
    await settle(6);
    await focus();
    await typeIn("zebra");
    expect(screen().getByRole("option", { name: /zebra na resposta/ })).toBeTruthy();
    await key("Enter");
    await act(async () => fireEvent.click(screen().getByRole("combobox", { name: "Ordenar" })));
    await act(async () => fireEvent.click(screen().getByRole("option", { name: "Mais antigas" })));
    await settle(4);
    screen().getByRole("main").scrollTop = 420;
    await act(async () => fireEvent.click(screen().getByRole("link", { name: /zebra na resposta/ })));
    await settle(8);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/c/${ENG_ID}`);
    expect(router.state.location.search).toEqual({ m: "m-1", thread: "m-1", tm: "reply-unified" });
    await act(async () => router.history.back());
    await settle(6);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/search`);
    expect(box().value).toBe("zebra");
    expect(document.activeElement?.getAttribute("data-search-hit")).toBe("reply-unified");
    expect(screen().getByRole("main").scrollTop).toBe(420);
    expect(screen().getByRole("combobox", { name: "Ordenar" }).textContent).toContain("Mais antigas");
  });
});
