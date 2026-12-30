import { expect, test } from "bun:test";
import { type ApiClient, keys } from "@agenteschat/client";
import { ADA_ID, field, on, phone, press, pressable, show, tell, words } from "../render";

const { TextInput } = await import("react-native");
const { ChoicesCard } = await import("../../src/features/blocks/ChoicesCard");

test("answering a choice leaves the conversation's keyboard up, and answers once", async () => {
  const sent: unknown[] = [];
  await show(
    <>
      <ChoicesCard id="card-1" />
      <TextInput accessibilityLabel="Message" autoFocus />
    </>,
    {
      server: (api) => {
        Object.assign(api.artifacts, {
          get: async () => ({
            id: "card-1",
            title: "Release",
            createdBy: { type: "agent", id: ADA_ID },
            content: {
              kind: "choices",
              questions: [{ question: "When?", options: [{ label: "Today" }, { label: "Friday" }] }],
            },
          }),
          answerChoices: async (_org: string, _id: string, picks: number[]) => {
            sent.push(picks);
            return new Promise(() => {});
          },
        } as unknown as ApiClient["artifacts"]);
      },
    },
  );
  await press(/Friday/);
  expect(sent).toEqual([[1]]);
  expect(field("Message")).toBe(document.activeElement as HTMLInputElement);
  expect(pressable(/Today/)).toBeNull();
});

test("a link in an option's line opens it and picks nothing", async () => {
  const sent: unknown[] = [];
  const options = [
    { label: "Light", description: "See [the preview](https://example.com/light) first" },
    { label: "Dark" },
  ];
  await show(<ChoicesCard id="card-2" />, {
    server: (api) => {
      Object.assign(api.artifacts, {
        get: async () => ({
          id: "card-2",
          title: "Cover",
          createdBy: { type: "agent", id: ADA_ID },
          content: { kind: "choices", questions: [{ question: "Which cover?", options }] },
        }),
        answerChoices: async (_org: string, _id: string, picks: number[]) => {
          sent.push(picks);
          return new Promise(() => {});
        },
      } as unknown as ApiClient["artifacts"]);
    },
  });
  await press(on().getByRole("link", { name: "the preview" }));
  expect([phone.links, sent]).toEqual([["https://example.com/light"], []]);
  await press("1. Light. See the preview first");
  expect(sent).toEqual([[0]]);
});

test("answered, the card keeps its options with the pick marked, who picked where its last line was, and its steps", async () => {
  await show(<ChoicesCard id="card-3" />, {
    server: (api) => {
      Object.assign(api.artifacts, {
        get: async () => ({
          id: "card-3",
          title: "Release",
          createdBy: { type: "agent", id: ADA_ID },
          content: {
            kind: "choices",
            questions: [
              { question: "When?", options: [{ label: "Today" }, { label: "Friday" }] },
              { question: "Who reviews?", options: [{ label: "Ana" }, { label: "Rui" }] },
            ],
          },
        }),
        choices: async () => ({
          id: "card-3",
          answer: {
            userId: "u-walter",
            picks: [1, 2],
            others: [null, "Whoever is free"],
            messageId: "m",
            at: "2026-10-14T16:18:00Z",
          },
        }),
      } as unknown as ApiClient["artifacts"]);
    },
  });
  const options = () =>
    [...document.querySelectorAll("[aria-selected]")].map((o) => [
      o.getAttribute("aria-label"),
      o.getAttribute("aria-selected"),
    ]);
  expect(options()).toEqual([
    ["1. Today", "false"],
    ["2. Friday", "true"],
  ]);
  for (const gone of [/Today$/, /Friday$/, "Another answer"]) expect(pressable(gone)).toBeNull();
  expect(words()).toContain("You answered");
  await press("Next");
  expect(options()).toEqual([
    ["1. Ana", "false"],
    ["2. Rui", "false"],
    ["Whoever is free", "true"],
  ]);
});

test("a card put away comes back once someone else answers it, with no × left on it", async () => {
  const { client, org } = await show(<ChoicesCard id="card-4" />, {
    server: (api) => {
      Object.assign(api.artifacts, {
        get: async () => ({
          id: "card-4",
          title: "Release",
          createdBy: { type: "agent", id: ADA_ID },
          content: {
            kind: "choices",
            questions: [{ question: "When?", options: [{ label: "Today" }, { label: "Friday" }] }],
          },
        }),
      } as unknown as ApiClient["artifacts"]);
    },
  });
  await press("Close");
  expect([words().includes("Friday"), pressable("Show again") !== null]).toEqual([false, true]);
  const answer = { userId: "u-joao", picks: [1], messageId: "m", at: "2026-10-14T16:18:00Z" };
  await tell(() => client.setQueryData(keys.choices(org, "card-4"), { id: "card-4", answer }));
  expect([/^Show again$/, /^Close$/].map((name) => pressable(name) === null)).toEqual([true, true]);
  expect(document.querySelector('[aria-selected="true"]')?.getAttribute("aria-label")).toBe("2. Friday");
  expect(words()).toContain("João");
});
