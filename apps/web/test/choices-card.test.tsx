import { afterEach, expect, test } from "bun:test";
import { ApiError, type ArtifactDetail, keys, type Message } from "@agenteschat/client";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { MessageLookContext } from "@agenteschat/ui";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { ChoicesCard } from "@/components/blocks/ChoicesCard";
import { CARDS, type Card, cardMessages, serveCards } from "../stories/chat/answered-cards";
import { said } from "../stories/chat/said";
import { ADA_ID, createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, renderPage, settle } from "./render";

afterEach(cleanup);

const QUESTIONS = [
  { question: "Quando?", options: [{ label: "Hoje" }, { label: "Amanhã" }] },
  { question: "Quem revisa?", options: [{ label: "Lia" }, { label: "Theo" }] },
];

async function card(questions = QUESTIONS, answer?: () => Promise<never>) {
  const api = createFakeApi();
  api.artifacts.get = async (_orgId, id) =>
    ({
      id,
      title: "Revisão",
      kind: "choices",
      createdBy: { type: "agent", id: ADA_ID },
      shownVersion: 1,
      content: { kind: "choices", questions },
    }) as unknown as ArtifactDetail;
  if (answer) api.artifacts.answerChoices = answer;
  const page = await renderPage(<ChoicesCard id="card-1" />, { api, org: true });
  await settle(6);
  return page;
}

const focused = () => document.activeElement as HTMLElement;
const key = async (k: string) => {
  await act(async () => fireEvent.keyDown(focused(), { key: k }));
  await settle(4);
};
const option = () => document.querySelector(".rq__choice") as HTMLElement;
/** Each answer's row: its words, whether it is the chosen one, whether it can be pressed. */
const rows = () =>
  [...document.querySelectorAll<HTMLElement>(".rq__choice")].map((b) => [
    b.textContent,
    "chosen" in b.dataset,
    b.matches("button:enabled"),
  ]);
const text = (selector: string) => [...document.querySelectorAll(selector)].map((e) => e.textContent);
const footButton = (label: string) =>
  [...document.querySelectorAll(".rq__foot button")].find((b) => b.textContent === label) as
    | HTMLButtonElement
    | undefined;

test("drawn as an agent's question: Pergunta, the question at a message's size, numbered rows and the key hint", async () => {
  const sent: unknown[] = [];
  const api = createFakeApi();
  api.artifacts.get = async (_orgId, id) =>
    ({
      id,
      title: "Cor do botão",
      kind: "choices",
      createdBy: { type: "agent", id: ADA_ID },
      shownVersion: 1,
      content: {
        kind: "choices",
        questions: [
          { question: "Qual cor?", options: [{ label: "Azul", description: "A de hoje" }, { label: "Verde" }] },
        ],
      },
    }) as unknown as ArtifactDetail;
  const answer = api.artifacts.answerChoices;
  api.artifacts.answerChoices = (...args) => {
    sent.push(args.slice(2));
    return answer(...args);
  };
  await renderPage(<ChoicesCard id="card-1" />, { api, org: true });
  await settle(6);
  // The question card's frame and parts (RequestCard), not a card of its own.
  expect(document.querySelector(".rq")).toBeTruthy();
  expect(document.querySelector(".rq__kind")?.textContent).toBe("Pergunta");
  expect(document.querySelector(".rq__lead")?.textContent).toBe("Qual cor?");
  expect(text(".rq__choice[data-choice] .rq__key")).toEqual(["1", "2"]);
  // An option's description: a quiet line under its words.
  expect(document.querySelector(".rq__choice .rq__choice-detail")?.textContent).toBe("A de hoje");
  expect(document.querySelector(".rq__choice--other")?.textContent).toBe("Outra resposta");
  // A number key answers.
  option().focus();
  await key("2");
  await settle(4);
  expect(sent).toHaveLength(1);
  expect((sent[0] as unknown[])[0]).toEqual([1]);
  // Answered: the same card, its rows in their order with the picked one marked, who answered on the last one's place.
  expect(document.querySelector(".rq__kind")?.textContent).toBe("Perguntou");
  expect(document.querySelector(".rq__lead")?.textContent).toBe("Qual cor?");
  expect(rows()).toEqual([
    ["1AzulA de hoje", false, false],
    ["Verde", true, false],
  ]);
  expect(document.querySelector(".rq__choices > li:last-child .rq__result-text")?.textContent).toBe("Você respondeu");
  // Its number keys answer nothing more.
  await act(async () => fireEvent.keyDown(document.querySelector(".rq__choices") as HTMLElement, { key: "1" }));
  expect(sent).toHaveLength(1);
});

test("the × folds the card for this reader, and Mostrar de novo brings it back", async () => {
  await card();
  await act(async () => fireEvent.click(document.querySelector(".rq__close button") as HTMLElement));
  await settle(2);
  expect(document.querySelector(".rq")).toBeNull();
  expect(document.querySelector(".choices__closed")?.textContent).toContain("Revisão · fechado");
  const again = [...document.querySelectorAll(".choices__closed button")].find(
    (b) => b.textContent === "Mostrar de novo",
  );
  await act(async () => fireEvent.click(again as HTMLElement));
  await settle(2);
  expect(document.querySelector(".rq__lead")?.textContent).toBe("Quando?");
});

test("a card put away comes back once someone else answers it, with no × and its room kept", async () => {
  const { services } = await card([QUESTIONS[0] as (typeof QUESTIONS)[number]]);
  const close = () => document.querySelector(".rq__close button") as HTMLElement;
  expect(close().style.visibility).toBe("");
  await act(async () => fireEvent.click(close()));
  await settle(2);
  expect(document.querySelector(".rq")).toBeNull();
  const answer = { userId: "u-joao", picks: [1], messageId: "m-1", at: new Date().toISOString() };
  await act(
    async () => void services.queryClient.setQueryData(keys.choices(ORG_ID, "card-1"), { id: "card-1", answer }),
  );
  await settle(2);
  expect(document.querySelector(".choices__closed")).toBeNull();
  expect(rows()).toEqual([
    ["1Hoje", false, false],
    ["Amanhã", true, false],
  ]);
  expect(document.querySelector(".rq__result-text")?.textContent).toContain("João");
  expect(close().style.visibility).toBe("hidden");
});

test("several questions: one at a time, 1 de 2 on the first line, Left and Right keep the focus on the rows, so number keys keep answering", async () => {
  await card();
  expect(document.querySelector(".rq__kind")?.textContent).toBe("Pergunta · 1 de 2");
  option().focus();
  await key("1");
  expect(document.querySelector(".rq__kind")?.textContent).toBe("Pergunta · 2 de 2");
  expect(focused().textContent).toContain("Lia");
  await key("ArrowLeft");
  expect(focused().className).toContain("rq__choice");
  expect(focused().textContent).toContain("Hoje");
  // The pick made before shows on its row.
  expect(focused().getAttribute("aria-pressed")).toBe("true");
  await key("ArrowRight");
  expect(focused().textContent).toContain("Lia");
});

test("someone answering first is no failure: no 'try again'; another error still says it", async () => {
  const one = [QUESTIONS[0] as (typeof QUESTIONS)[number]];
  await card(one, async () => {
    throw new ApiError(409, "choices.answered", "This card was already answered");
  });
  await act(async () => fireEvent.click(option()));
  await settle(6);
  expect(document.querySelector(".ac-toast")?.textContent ?? null).toBeNull();
  cleanup();
  await card(one, async () => {
    throw new ApiError(500, "internal", "boom");
  });
  await act(async () => fireEvent.click(option()));
  await settle(6);
  const toasts = [...document.querySelectorAll(".ac-toast")].map((t) => t.textContent);
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toContain("Não deu para mandar sua escolha");
});

test("a refusal the app has words for says its reason, not that the pick didn't go through", async () => {
  await card([QUESTIONS[0] as (typeof QUESTIONS)[number]], async () => {
    throw new ApiError(403, "forbidden", "Forbidden");
  });
  await act(async () => fireEvent.click(option()));
  await settle(6);
  const toasts = [...document.querySelectorAll(".ac-toast")].map((t) => t.textContent);
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toContain("Você não tem permissão para isso.");
});

test("Outra resposta: the last row opens a field; Enter sends what was written, and the card shows it", async () => {
  const sent: unknown[] = [];
  const one = [{ question: "Qual cor?", options: [{ label: "Azul" }, { label: "Verde" }] }];
  const api = createFakeApi();
  api.artifacts.get = async (_orgId, id) =>
    ({
      id,
      title: "Teste do cartão",
      kind: "choices",
      createdBy: { type: "agent", id: ADA_ID },
      shownVersion: 1,
      content: { kind: "choices", questions: one },
    }) as unknown as ArtifactDetail;
  const answer = api.artifacts.answerChoices;
  api.artifacts.answerChoices = (...args) => {
    sent.push(args.slice(2));
    return answer(...args);
  };
  await renderPage(<ChoicesCard id="card-1" />, { api, org: true });
  await settle(6);
  expect(text(".rq__choice")).toEqual(["1Azul", "2Verde", "Outra resposta"]);
  await act(async () => fireEvent.click(document.querySelector(".rq__choice--other") as HTMLElement));
  await settle(2);
  // Opening it sends nothing: the person writes first.
  expect(sent).toEqual([]);
  const field = document.querySelector(".rq__field textarea") as HTMLTextAreaElement;
  expect(document.activeElement).toBe(field);
  await act(async () => fireEvent.change(field, { target: { value: "  Um vermelho bem escuro  " } }));
  await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
  await settle(6);
  expect(sent).toHaveLength(1);
  expect((sent[0] as unknown[])[0]).toEqual([2]);
  expect((sent[0] as unknown[])[2]).toEqual(["Um vermelho bem escuro"]);
  expect(document.querySelector(".rq__field")).toBeNull();
  expect(rows().at(-1)).toEqual(["Um vermelho bem escuro", true, false]);
  expect(document.querySelector(".rq__foot .rq__result-text")?.textContent).toBe("Você respondeu");
});

test("Outra resposta from the keyboard: no number of its own, Down to its row opens the field; Cancelar sends nothing", async () => {
  await card();
  option().focus();
  // One past the last option names no row: the pencil row has no key, as on an agent's question.
  await key("3");
  expect(document.querySelector(".rq__field")).toBeNull();
  await key("ArrowDown");
  await key("ArrowDown");
  expect(focused().textContent).toBe("Outra resposta");
  await act(async () => fireEvent.click(focused()));
  await settle(2);
  expect(document.querySelector(".rq__field textarea")).toBeTruthy();
  await act(async () => fireEvent.click(footButton("Cancelar") as HTMLElement));
  await settle(2);
  expect(document.querySelector(".rq__field")).toBeNull();
  expect(document.querySelector(".rq__result")).toBeNull();
});

test("an agent's code between backticks stays code: in the question, and still once answered", async () => {
  await card([
    { question: "Rodo `bun test` antes do merge?", options: [{ label: "Sim" }, { label: "Não" }] },
    QUESTIONS[1] as (typeof QUESTIONS)[number],
  ]);
  expect(document.querySelector(".rq__lead code.ac-inlinecode")?.textContent).toBe("bun test");
  await act(async () => fireEvent.click(option()));
  await settle(4);
  await act(async () => fireEvent.click(option()));
  await settle(6);
  await act(async () => fireEvent.click(footButton("Voltar") as HTMLElement));
  expect(document.querySelector(".rq__lead code.ac-inlinecode")?.textContent).toBe("bun test");
});

test("a written answer is never cut: a counter near a message's limit, past it the field says so and Enviar waits", async () => {
  const sent: unknown[] = [];
  await card([QUESTIONS[0] as (typeof QUESTIONS)[number]], async (...args: unknown[]) => {
    sent.push(args);
    throw new ApiError(500, "internal", "not expected");
  });
  await act(async () => fireEvent.click(document.querySelector(".rq__choice--other") as HTMLElement));
  await settle(2);
  const field = document.querySelector(".rq__field textarea") as HTMLTextAreaElement;
  expect(field.getAttribute("maxlength")).toBeNull();
  const send = () => footButton("Enviar");
  const type = async (value: string) => {
    await act(async () => fireEvent.change(field, { target: { value } }));
    await settle(2);
  };
  // A long dictation shows nothing new.
  await type("Primeiro confirmamos o prazo com o time. ".repeat(60));
  expect(document.querySelector(".ac-limit")).toBeNull();
  expect(field.value.length).toBeGreaterThan(2000);
  // From 90% of the limit, a quiet counter.
  await type("a".repeat(90_120));
  expect(document.querySelector(".ac-limit--count")?.textContent).toBe("90.120 / 100.000");
  expect(field.getAttribute("aria-invalid")).toBeNull();
  expect((send() as HTMLButtonElement).disabled).toBe(false);
  // Past it: the field is invalid, the line names the limit and the way out, and nothing goes.
  await type("a".repeat(100_840));
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(document.querySelector(".ac-limit.ac-field__error")?.textContent).toBe(
    "A mensagem tem 100.840 caracteres e o limite é 100.000. Encurte a resposta.",
  );
  expect((send() as HTMLButtonElement).disabled).toBe(true);
  await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
  await settle(4);
  expect(sent).toEqual([]);
  expect(document.querySelector(".rq__result")).toBeNull();
});

test("answers that together pass a message's limit: the refusal says the sizes and to shorten the answer", async () => {
  const one = [QUESTIONS[0] as (typeof QUESTIONS)[number]];
  await card(one, async () => {
    throw new ApiError(400, "message.too_long", "Message is longer than 100000 characters", {
      length: 100_412,
      max: 100_000,
    });
  });
  await act(async () => fireEvent.click(option()));
  await settle(6);
  const toasts = [...document.querySelectorAll(".ac-toast")].map((t) => t.textContent);
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toContain("A mensagem tem 100.412 caracteres e o limite é 100.000. Encurte a resposta.");
});

test("the agent's recommended option says so on its quiet line; a card it went on with says it is going with it", async () => {
  const concepts = [
    {
      question: "Qual capa?",
      options: [{ label: "Clara", description: "Fundo branco", recommended: true as const }, { label: "Escura" }],
    },
  ];
  await card(concepts);
  expect(text(".rq__choice[data-choice] .rq__choice-detail")).toEqual(["Recomendada · Fundo branco"]);
  cleanup();
  const api = createFakeApi();
  api.artifacts.get = async (_orgId, id) =>
    ({
      id,
      title: "Capa",
      kind: "choices",
      createdBy: { type: "agent", id: ADA_ID },
      shownVersion: 1,
      content: { kind: "choices", questions: concepts, goOn: true },
    }) as unknown as ArtifactDetail;
  await renderPage(<ChoicesCard id="card-2" />, { api, org: true });
  await settle(6);
  expect(text(".rq__choice[data-choice] .rq__choice-detail")).toEqual(["Seguindo com esta · Fundo branco"]);
});

test("a link in an option's line opens on its own, outside the option's button, which the line still describes", async () => {
  const sent: unknown[] = [];
  await card(
    [
      {
        question: "Qual capa?",
        options: [
          { label: "Clara", description: "Veja [a prévia](https://example.com/clara) antes" },
          { label: "Escura", description: "Fundo preto" },
        ],
      },
    ] as never,
    async (...args: unknown[]) => {
      sent.push(args[2]);
      return new Promise<never>(() => {});
    },
  );
  const link = document.querySelector<HTMLAnchorElement>('a[href="https://example.com/clara"]');
  expect([link?.textContent, link?.closest("button") === null]).toEqual(["a prévia", true]);
  const line = document.getElementById(option().getAttribute("aria-describedby") ?? "");
  expect(line?.textContent).toBe("Veja a prévia antes");
  await act(async () => fireEvent.click(link as HTMLElement));
  expect(sent).toEqual([]);
  await act(async () => fireEvent.click(option()));
  await settle(4);
  expect(sent).toEqual([[0]]);
});

test("several questions, answered: the card stays on its step, and Voltar goes through what was picked", async () => {
  const api = createFakeApi();
  api.artifacts.get = async (_orgId, id) =>
    ({
      id,
      title: "Revisão",
      kind: "choices",
      createdBy: { type: "agent", id: ADA_ID },
      shownVersion: 1,
      content: { kind: "choices", questions: QUESTIONS },
    }) as unknown as ArtifactDetail;
  await renderPage(
    <MessageLookContext.Provider value={{ style: "comfortable", tone: "ink", mine: "#0a7", names: true }}>
      <ChoicesCard id="card-1" />
    </MessageLookContext.Provider>,
    { api, org: true },
  );
  await settle(6);
  await act(async () => fireEvent.click(document.querySelectorAll(".rq__choice")[1] as HTMLElement));
  await settle(4);
  await act(async () => fireEvent.click(option()));
  await settle(6);
  expect(document.querySelector(".rq__top-words")?.textContent).toBe("Quem revisa? · 2 de 2");
  expect(rows()).toEqual([
    ["Lia", true, false],
    ["2Theo", false, false],
  ]);
  // Who and when take the last line, the steps' row under it as it was.
  expect(document.querySelector(".rq__choice-told .rq__result-text")?.textContent).toBe("Você respondeu");
  await act(async () => fireEvent.click(footButton("Voltar") as HTMLElement));
  expect(document.querySelector(".rq__top-words")?.textContent).toBe("Quando? · 1 de 2");
  expect(rows()[1]).toEqual(["Amanhã", true, false]);
  expect(footButton("Voltar")?.disabled).toBe(true);
  expect(footButton("Próxima")?.disabled).toBe(false);
});

test("in the conversation the card says the pick: its message adds no line and no mark, and only what hangs from it shows", async () => {
  const card = CARDS[0] as Card;
  const [asked, pick] = cardMessages(card) as [Message, Message];
  const receipts = { seenBy: [ADA_ID], pickedBy: [], handled: [{ agentId: ADA_ID, runId: "r-1", status: "done" }] };
  const open = async (messages: Message[]) => {
    const state = seedState();
    state.messages = [...state.messages.filter((m) => m.channelId !== ENG_ID), ...messages] as typeof state.messages;
    const api = createFakeApi(state);
    serveCards(api);
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
    await settle(8);
  };
  const row = () => document.querySelector(`[data-message-id="${pick.id}"]`) as HTMLElement;
  await open([asked, { ...pick, receipts } as Message]);
  expect(document.querySelector(".rq__choice[data-chosen]")?.textContent).toContain("Forest");
  expect(row().childElementCount).toBe(0);
  cleanup();
  await open([
    asked,
    { ...pick, receipts, reactions: [{ reaction: "tada", count: 1, userIds: ["u-joao"] }] } as Message,
  ]);
  expect(row().querySelector(".ac-react")).toBeTruthy();
  expect(row().querySelector(".choice-reply")).toBeNull();
  cleanup();
  // Something was said in between: the pick is a line of its own, with no mark on it.
  await open([asked, said("m-between", { type: "person", id: "u-joao" }, "Lunch?", card.minutes - 0.5), pick]);
  expect(row().querySelector(".choice-reply")?.textContent).toBe("Which cover goes on the brochure? Forest");
  expect(row().querySelectorAll(".ac-receipt__check, .choice-reply svg")).toHaveLength(0);
});
