import { describe, expect, test } from "bun:test";
import { resources } from "@agenteschat/i18n";
import type { AppLocale } from "@agenteschat/i18n/locale";
import type { TFunction } from "i18next";
import { type RecurrenceRule, ruleSentence } from "../../src/features/routines/rule";
import {
  fillSentence,
  type Piece,
  rulePieces,
  sentenceBoxes,
  sentenceText,
  whenPieces,
} from "../../src/features/routines/sentence";
import { translator } from "./fixtures";

/** A routine read as one sentence whose parts one presses: cut for certain in every language, or left whole. */

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const base: RecurrenceRule = { freq: "daily", interval: 1, times: ["09:30"], timezone: zone, start: "2026-10-14" };
const ONE_HOUR: Record<string, RecurrenceRule> = {
  "one day of the week": { ...base, freq: "weekly", byWeekday: ["WE"] },
  "every day": base,
  "working days": { ...base, byWeekday: ["MO", "TU", "WE", "TH", "FR"] },
  "a day of the month": { ...base, freq: "monthly", byMonthDay: [5] },
  once: { ...base, freq: "once" },
};
const languages = Object.keys(resources) as AppLocale[];
const part = (pieces: readonly Piece[], name: Piece["part"]) => pieces.find((p) => p.part === name)?.text;

const sentence = (t: TFunction, when: readonly Piece[]) =>
  fillSentence((gaps) => t("mobile.routines.sentence.posts", gaps), {
    when,
    agent: [{ text: "Nilo", part: "agent" }],
    where: [{ text: "#geral", part: "where" }],
    report: [{ text: "só quando tiver novidade", part: "report" }],
  });

describe("a routine's sentence", () => {
  for (const lng of languages)
    test(`${lng}: its days and its hour are pressed apart, and nothing of it is lost`, async () => {
      const t = await translator(lng);
      for (const [kind, rule] of Object.entries(ONE_HOUR)) {
        const when = rulePieces(t, lng, rule);
        expect(`${kind}: ${sentenceText(when)}`).toBe(`${kind}: ${ruleSentence(t, lng, rule, new Date(), false)}`);
        expect(`${kind}: ${part(when, "time")}`).toMatch(/^.+: .*9[:.]30/);
        // The days alone, with neither the hour nor what joins them.
        expect(`${kind}: ${part(when, "days")}`).toMatch(/^.+: .*[^\s,]$/);
        const parts = sentence(t, when).flatMap((p) => p.part ?? []);
        expect([...parts].sort()).toEqual(["agent", "days", "report", "time", "where"]);
      }
    });

  test("a rule with more than one hour is one part, as it is written", async () => {
    const t = await translator("pt-BR");
    const twice = rulePieces(t, "pt-BR", { ...base, times: ["09:00", "15:00"] });
    expect(twice).toEqual([{ text: sentenceText(twice), part: "when" }]);
    expect(sentenceText(twice)).toContain("15:00");
  });

  test("a time zone that isn't the phone's is said after the hour", async () => {
    const t = await translator("pt-BR");
    const far = rulePieces(t, "pt-BR", { ...base, timezone: zone === "Asia/Tokyo" ? "Europe/Paris" : "Asia/Tokyo" });
    expect(far.at(-2)).toEqual({ text: "09:30", part: "time" });
    expect(far.at(-1)?.text).toMatch(/^ \(.+\)$/);
  });

  test("a when with no hour in it is one part", () => {
    expect(whenPieces("Novo erro no Sentry", "09:00", [", às ", " às "])).toEqual([
      { text: "Novo erro no Sentry", part: "when" },
    ]);
  });

  test("a line never begins with what closes the part before it", async () => {
    for (const lng of languages) {
      const t = await translator(lng);
      for (const box of sentenceBoxes(sentence(t, rulePieces(t, lng, base))))
        expect(box[0]?.text ?? "").not.toMatch(/^[,.:;、，。：)]/);
    }
    const t = await translator("pt-BR");
    const boxes = sentenceBoxes(sentence(t, rulePieces(t, "pt-BR", ONE_HOUR["one day of the week"] ?? base)));
    expect(boxes.map((box) => box.map((piece) => piece.text).join("|"))).toEqual([
      "Toda quarta",
      "às",
      "09:30|,",
      "Nilo",
      "conta",
      "#geral|,",
      "só quando tiver novidade",
    ]);
  });
});
