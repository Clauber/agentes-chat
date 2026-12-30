import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, fakeMachinesOf, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Missões", () => {
  test("an old link to the Missões tab opens Todas: no such tab, nothing to start one with, nothing asked of the server", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    await api.missions.create(ORG_ID, { agentId: ADA_ID, goal: "Construir o app mobile", channelId: ENG_ID });
    api.missions.list = () => Promise.reject(new Error("missions are retired"));
    await renderApp(`/org/${ORG_ID}/threads?tab=missions`, { api });
    await settle(6);
    expect(screen().getByRole("heading", { level: 1, name: "Threads" })).toBeTruthy();
    const tabs = screen().getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Todas", "Com trabalho", "Fechadas", "Arquivadas"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(screen().queryByRole("button", { name: /missão/i })).toBeNull();
  });

  test("a task's end in the chat names its computer only where the workspace has more than one", async () => {
    for (const computers of [["MacBook", "Mac mini"], ["MacBook"]]) {
      const state = seedState();
      const api = createFakeApi(state);
      for (const name of computers) fakeMachinesOf.get(api)?.pair({ name });
      state.messages.push({
        id: "m-task",
        channelId: ENG_ID,
        threadId: null,
        author: { type: "agent", id: ADA_ID },
        body: "Task done",
        mentionedAgentIds: [],
        agentRunId: null,
        meta: {
          bodyCode: "machine_task_done",
          bodyParams: { title: "Rodar os testes", computer: "MacBook", seconds: "120" },
        },
        createdAt: new Date().toISOString(),
      });
      const view = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
      await settle(8);
      const line = document.querySelector('[data-message-id="m-task"]') as HTMLElement;
      // The pill's words, its time in a slot of its own.
      expect(line.querySelector(".ac-eventpill__text")?.textContent).toBe(
        computers.length > 1 ? "“Rodar os testes” terminou em 2 min no MacBook" : "“Rodar os testes” terminou em 2 min",
      );
      view.unmount();
    }
  });

  test("a thread with a mission still open is a row like any other, and says it waits on me", async () => {
    const api = createFakeApi(seedState());
    const base = { channelId: ENG_ID, firstMessageId: "m1", lastMessageId: "m1" };
    const made = await api.threads.create(ORG_ID, {
      ...base,
      title: "App mobile",
      mission: { id: "mission_1", agentId: ADA_ID, status: "active", planDone: 4, planTotal: 12, waitingYou: 2 },
    } as Parameters<typeof api.threads.create>[1]);
    const list = api.threads.list;
    api.threads.list = async (orgId, filters) => {
      const page = await list(orgId, filters);
      return { ...page, threads: page.threads.map((x) => (x.id === made.id ? { ...x, needsYou: true } : x)) };
    };
    await renderApp(`/org/${ORG_ID}/threads`, { api });
    await settle(6);
    const row = screen().getByRole("article", { name: "App mobile" });
    expect(row.textContent).not.toMatch(/miss(ão|ões)/i);
    expect(within(row).getByText("Esperando você")).toBeTruthy();
  });

  test("an old proposal's thread-start marker (no link card in the reply) shows the mission card instead", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const mission = await api.missions.create(ORG_ID, {
      agentId: ADA_ID,
      goal: "Fotos",
      title: "Fotos",
      channelId: ENG_ID,
    });
    const start = {
      title: "Fotos",
      contextChannelId: ENG_ID,
      firstMessageId: "m-old",
      lastMessageId: "m-old",
      count: 1,
    };
    state.messages.push({
      id: "root-old",
      channelId: ENG_ID,
      threadId: null,
      author: { type: "person", id: "u-walter" },
      body: "Fotos",
      mentionedAgentIds: [],
      agentRunId: null,
      meta: { threadStart: { ...start, moved: false, movedCount: 0 } },
      createdAt: new Date().toISOString(),
    });
    await api.threads.create(ORG_ID, {
      id: "root-old",
      channelId: ENG_ID,
      firstMessageId: "m-old",
      lastMessageId: "m-old",
      title: "Fotos",
      mission: { id: mission.id, agentId: ADA_ID, status: "proposed", planDone: 0, planTotal: 0, waitingYou: 0 },
    } as Parameters<typeof api.threads.create>[1]);
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
    await settle(8);
    expect(screen().getByRole("region", { name: "Missão Fotos" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("Este trecho virou contexto da thread");
  });
});
