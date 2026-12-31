import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { Message } from "@agenteschat/client";
import { draftKeyOf } from "@agenteschat/client/lib/composer-drafts";
import { MAX_MESSAGE_LENGTH } from "@agenteschat/client/lib/message-length";
import { forgetQuotes, messageSource, rememberQuote } from "@agenteschat/client/lib/quotes";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, GENERAL_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

const KEY = draftKeyOf(GENERAL_ID);
afterEach(() => {
  cleanup();
  forgetQuotes(KEY);
  localStorage.clear();
  window.getSelection()?.removeAllRanges();
});

const PLAN_ID = "0193b6a4-7c1e-7d2a-9f3b-1a2b3c4d5e6f";

/** The seed plus one message of João in #general. */
const withPlan = () => {
  const state = seedState();
  state.messages.push({
    id: PLAN_ID,
    channelId: GENERAL_ID,
    threadId: null,
    author: { type: "person", id: "u-joao" },
    body: "Rodar a migração de preços na sexta de manhã. Mandar o e-mail às 10h de sábado.",
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: new Date().toISOString(),
  });
  return state;
};

const cards = () => [...document.querySelectorAll<HTMLElement>(".draft-quotes .fwd")];
const composer = () => screen().getByRole("combobox", { name: /Mensagem para/ }) as HTMLTextAreaElement;

/** Selects `words` inside the message's text, as a drag would. */
const select = async (words: string) => {
  const text = [...document.querySelectorAll(".ac-msg__text")].find((el) => el.textContent?.includes(words));
  const walker = document.createTreeWalker(text as Node, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !node.textContent?.includes(words)) node = walker.nextNode();
  if (!node) throw new Error(`no text with ${words}`);
  const start = node.textContent?.indexOf(words) ?? 0;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, start + words.length);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  await act(async () => void document.dispatchEvent(new Event("selectionchange")));
};

describe("Citar: several passages in one message", () => {
  test("Citar by the selection and the Q key put each passage in the draft, and Enter sends them with their source", async () => {
    const state = withPlan();
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: createFakeApi(state) });
    await settle(8);

    await select("na sexta de manhã");
    const button = screen().getByRole("button", { name: /Citar/ });
    await act(async () => fireEvent.click(button));
    await settle(2);
    expect(composer().value).toBe("");
    expect(cards()).toHaveLength(1);
    expect(screen().queryByRole("button", { name: /Citar/ })).toBeNull();

    await act(async () => fireEvent.change(composer(), { target: { value: "Na quinta." } }));
    composer().setSelectionRange(composer().value.length, composer().value.length);
    await select("às 10h de sábado");
    await act(async () => fireEvent.keyDown(document.body, { key: "q" }));
    await settle(2);
    // What is said about the first goes up with it, and the field is for the second.
    expect(composer().value).toBe("");
    expect(cards().map((c) => c.textContent)).toEqual([
      expect.stringMatching(/^Citação 1.*João.*na sexta de manhãNa quinta\.$/),
      expect.stringMatching(/^Citação 2.*João.*às 10h de sábado$/),
    ]);

    await act(async () => fireEvent.change(composer(), { target: { value: "Segunda." } }));
    await act(async () => fireEvent.keyDown(composer(), { key: "Enter" }));
    await settle(4);
    const post = state.calls.find((c) => c.method === "chat.post")?.args[2] as Record<string, unknown>;
    expect(post.body).toBe("> na sexta de manhã\nNa quinta.\n\n> às 10h de sábado\nSegunda.");
    expect(post.quotes).toEqual([
      { text: "na sexta de manhã", messageId: PLAN_ID },
      { text: "às 10h de sábado", messageId: PLAN_ID },
    ]);
    expect(cards()).toEqual([]);
  });
});

describe("the cards over the field", () => {
  const A = "na sexta de manhã";
  const B = "às 10h de sábado";
  const from = () => messageSource(withPlan().messages.at(-1) as Message, "João");
  const type = (value: string) => act(async () => void fireEvent.change(composer(), { target: { value } }));
  const press = async (el: Element, key: string) => {
    await act(async () => void fireEvent.keyDown(el, { key }));
    await settle(4);
  };
  /** #general with both passages quoted, and `draft` in its box. */
  const open = async (draft: string) => {
    const state = withPlan();
    const { sockets, router } = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: createFakeApi(state) });
    await settle(8);
    await act(async () => {
      rememberQuote(KEY, A, from());
      rememberQuote(KEY, B, from());
    });
    await type(draft);
    return { state, router, socket: sockets.last() };
  };
  const BOTH = `> ${A}\nPrimeira.\n\n> ${B}\nSegunda.`;
  const sent = async (state: Awaited<ReturnType<typeof open>>["state"]) => {
    await press(composer(), "Enter");
    return (state.calls.find((c) => c.method === "chat.post")?.args[2] as { body: string } | undefined)?.body;
  };

  test("a card opens the whole passage with its comment, and the focus comes back to it", async () => {
    const { state } = await open(BOTH);
    const [first] = cards();
    first?.focus();
    await act(async () => fireEvent.click(first as HTMLElement));
    await settle(4);
    const dialog = () => screen().getByRole("dialog", { name: "Citação" });
    expect(dialog().textContent).toContain(A);
    await press(within(dialog()).getByRole("textbox"), "Escape");
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(cards()[0] as HTMLElement);

    await act(async () => fireEvent.click(cards()[0] as HTMLElement));
    await settle(4);
    const comment = within(dialog()).getByRole("textbox", { name: "Comentário" }) as HTMLTextAreaElement;
    expect(comment.value).toBe("Primeira.");
    await act(async () => fireEvent.change(comment, { target: { value: "Mudei." } }));
    await act(async () => fireEvent.click(within(dialog()).getByRole("button", { name: "Salvar" })));
    await settle(4);
    expect(composer().value).toBe("Segunda.");
    expect(await sent(state)).toBe(BOTH.replace("Primeira.", "Mudei."));
  });

  test("a draft past the limit goes as a file, and what it quotes stays a card and goes with it", async () => {
    const { state } = await open(`> ${A}\n${"a".repeat(MAX_MESSAGE_LENGTH)}`);
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Enviar como arquivo" })));
    await settle(6);
    expect(document.querySelector(".ac-composer__file")?.textContent).toContain(".txt");
    expect(composer().value).toBe("");
    expect(cards()).toHaveLength(1);
    expect(await sent(state)).toBe(`> ${A}`);
    const post = state.calls.find((c) => c.method === "chat.post")?.args[2];
    expect(post).toMatchObject({ quotes: [{ text: A, messageId: PLAN_ID }], attachments: [expect.any(String)] });
  });

  test("Delete takes a card out and keeps what was said, the focus on the next one and then on the field", async () => {
    const { state } = await open(BOTH);
    cards()[0]?.focus();
    await press(cards()[0] as HTMLElement, "Delete");
    await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    // The first comment opens the draft now.
    expect(cards().map((c) => c.textContent)).toEqual([
      expect.stringContaining("Primeira."),
      expect.stringContaining(B),
    ]);
    expect(document.activeElement).toBe(cards()[0] as HTMLElement);
    await press(cards()[1] as HTMLElement, "Backspace");
    await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    expect(cards()).toEqual([]);
    expect(document.activeElement).toBe(composer());
    expect(await sent(state)).toBe("Primeira.\n\n\nSegunda.");
  });

  test("a deleted message's words leave the box at once, and it is still the person's to send or take out", async () => {
    const { socket } = await open(`> ${A}\nMinha.`);
    await act(async () => socket.open());
    await act(async () => socket.push({ type: "subscribed", channelId: GENERAL_ID }));
    await act(async () =>
      socket.push({
        type: "event",
        channelId: GENERAL_ID,
        event: { type: "message.deleted", channelId: GENERAL_ID, threadId: null, messageId: PLAN_ID },
      }),
    );
    await settle(4);
    expect(cards()[0]?.textContent).toContain("Mensagem original apagada");
    expect(document.body.textContent).not.toContain(A);
    await act(async () => fireEvent.click(cards()[0] as HTMLElement));
    await settle(4);
    expect(screen().queryByRole("button", { name: "Ir para a mensagem original" })).toBeNull();
    expect(screen().getByRole("dialog").textContent).not.toContain(A);
  });

  test("a message deleted while its conversation was closed is not in the box when it opens again", async () => {
    const { state, socket, router } = await open(`> ${A}\nMinha.`);
    await act(async () => socket.open());
    await act(async () => socket.push({ type: "subscribed", channelId: GENERAL_ID }));
    const go = async (channelId: string) => {
      await act(async () => router.navigate({ to: `/org/${ORG_ID}/c/${channelId}` }));
      await settle(8);
      await act(async () => socket.push({ type: "subscribed", channelId }));
      await settle(8);
    };
    await go(ENG_ID);
    state.messages = state.messages.filter((m) => m.id !== PLAN_ID);
    await go(GENERAL_ID);
    expect(cards()[0]?.textContent).toContain("Mensagem original apagada");
    expect(composer().value).toBe("Minha.");
  });

  test("going to the source keeps the comment written on the way", async () => {
    await open(BOTH);
    await act(async () => fireEvent.click(cards()[0] as HTMLElement));
    await settle(4);
    const dialog = within(screen().getByRole("dialog", { name: "Citação" }));
    await act(async () => void fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Mudei." } }));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Ir para a mensagem original" })));
    await settle(4);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(cards()[0]?.textContent).toContain("Mudei.");
  });

  test("the opening words' card, emptied, hands the focus to the next one", async () => {
    await open(`Olá.\n\n> ${A}\nMinha.`);
    await act(async () => fireEvent.click(cards()[0] as HTMLElement));
    await settle(4);
    const dialog = within(screen().getByRole("dialog"));
    await act(async () => void fireEvent.change(dialog.getByRole("textbox"), { target: { value: "" } }));
    await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Salvar" })));
    await act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))));
    await settle(4);
    expect(cards()).toHaveLength(1);
    expect(document.activeElement).toBe(cards()[0] as HTMLElement);
  });

  test("words before a quote have a card of their own, and a passage nothing is known of has no name", async () => {
    await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api: createFakeApi(withPlan()) });
    await settle(8);
    await act(async () => rememberQuote(KEY, A, null));
    await type(`Olá.\n\n> ${A}\nMinha.`);
    expect(cards().map((c) => c.textContent)).toEqual(["Texto do rascunhoOlá.", `Citação 1${A}`]);
    expect(cards()[1]?.querySelector("time, .ac-avatar")).toBeNull();
    expect(composer().value).toBe("Minha.");
  });
});
