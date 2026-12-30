import type { AgentQuestion, ApiClient, ArtifactDetail, ChoiceQuestion, Message } from "@agenteschat/client";
import { ADA_ID, ENG_ID, type FakeState, NOW, withChatPrefs } from "../../test/fake-api";
import { said } from "./said";

const ada = { type: "agent", id: ADA_ID } as const;
const at = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

type Answer = { userId?: string; picks: number[]; others?: (string | null)[] };
/** A choice card on Ada's message and, answered by me, the pick's own message right under it. */
export type Card = { id: string; body: string; minutes: number; questions: ChoiceQuestion[]; answer?: Answer };

const COVER: ChoiceQuestion = {
  question: "Which cover goes on the brochure?",
  options: [
    { label: "Harbor", description: "One ink, the cheapest" },
    { label: "Forest", description: "Two inks, reads well from afar", recommended: true },
    { label: "Night sky", description: "Four inks" },
  ],
};
const PAPER: ChoiceQuestion = {
  question: "On which paper?",
  options: [{ label: "Matte" }, { label: "Recycled" }, { label: "Glossy" }],
};

export const CARDS: Card[] = [
  {
    id: "c-one",
    body: "The brochure is laid out, it only needs a cover.",
    minutes: 50,
    questions: [COVER],
    answer: { picks: [1] },
  },
  {
    id: "c-steps",
    body: "Two quick choices and it goes to the printer.",
    minutes: 46,
    questions: [COVER, PAPER],
    answer: { picks: [1, 1] },
  },
  {
    id: "c-words",
    body: "Last one about the brochure.",
    minutes: 42,
    questions: [PAPER],
    answer: { picks: [3], others: ["Whatever the printer has in stock, as long as it folds well"] },
  },
  {
    id: "c-other",
    body: "Who checks the proof?",
    minutes: 38,
    questions: [{ question: "Who reads the proof?", options: [{ label: "João" }, { label: "Walter" }] }],
    answer: { userId: "u-joao", picks: [0] },
  },
];

/** The artifacts and answers of `cards`, on the fake server. */
export function serveCards(api: ApiClient, cards: Card[] = CARDS) {
  const { get, choices } = api.artifacts;
  const of = (id: string) => cards.find((c) => c.id === id);
  api.artifacts.get = async (orgId, id, ...rest) => {
    const card = of(id);
    if (!card) return get(orgId, id, ...rest);
    return {
      id,
      title: card.body,
      kind: "choices",
      createdBy: { type: "agent", id: ADA_ID },
      shownVersion: 1,
      content: { kind: "choices", questions: card.questions },
    } as unknown as ArtifactDetail;
  };
  api.artifacts.choices = async (orgId, id) => {
    const card = of(id);
    if (!card) return choices(orgId, id);
    const a = card.answer;
    return {
      id,
      answer: a ? { userId: "u-walter", messageId: null, at: at(card.minutes - 1), ...a } : null,
    };
  };
}

/** The messages of a choice card: Ada's, and the pick's when it is answered. */
export function cardMessages(card: Card): Message[] {
  const asked = said(card.id, ada, card.body, card.minutes, { meta: { artifacts: [{ id: card.id, version: 1 }] } });
  const a = card.answer;
  if (!a) return [asked];
  const answers = card.questions.map((q, i) => ({
    question: q.question,
    answer: a.others?.[i] ?? q.options[a.picks[i] ?? -1]?.label ?? "",
  }));
  const person = { type: "person", id: a.userId ?? "u-walter" } as const;
  const body = answers.map((r) => `${r.question} ${r.answer}`).join("\n");
  return [
    asked,
    said(`${card.id}-pick`, person, body, card.minutes - 1, { meta: { choiceReply: { id: card.id, answers } } }),
  ];
}

/** Ada's question (`ask_user`, or her request for a location), as it stands. */
export function questionMessage(id: string, minutes: number, question: Partial<AgentQuestion>, why?: string): Message {
  return said(id, ada, "", minutes, {
    agentRunId: `r-${id}`,
    meta: {
      ...(why ? { why } : {}),
      question: {
        id: `q-${id}`,
        agentId: ADA_ID,
        runId: `r-${id}`,
        channelId: ENG_ID,
        threadId: null,
        messageId: id,
        text: "Do I roll back the morning deploy or wait for the fix?",
        choices: ["Roll back now", "Wait for the fix"],
        status: "open",
        answer: null,
        answeredByUserId: null,
        ...question,
      },
    },
  });
}

/** Every card Ada asks with, answered: what was chosen marked where it was, who answered and when in the last line. */
export function answeredCards(state: FakeState) {
  const answered = { status: "answered", answeredByUserId: "u-walter" } as const;
  withChatPrefs(state, { channelStyle: "bubbles" });
  state.approvals = [];
  state.messages = [
    ...state.messages.filter((m) => m.channelId !== ENG_ID),
    ...CARDS.flatMap(cardMessages),
    questionMessage(
      "a-picked",
      34,
      { ...answered, answer: "Wait for the fix", answeredAt: at(33) },
      "The fix is in review and takes about 20 minutes.",
    ),
    questionMessage("a-words", 30, { ...answered, answer: "Roll back, and tell the team", answeredAt: at(29) }),
    questionMessage("a-skipped", 26, { ...answered, dismissed: true, answeredAt: at(25) }),
    questionMessage("a-expired", 22, { status: "answered" }),
    questionMessage("a-place", 18, {
      ...answered,
      kind: "location",
      text: "Where are you now? I'll look for the nearest office.",
      choices: null,
      sharedLocation: { address: "12 Example Street, Springfield", approximate: false },
      answeredAt: at(17),
    }),
    said("a-secret", ada, "", 14, {
      agentRunId: "r-secret",
      meta: {
        secretRequest: {
          id: "00000000-0000-4000-8000-0000000000e9",
          agentId: ADA_ID,
          channelId: ENG_ID,
          threadId: null,
          messageId: "a-secret",
          requestedForUserId: "u-walter",
          name: "PACKAGE_TOKEN",
          purpose: "publish the package",
          target: { kind: "env" },
          machineId: null,
          publicKey: null,
          status: "delivered",
          expiresAt: at(-10),
          deliveredAt: at(13),
          removed: false,
        },
      },
    }),
  ];
  return state;
}
