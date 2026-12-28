import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError, type Message } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, type FakeState, NOW, ORG_ID, seedDm, seedState } from "./fake-api";
import { fakeVoiceCalls } from "./fakes/calls";
import { renderApp, screen, settle } from "./render";

/** Reporting a message and blocking a person, in the app a person uses (ADR 0347). */

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const JOAO = "u-joao";
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(6);
};
const row = (id: string) => document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;
const button = (name: string, within_: HTMLElement = document.body) => within(within_).getByRole("button", { name });
const called = (state: FakeState, method: string) =>
  state.calls.filter((c) => c.method === method).map((c) => (c.args as unknown[]).slice(1));

const said = (id: string, author: Message["author"], body: string, ago: number, fields: Partial<Message> = {}) =>
  ({
    id,
    channelId: ENG_ID,
    threadId: null,
    author,
    body,
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: new Date(NOW.getTime() - ago * 60_000).toISOString(),
    ...fields,
  }) as Message;

/** A server that knows blocks and reads reports, with a person's, an agent's and my own message in #eng. */
function seeded(): FakeState {
  const state = seedState({ authConfig: { feedback: true, cloud: true } });
  if (state.me) state.me.user.aiSharing = true;
  state.messages = [
    said("m-joao", { type: "person", id: JOAO }, "Uma frase do João", 9),
    said("m-ada", { type: "agent", id: ADA_ID }, "Uma frase da Ada", 8),
    said("m-mine", { type: "person", id: "u-walter" }, "Uma frase minha", 7),
  ];
  return state;
}
const go = async (state: FakeState, path = `c/${ENG_ID}`) => {
  await renderApp(`/org/${ORG_ID}/${path}`, { api: createFakeApi(state) });
  await settle(8);
};
const menuOf = async (id: string) => {
  await act(async () => fireEvent.contextMenu(row(id), { clientX: 40, clientY: 60 }));
  await settle(2);
  return screen().getAllByRole("menuitem");
};
const report = () => screen().queryByRole("menuitem", { name: "Denunciar" });

describe("reporting a message", () => {
  test("sends the one reason picked, says where the answer comes, and leads to blocking its author", async () => {
    const state = seeded();
    await go(state);
    await menuOf("m-joao");
    await click(screen().getByRole("menuitem", { name: "Denunciar" }));
    const dialog = screen().getByRole("dialog", { name: "Denunciar a mensagem de João" });
    expect((button("Enviar denúncia", dialog) as HTMLButtonElement).disabled).toBe(true);
    await click(within(dialog).getByRole("radio", { name: "Golpe ou mentira" }));
    await click(button("Enviar denúncia", dialog));
    expect(called(state, "moderation.report")).toEqual([["m-joao", "scam"]]);
    const done = screen().getByRole("dialog", { name: "Denúncia enviada" });
    expect(done.textContent).toContain(state.me?.user.email ?? "none");
    await click(button("Bloquear João", done));
    await click(button("Bloquear", screen().getByRole("dialog", { name: "Bloquear João?" })));
    expect(called(state, "moderation.block")).toEqual([[JOAO]]);
    expect(screen().queryByRole("dialog")).toBeNull();
  });

  test("a report the server didn't take keeps the reason, to send again", async () => {
    const state = seeded();
    state.reportError = new ApiError(429, "rate_limited", "Too many");
    await go(state);
    await menuOf("m-joao");
    await click(screen().getByRole("menuitem", { name: "Denunciar" }));
    await click(screen().getByRole("radio", { name: "Conteúdo sexual" }));
    await click(button("Enviar denúncia"));
    expect(screen().queryByRole("dialog", { name: "Denúncia enviada" })).toBeNull();
    state.reportError = undefined;
    await click(button("Enviar denúncia"));
    expect(called(state, "moderation.report")).toEqual([
      ["m-joao", "sexual"],
      ["m-joao", "sexual"],
    ]);
    expect(screen().getByRole("dialog", { name: "Denúncia enviada" })).toBeTruthy();
  });

  test("an agent's message is reported too, with nobody to block after it", async () => {
    await go(seeded());
    await menuOf("m-ada");
    await click(screen().getByRole("menuitem", { name: "Denunciar" }));
    await click(screen().getByRole("radio", { name: "Outra coisa" }));
    await click(button("Enviar denúncia"));
    const done = screen().getByRole("dialog", { name: "Denúncia enviada" });
    expect(within(done).queryByRole("button", { name: /^Bloquear/ })).toBeNull();
  });

  test("my own message has nothing to report", async () => {
    await go(seeded());
    await menuOf("m-mine");
    expect(report()).toBeNull();
  });

  test("a server whose reports nobody reads offers none", async () => {
    const state = seeded();
    state.authConfig = { feedback: false };
    await go(state);
    await menuOf("m-joao");
    expect(report()).toBeNull();
  });

  test("on a server of one's own the note says it goes to who runs it", async () => {
    const state = seeded();
    state.authConfig = { feedback: true, cloud: false };
    await go(state);
    await menuOf("m-joao");
    await click(screen().getByRole("menuitem", { name: "Denunciar" }));
    expect(screen().getByRole("dialog").textContent).toContain("quem administra este servidor");
  });
});

describe("a person I blocked", () => {
  const blocked = () => {
    const state = seeded();
    state.personBlocks = [JOAO];
    return state;
  };

  test("in a channel each message is one line until I show that one", async () => {
    const state = blocked();
    state.messages.push(said("m-joao-2", { type: "person", id: JOAO }, "Outra frase dele", 6));
    await go(state);
    expect(row("m-joao").textContent).toContain("Mensagem de alguém que você bloqueou");
    expect(document.body.textContent).not.toContain("Uma frase do João");
    expect(row("m-ada").textContent).toContain("Uma frase da Ada");
    await click(button("Mostrar", row("m-joao")));
    expect(row("m-joao").textContent).toContain("Uma frase do João");
    // With whose it is: nothing above says it.
    expect(row("m-joao").textContent).toContain("João");
    expect(document.body.textContent).not.toContain("Outra frase dele");
  });

  test("an answer that quotes them doesn't say their words", async () => {
    const state = blocked();
    state.messages.push(
      said("m-answer", { type: "agent", id: ADA_ID }, "Concordo", 5, {
        meta: {
          replyTo: {
            messageId: "m-joao",
            author: { type: "person", id: JOAO },
            authorName: "João",
            excerpt: "Uma frase do João",
          },
        },
      }),
    );
    await go(state);
    expect(row("m-answer").textContent).toContain("Concordo");
    expect(row("m-answer").textContent).not.toContain("Uma frase do João");
  });

  test("our direct conversation stays readable, with no field and no call, until I unblock them", async () => {
    const state = blocked();
    state.voiceCalls = fakeVoiceCalls();
    seedDm(state, { type: "person", id: JOAO }, { body: "Oi, tudo bem?" });
    await go(state, `dm/person/${JOAO}`);
    expect(document.body.textContent).toContain("Oi, tudo bem?");
    expect(document.querySelector(".ac-composer")).toBeNull();
    expect(screen().queryByRole("button", { name: "Ligar para João" })).toBeNull();
    expect(screen().getByText("Você bloqueou João.")).toBeTruthy();
    await click(button("Desbloquear"));
    expect(called(state, "moderation.unblock")).toEqual([[JOAO]]);
    expect(document.querySelector(".ac-composer")).toBeTruthy();
    expect(screen().getByRole("button", { name: "Ligar para João" })).toBeTruthy();
  });

  test("the conversation's menu blocks them, once I read what it does", async () => {
    const state = seeded();
    seedDm(state, { type: "person", id: JOAO });
    await go(state, `dm/person/${JOAO}`);
    const more = within(document.querySelector(".channel__header") as HTMLElement).getByRole("button", {
      name: "Mais opções",
    });
    await act(async () => {
      fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
      fireEvent.click(more);
    });
    await settle(4);
    await click(screen().getByRole("menuitem", { name: "Bloquear João" }));
    const dialog = screen().getByRole("dialog", { name: "Bloquear João?" });
    expect(called(state, "moderation.block")).toEqual([]);
    await click(button("Bloquear", dialog));
    expect(called(state, "moderation.block")).toEqual([[JOAO]]);
    expect(screen().getByText("Você bloqueou João.")).toBeTruthy();
  });

  test("Settings says how many, lists them and undoes it", async () => {
    const state = blocked();
    await go(state, "settings/account");
    const way = screen().getByRole("button", { name: /^Pessoas bloqueadas/ });
    expect(way.textContent).toContain("1");
    await click(way);
    const dialog = screen().getByRole("dialog", { name: "Pessoas bloqueadas" });
    await click(button("Desbloquear João", dialog));
    expect(called(state, "moderation.unblock")).toEqual([[JOAO]]);
    expect(dialog.textContent).toContain("Você não bloqueou ninguém.");
  });
});
