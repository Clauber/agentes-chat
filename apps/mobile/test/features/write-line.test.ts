import { describe, expect, test } from "bun:test";
import type { Actor } from "@agenteschat/client";
import { eventRule } from "@agenteschat/client/lib/calendar-form";
import {
  eventOf,
  NO_PICKS,
  namedBy,
  namesOf,
  type Picked,
  pickOver,
  platesOf,
  readWords,
  routineOf,
  standing,
  taskOf,
  type WriteBase,
  type WriteKind,
  type WritePicks,
} from "../../src/features/new/write";

/** A Wednesday, a quarter to two in the afternoon. */
const NOW = new Date(2026, 9, 14, 13, 44);
const CLOCK = { zone: Intl.DateTimeFormat().resolvedOptions().timeZone, now: NOW };
const FRI = "2026-10-16";
const MON = "2026-10-19";

const agents = [
  { id: "otto", name: "Otto", handle: "otto", canTalk: true, canManageRoutines: true },
  { id: "luma", name: "Luma", handle: "luma", canTalk: true, canManageRoutines: false },
  { id: "gil", name: "Gil", handle: "gil", canTalk: false, canManageRoutines: false },
];
const people = [
  { userId: "duda", name: "Duda Melo", handle: "duda" },
  { userId: "ana", name: "Ana Prado", handle: "ana" },
  { userId: "bia", name: "Bia Lopes", handle: "bia" },
];
const OTTO: Actor = { type: "agent", id: "otto" };
const ANA: Actor = { type: "person", id: "ana" };
const BIA: Actor = { type: "person", id: "bia" };

const reads = (kind: WriteKind, words: string) =>
  readWords(kind, words, "pt-BR", NOW, namesOf(kind, agents, people, "duda"));

/** Words written one after another, with what is picked over each. */
function written(kind: WriteKind, ...steps: [words: string, picks?: WritePicks][]) {
  let picked: Picked = NO_PICKS;
  let words = "";
  for (const [line, picks] of steps) {
    words = line;
    if (picks) picked = pickOver(kind, picked, reads(kind, words), picks);
  }
  const reading = reads(kind, words);
  return { words, reading, picks: standing(kind, picked, reading) };
}

type Steps = [words: string, picks?: WritePicks][];
const task = (steps: Steps, base: WriteBase = {}) => {
  const { words, reading, picks } = written("task", ...steps);
  return taskOf(words, reading, picks, base);
};
const event = (steps: Steps, base: WriteBase = {}) => {
  const { words, reading, picks } = written("event", ...steps);
  const fields = eventOf(words, reading, picks, base, CLOCK);
  const { startDay, startTime, endDay, endTime } = fields;
  return { ...fields, when: `${startDay} ${startTime} ${endDay === startDay ? "" : `${endDay} `}${endTime}` };
};
const USUAL = { agentId: "otto", target: "geral" };
const routine = (steps: Steps, base: WriteBase = {}) => {
  const { words, reading, picks } = written("routine", ...steps);
  const { agentId, target, prompt, rule } = routineOf(words, reading, picks, base, USUAL, CLOCK);
  const days = rule.freq === "weekly" || rule.byWeekday ? rule.byWeekday?.join(" ") : (rule.byMonthDay ?? rule.start);
  return { agentId, target, prompt, rule: `${rule.freq} ${days} ${rule.times.join(" ")}` };
};

describe("the last thing said counts", () => {
  test("a day picked stands over the words, until they say another one", () => {
    expect(task([["Revisar o contrato sexta", { day: MON }]]).due).toBe(MON);
    expect(task([["Revisar o contrato sexta", { day: MON }], ["Revisar o contrato de novo sexta"]]).due).toBe(MON);
    expect(task([["Revisar o contrato sexta", { day: MON }], ["Revisar o contrato"]]).due).toBe(MON);
    expect(task([["Revisar o contrato sexta", { day: MON }], ["Revisar o contrato amanhã"]]).due).toBe("2026-10-15");
  });

  test("a pick the words took the place of doesn't come back with another pick", () => {
    const due = task([["Revisar sexta", { day: MON }], ["Revisar amanhã", { priority: "high" }], ["Revisar"]]).due;
    expect(due).toBeNull();
  });

  test("a pick of just what the words say goes with them", () => {
    expect(task([["Revisar sexta", { day: FRI }], ["Revisar"]]).due).toBeNull();
    expect(event([["Café às 15h", { at: "15:00" }], ["Café às 16h"]]).startTime).toBe("16:00");
  });

  test("what is picked for a task waits for it while the line is something else", () => {
    const words = "Revisar o contrato";
    const picked = pickOver("task", NO_PICKS, reads("task", words), { priority: "high", day: MON });
    const as = (kind: WriteKind) => standing(kind, picked, reads(kind, words));
    expect(as("event")).toEqual({ day: MON });
    expect(as("routine")).toEqual({});
    expect(as("task")).toEqual({ priority: "high", day: MON });
  });

  test("a day taken off was no day: its word stays in the name", () => {
    expect(task([["Arrumar a sexta", { day: null }]])).toMatchObject({ title: "Arrumar a sexta", due: null });
    expect(task([["Otto, revise o contrato", { who: [] }]])).toMatchObject({
      title: "Otto, revise o contrato",
      who: [],
    });
  });

  test("a word is marked while it counts", () => {
    const marked = (kind: WriteKind, ...steps: Steps) => {
      const { words, reading, picks } = written(kind, ...steps);
      return platesOf(kind, reading, picks).map(({ from, to }) => words.slice(from, to));
    };
    expect(marked("event", ["Café com Ana sexta 15h"])).toEqual(["com Ana", "sexta", "15h"]);
    expect(marked("event", ["Café com Ana sexta 15h", { day: MON }])).toEqual(["com Ana", "15h"]);
    expect(marked("event", ["Café com Ana sexta 15h", { who: [ANA, BIA] }])).toEqual(["com Ana", "sexta", "15h"]);
    expect(marked("event", ["Café com Ana sexta 15h", { who: [BIA] }])).toEqual(["sexta", "15h"]);
  });

  test("an event's guests: whom one picks, and whom the words bring or take away since", () => {
    expect(event([["Café com Ana"]]).people).toEqual([ANA]);
    expect(event([["Café com Ana", { who: [ANA, OTTO] }]]).people).toEqual([ANA, OTTO]);
    expect(event([["Café com Ana", { who: [ANA, OTTO] }], ["Café com Bia"]]).people).toEqual([OTTO, BIA]);
    expect(event([["Café com Ana", { who: [] }], ["Café com Ana amanhã"]]).people).toEqual([]);
  });
});

describe("who a line names", () => {
  const says = (kind: WriteKind, name: string, others: { userId: string; name: string; handle: string }[] = []) =>
    namesOf(kind, agents, [...people, ...others], "duda").find((one) => one.says.includes(name))?.actor.id;

  test("by the first name only where nobody else has it", () => {
    expect(says("event", "Ana")).toBe("ana");
    const other = { userId: "ana2", name: "Ána Reis", handle: "anareis" };
    expect(says("event", "Ana", [other])).toBeUndefined();
    expect(says("event", "Ana Prado", [other])).toBe("ana");
    // Who is called just that is meant by it.
    expect(says("event", "Ana", [{ userId: "ana3", name: "Ana", handle: "ana3" }])).toBe("ana3");
  });

  test("whom it may be: any guest but oneself, an agent one talks to, one whose routines one makes", () => {
    const named = (kind: WriteKind) => namesOf(kind, agents, people, "duda").map((one) => one.actor.id);
    expect(named("event")).toEqual(["otto", "luma", "gil", "ana", "bia"]);
    expect(named("task")).toEqual(["otto", "luma", "duda", "ana", "bia"]);
    expect(named("routine")).toEqual(["otto"]);
  });
});

describe("a task", () => {
  test("what the place has in sight, under what is said", () => {
    const base = { who: [OTTO], day: FRI, projectId: "loja" };
    expect(task([["Trocar as fotos"]], base)).toEqual({
      title: "Trocar as fotos",
      description: "",
      who: [OTTO],
      due: FRI,
      priority: "normal",
      projectId: "loja",
    });
    expect(task([["Trocar as fotos segunda @bia", { projectId: null }]], base)).toMatchObject({
      title: "Trocar as fotos",
      who: [BIA],
      due: MON,
      projectId: null,
    });
  });

  test("the lines after the first are its description", () => {
    expect(task([["Trocar as fotos sexta\n\nSó as da vitrine.\nO resto fica."]])).toMatchObject({
      title: "Trocar as fotos",
      description: "Só as da vitrine.\nO resto fica.",
      due: FRI,
    });
  });

  test("a line too long to be a name is cut at a word, and none of it is lost", () => {
    const words = Array.from({ length: 90 }, (_, i) => `coisa${i}`).join(" ");
    const { title, description } = task([[words]]);
    expect(title.length).toBeLessThanOrEqual(300);
    expect(words.startsWith(`${title.slice(0, -1)} `)).toBe(true);
    expect(description).toBe(words);
    expect(namedBy("event", words, reads("event", words), {}).name.length).toBeLessThanOrEqual(200);
  });
});

describe("an event", () => {
  test("on the next half hour, unless a day or an hour is said or in sight", () => {
    expect(event([["Café"]]).when).toBe("2026-10-14 14:00 14:30");
    expect(event([["Café sexta"]]).when).toBe(`${FRI} 09:00 09:30`);
    expect(event([["Café"]], { day: FRI, at: "16:30" }).when).toBe(`${FRI} 16:30 17:00`);
    expect(event([["Café segunda"]], { day: FRI, at: "16:30" }).when).toBe(`${MON} 16:30 17:00`);
  });

  test("an hour that went by today is tomorrow's, unless today was said or picked", () => {
    expect(event([["Café às 10h"]]).when).toBe("2026-10-15 10:00 10:30");
    expect(event([["Café às 15h"]]).when).toBe("2026-10-14 15:00 15:30");
    expect(event([["Café hoje às 10h"]]).when).toBe("2026-10-14 10:00 10:30");
    expect(event([["Café às 10h", { day: "2026-10-14" }]]).when).toBe("2026-10-14 10:00 10:30");
  });

  test("it lasts as long as was said, wherever it is moved", () => {
    expect(event([["Oficina sexta das 14h às 16h"]]).when).toBe(`${FRI} 14:00 16:00`);
    expect(event([["Oficina sexta das 14h às 16h", { at: "10:00", day: MON }]]).when).toBe(`${MON} 10:00 12:00`);
  });

  test("every week, from the first day it falls on", () => {
    const { when, ...fields } = event([["Alinhamento toda segunda e quinta às 10h"]]);
    expect(when).toBe("2026-10-15 10:00 10:30");
    expect(eventRule(fields)).toMatchObject({ freq: "weekly", byWeekday: ["MO", "TH"], start: "2026-10-15" });
    // Today's hour went by: it begins tomorrow.
    expect(event([["Reunião todo dia às 9h"]]).when).toBe("2026-10-15 09:00 09:30");
    expect(event([["Balanço todo dia 5"]]).when).toBe("2026-11-05 09:00 09:30");
  });

  test("how it repeats, picked: the day it falls on stays, and moved, the week follows", () => {
    const once = event([["Alinhamento toda segunda às 10h", { repeats: "once" }]]);
    expect(once.when).toBe(`${MON} 10:00 10:30`);
    expect(eventRule(once).freq).toBe("once");
    const moved = event([["Alinhamento toda segunda às 10h", { day: "2026-10-21" }]]);
    expect(moved.when).toBe("2026-10-21 10:00 10:30");
    expect(eventRule(moved)).toMatchObject({ freq: "weekly", byWeekday: ["WE"] });
  });
});

describe("a routine", () => {
  test("its days and its hour, from what is said", () => {
    const rule = (words: string) => routine([[words]]).rule;
    expect(rule("Toda sexta às 17h, resuma as vendas")).toBe("weekly FR 17:00");
    expect(rule("Resuma as vendas toda sexta")).toBe("weekly FR 09:00");
    expect(rule("Resuma as vendas às 18h")).toBe("daily 2026-10-14 18:00");
    expect(rule("Me lembre do contrato sexta")).toBe(`once ${FRI} 09:00`);
    expect(rule("Me lembre do contrato hoje")).toBe("once 2026-10-14 14:00");
    expect(rule("Resuma as vendas")).toBe("weekly WE 09:00");
  });

  test("an hour picked moves the hour alone, and days picked the days alone", () => {
    expect(routine([["Resuma as vendas toda sexta às 17h", { at: "18:30" }]]).rule).toBe("weekly FR 18:30");
    expect(routine([["Resuma as vendas às 17h", { at: "18:30" }]]).rule).toBe("daily 2026-10-14 18:30");
    const daily = { freq: "daily" as const, interval: 1, times: ["09:00"], timezone: CLOCK.zone, start: "2026-10-14" };
    expect(routine([["Resuma as vendas toda sexta às 17h", { rule: daily }]]).rule).toBe("daily 2026-10-14 17:00");
  });

  test("whose it is and what it has to do", () => {
    expect(routine([["Otto, toda sexta às 17h resuma as vendas"]], { who: [ANA] })).toMatchObject({
      agentId: "otto",
      prompt: "Resuma as vendas",
      target: "geral",
    });
    expect(routine([["Resuma as vendas", { target: "dm" }]], { who: [{ type: "agent", id: "luma" }] })).toMatchObject({
      agentId: "luma",
      target: "dm",
    });
  });
});
