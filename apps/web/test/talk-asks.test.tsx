import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, saidIn, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const typeIn = (el: HTMLTextAreaElement, value: string) =>
  act(async () => {
    fireEvent.change(el, { target: { value, selectionStart: value.length, selectionEnd: value.length } });
  });

/** Ada answers only her owner (João); I am Walter. */
const onlyOwner = () => {
  const state = seedState();
  const ada = state.agents.find((a) => a.id === ADA_ID);
  if (ada) ada.audience = { mode: "owner", userIds: [] };
  return state;
};

const go = async (state: ReturnType<typeof seedState>) => {
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
  await settle(8);
  return state;
};

const row = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;

describe("asking to talk to an agent that doesn't answer you", () => {
  test("under my message: why, and Pedir para falar sends the ask to her owner", async () => {
    const state = onlyOwner();
    state.messages.push({
      id: "m-mine",
      channelId: ENG_ID,
      threadId: null,
      author: { type: "person", id: state.me?.user.id ?? "" },
      body: "@ada revisa o rascunho do contrato?",
      mentionedAgentIds: [ADA_ID],
      agentRunId: null,
      createdAt: new Date().toISOString(),
    });
    await go(state);
    const mine = row("m-mine");
    expect(mine.textContent).toContain("Ada ainda não responde a você.");
    await click(within(mine).getByRole("button", { name: "Pedir para falar" }));
    await settle(4);
    expect(state.calls.some((c) => c.method === "notifications.askToTalk")).toBe(true);
    expect(saidIn(row("m-mine"))).toContain("Pedido enviado a João. Ada responde aqui se for liberado.");
    expect(within(row("m-mine")).queryByRole("button", { name: "Pedir para falar" })).toBeNull();
  });

  test("who looks after her decides in place; nobody else sees the card", async () => {
    const state = seedState();
    state.messages.push({
      id: "m-theirs",
      channelId: ENG_ID,
      threadId: null,
      author: { type: "person", id: "u-joao" },
      body: "@ada consegue olhar?",
      mentionedAgentIds: [ADA_ID],
      agentRunId: null,
      createdAt: new Date().toISOString(),
    });
    state.talkAsks = [
      {
        id: "ask-1",
        agentId: ADA_ID,
        channelId: ENG_ID,
        messageId: "m-theirs",
        requesterUserId: "u-joao",
        status: "pending",
        decidedByUserId: null,
        sentTo: [],
        canDecide: true,
        createdAt: new Date().toISOString(),
      },
    ];
    await go(state);
    const theirs = row("m-theirs");
    expect(saidIn(theirs)).toContain("João quer falar com Ada");
    expect(saidIn(theirs)).toContain("Só quem cuida de Ada vê isto");
    await click(within(theirs).getByRole("button", { name: "Responder esta vez" }));
    await settle(4);
    expect(state.calls.find((c) => c.method === "notifications.decideTalkAsk")?.args).toEqual([
      ORG_ID,
      "ask-1",
      "once",
    ]);
    expect(saidIn(row("m-theirs"))).not.toContain("João quer falar com Ada");
  });

  test("the composer says it before sending", async () => {
    await go(onlyOwner());
    const box = screen().getByRole("combobox", { name: /Mensagem para/ }) as HTMLTextAreaElement;
    await typeIn(box, "@ada oi");
    expect(document.body.textContent).toContain(
      "Ada ainda não responde a você. Depois de enviar, você pode pedir para falar.",
    );
    await typeIn(box, "oi");
    expect(document.body.textContent).not.toContain("Depois de enviar, você pode pedir para falar.");
  });

  /** Every agent answers only João. */
  const allJoaos = () => {
    const state = onlyOwner();
    for (const a of state.agents) {
      a.audience = { mode: "owner", userIds: [] };
      a.ownerUserId = "u-joao";
    }
    return state;
  };
  const box = () => screen().getByRole("combobox", { name: /Mensagem para/ }) as HTMLTextAreaElement;
  const send = async (text: string) => {
    await typeIn(box(), text);
    await act(async () => fireEvent.keyDown(box(), { key: "Enter" }));
    await settle(6);
  };
  const said = /só respondem? a João por enquanto\./g;
  const times = () => document.body.textContent?.match(said)?.length ?? 0;

  test("where no agent answers me, every message says who they answer, once, under the last one", async () => {
    const state = await go(allJoaos());
    expect(times()).toBe(0);
    await send("alguém viu o relatório?");
    expect(times()).toBe(1);
    await send("e o de ontem?");
    expect(times()).toBe(1);
    const last = state.messages.find((m) => m.body === "e o de ontem?");
    expect(saidIn(row(last?.id ?? ""))).toMatch(said);
    await click(screen().getByRole("button", { name: "Pedir a João" }));
    await settle(4);
    expect(state.calls.find((c) => c.method === "notifications.askToTalk")?.args[1]).toMatchObject({
      messageId: last?.id,
    });
    expect(saidIn(row(last?.id ?? ""))).toContain("Pedido enviado a João.");
    expect(screen().queryByRole("button", { name: "Pedir a João" })).toBeNull();
    // While it waits, the next message says so instead of asking him again.
    await send("alguém?");
    expect(screen().queryByRole("button", { name: "Pedir a João" })).toBeNull();
    expect(saidIn(row(state.messages.find((m) => m.body === "alguém?")?.id ?? ""))).toContain("Pedido enviado a João.");
  });

  test("the right hand answering me changes nothing: alone, it stays silent there too", async () => {
    const state = allJoaos();
    withRightHand(state);
    await go(state);
    await send("alguém viu o relatório?");
    expect(times()).toBe(1);
  });

  test("where the agents wait for a mention, a message that names nobody says nothing: whom they answer isn't why", async () => {
    const state = allJoaos();
    for (const a of state.agents) state.autoReply[`${a.id}:${ENG_ID}`] = false;
    await go(state);
    await send("alguém viu o relatório?");
    expect(times()).toBe(0);
  });

  test("a message for a person or for everyone, or where one agent answers me, says nothing", async () => {
    const state = await go(allJoaos());
    const joao = state.members.find((m) => m.userId === "u-joao");
    await send(`@${joao?.handle} viu o relatório?`);
    expect(times()).toBe(0);
    await send("@todos a reunião mudou para as 15h");
    expect(times()).toBe(0);
    cleanup();
    await go(onlyOwner());
    await send("alguém viu o relatório?");
    expect(document.body.textContent).not.toMatch(/por enquanto/);
  });

  test("who looks after the agent decides under a message that named nobody", async () => {
    const state = seedState();
    state.messages.push({
      id: "m-nobody",
      channelId: ENG_ID,
      threadId: null,
      author: { type: "person", id: "u-joao" },
      body: "alguém consegue olhar?",
      mentionedAgentIds: [],
      agentRunId: null,
      createdAt: new Date().toISOString(),
    });
    state.talkAsks = [
      {
        id: "ask-2",
        agentId: ADA_ID,
        channelId: ENG_ID,
        messageId: "m-nobody",
        requesterUserId: "u-joao",
        status: "pending",
        decidedByUserId: null,
        sentTo: [],
        canDecide: true,
        createdAt: new Date().toISOString(),
      },
    ];
    await go(state);
    expect(saidIn(row("m-nobody"))).toContain("João quer falar com Ada");
  });
});
