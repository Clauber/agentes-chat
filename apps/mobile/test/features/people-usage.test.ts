import { describe, expect, test } from "bun:test";
import type { PersonUsage } from "@agenteschat/client";
import { waitingCardOf } from "@agenteschat/client/lib/notifications";
import { peopleMonthLine, usageLimitLine } from "@agenteschat/client/lib/person-usage";
import { notificationHref } from "../../src/features/links/logic";
import { hasPeopleUsage, personMonthLine, personUse } from "../../src/features/usage/logic";
import { notification, translator } from "./fixtures";

// The words as keys with their values, so the line's pieces show without the strings loaded.
const t = ((key: string, o?: Record<string, unknown>) => `${key}${o ? JSON.stringify(o) : ""}`) as never;

test("the first request prompt never replaces a person's spend, usage, limit or live work", () => {
  const idle = { runs: 0, monthUsd: 0, limitUsd: null, now: null };
  expect(hasPeopleUsage([])).toBe(false);
  expect(hasPeopleUsage([idle, idle])).toBe(false);
  expect(hasPeopleUsage([idle, { ...idle, runs: 1 }])).toBe(true);
  expect(hasPeopleUsage([{ ...idle, monthUsd: 0.001 }])).toBe(true);
  expect(hasPeopleUsage([{ ...idle, limitUsd: 0 }])).toBe(true);
  expect(
    hasPeopleUsage([
      {
        ...idle,
        now: {
          agentId: "ada",
          place: { kind: "hidden" },
          title: null,
          startedAt: "2026-11-14T23:43:00Z",
        },
      },
    ]),
  ).toBe(true);
});

describe("a person's limit in Atividade (ADR 0141)", () => {
  const request = notification({
    id: "n",
    kind: "usage_limit",
    waiting: true,
    actors: [{ type: "user", id: "u-mateus" }],
    source: { userId: "u-mateus", label: "Vendas" },
    latest: {
      statusTo: "request",
      limitUsd: 30,
      raiseToUsd: 45,
      limitFrom: "role",
      runs: 64,
      title: "Zara",
      share: 80,
    },
  });

  test("a request for more waits as a limit card, answered there, and opens the people's months", () => {
    expect(waitingCardOf(request)).toMatchObject({ kind: "limit", action: "review" });
    expect(notificationHref(request)).toBe("/usage?view=people");
  });

  test("who decides reads the requests, the agent most used and where the limit comes from; the person, nothing more", () => {
    const line = usageLimitLine(t, request);
    expect(line).toContain("notifications.usageLimit.line");
    expect(line).toContain('notifications.usageLimit.fromRole{\\"role\\":\\"Vendas\\"}');
    expect(line).toContain("Zara");
    const mine = notification({
      id: "m",
      kind: "usage_limit",
      source: { userId: "u-mateus" },
      latest: { statusTo: "raised", percent: 40 },
    });
    expect(usageLimitLine(t, mine)).toBe("");
  });
});

describe("Uso por pessoa: an amount only where the API keys charged it", () => {
  const plain = (s: string) => s.replace(/\s/g, " ");
  const person = {
    estimated: true,
    percent: null as number | null,
    costUsd: 25.2,
    monthUsd: 25.2,
    paidUsd: 0,
    limitUsd: null as number | null,
  };
  const month = { plansOnly: false, totalUsd: 40 };

  test("the month says what was charged, and only how many people when plans covered it", async () => {
    const pt = await translator("pt-BR");
    const line = (plans: boolean, paid: { totalPaidUsd?: number }) =>
      plain(
        peopleMonthLine(pt, "pt-BR", {
          month: "2026-11",
          totalUsd: 40,
          people: [{ estimated: plans }, { estimated: false }],
          ...paid,
        }),
      );
    expect(line(true, { totalPaidUsd: 12.51 })).toBe("Novembro · 2 pessoas · US$ 12,51 de IA");
    expect(line(true, { totalPaidUsd: 0 })).toBe("Novembro · 2 pessoas");
    // An older server doesn't say what was charged: all of it when nobody used a plan, else no amount is a sure one.
    expect(line(false, {})).toBe("Novembro · 2 pessoas · US$ 40,00 de IA");
    expect(line(true, {})).toBe("Novembro · 2 pessoas");
  });

  test("a row on a plan is a part of the limit, or of everyone's use, with what was charged beside it", async () => {
    const en = await translator("en");
    expect(personUse(en, "en", person, month)).toBe("63% of the total");
    expect(personUse(en, "en", { ...person, percent: 87, limitUsd: 29, paidUsd: 4 }, month)).toBe(
      "87% of the limit · $4.00 paid",
    );
    expect(personUse(en, "en", { ...person, costUsd: 0.1 }, month)).toBe("<1% of the total");
    // Paid by the API keys alone: its amount, against the limit.
    const paid = { ...person, estimated: false, monthUsd: 3.1 };
    expect(personUse(en, "en", paid, month)).toBe("$3.10 · no limit");
    expect(personUse(en, "en", { ...paid, limitUsd: 20, percent: 15.5 }, month)).toBe("$3.10 of 20");
  });

  test("a person's month is their part of the limit, no share of itself without one, or what it cost", async () => {
    const en = await translator("en");
    const data = {
      since: "2026-11-01T00:00:00.000Z",
      money: true,
      estimated: true,
      paidUsd: 4,
      total: 26,
      limit: { percent: 87, limitUsd: 30 },
    } as PersonUsage;
    const line = (over: Partial<PersonUsage>) => personMonthLine(en, "en", { ...data, ...over });
    expect(line({})).toBe("November · 87% of the limit · $4.00 paid");
    expect(line({ limit: { ...data.limit, percent: null, limitUsd: null }, paidUsd: 0 })).toBe("November");
    expect(line({ estimated: false })).toBe("November · $26.00");
  });
});
