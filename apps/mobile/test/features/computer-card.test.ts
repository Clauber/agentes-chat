import { describe, expect, test } from "bun:test";
import type { AgentWork } from "@agenteschat/client";
import type { EntryState } from "@agenteschat/client/lib/agent-computer";
import type { WorkItem } from "@agenteschat/client/lib/working";
import { computerShown, restWords } from "../../src/features/agents/page/computer-card";
import { jobState } from "../../src/features/agents/page/job";
import type { TeamReads } from "../../src/features/agents/team-list";
import type { AgentShown } from "../../src/features/status/hooks";
import { at, translator } from "./fixtures";

const NOW = new Date(at(0));

const shown = (state: EntryState, over: Partial<Parameters<typeof computerShown>[0]> = {}) =>
  computerShown({ state, shows: true, standby: false, picture: true, work: null, ...over });
const ON = { on: true };
const handoff = {} as Extract<EntryState, { kind: "needsYou" }>["handoff"];

describe("what stands in an agent's computer on its page", () => {
  test("its work while it works, live only where that is on a computer to open", () => {
    expect(shown({ kind: "working" }, { work: ON })).toMatchObject({ frame: "work", live: true, computer: true });
    // The computer is off, or there is none: it works elsewhere, and the card opens the work.
    expect(shown({ kind: "offline" }, { work: ON, shows: false })).toMatchObject({
      frame: "work",
      live: false,
      computer: false,
    });
    // It has just ended: how it went is still its work, no longer live.
    expect(shown({ kind: "available" }, { work: { on: false } })).toMatchObject({ says: "work", live: false });
  });

  test("somebody on it, or asked to be, is said before what the agent is on, and it is awake", () => {
    expect(shown({ kind: "needsYou", handoff }, { work: ON })).toMatchObject({ says: "state", frame: "picture" });
    expect(shown({ kind: "needsYou", handoff }, { picture: false })).toMatchObject({ frame: "night", asleep: false });
    expect(shown({ kind: "held" }, { work: ON })).toMatchObject({ says: "state" });
    // What another person does on it is theirs: never a picture of it.
    expect(shown({ kind: "other", userId: "u2" }, { work: ON })).toMatchObject({ frame: "night", asleep: false });
  });

  test("at rest its last screen, else its night; one in standby sleeps whatever it last showed", () => {
    expect(shown({ kind: "available" })).toMatchObject({ frame: "picture", says: "state" });
    expect(shown({ kind: "available" }, { picture: false })).toMatchObject({ frame: "night", says: "asleep" });
    expect(shown({ kind: "available" }, { standby: true })).toMatchObject({ frame: "night", says: "asleep" });
    expect(shown({ kind: "offline" })).toMatchObject({ frame: "picture", away: true });
    expect(shown({ kind: "preparing", eta: null })).toMatchObject({ frame: "portrait", says: "state" });
  });

  test("at rest it says when it last worked, one that never has says nothing, and one not at rest its state alone", async () => {
    const t = await translator("pt-BR");
    const says = (activeAt: string | null, over: Partial<Parameters<typeof restWords>[2]> = {}) =>
      restWords(t, "pt-BR", {
        shown: { says: "asleep" },
        rests: true,
        line: "Disponível",
        activeAt,
        now: NOW,
        ...over,
      });
    expect(says(at(90))).toEqual({ line: "Dormindo", when: "Última vez hoje 13:30" });
    expect(says(at(0))).toEqual({ line: "Dormindo", when: "Agora há pouco" });
    expect(says(null)).toEqual({ line: "Dormindo", when: null });
    const state = { shown: { says: "state" as const } };
    expect(says(at(90), state)).toEqual({ line: "Disponível", when: "Última vez hoje 13:30" });
    expect(says(at(90), { ...state, rests: false, line: "Desligado" })).toEqual({ line: "Desligado", when: null });
  });
});

test("an agent with a request waiting on me and another job going is at work on its page", () => {
  const work: WorkItem = {
    key: "r:r2",
    agentId: "ana",
    kind: "run",
    what: "Checking the prices",
    channelId: "c1",
    threadId: null,
    where: { kind: "channel", name: "sales" },
    missionId: null,
    plan: null,
    since: at(5),
    waiting: false,
    forAgentId: null,
    messageId: null,
  };
  const asks = { state: "you", since: at(9) } as AgentWork;
  const reads = (items: WorkItem[]): TeamReads => ({
    waiting: [{ agentId: "ana" } as TeamReads["waiting"][number]],
    work: items,
    routines: new Map(),
    presence: { agent: () => ({ presence: "waiting", work: asks }) as AgentShown },
    offline: new Map(),
    cutOff: new Map(),
    noAi: () => false,
  });
  expect(jobState("ana", reads([work]))).toEqual({ kind: "works", work, since: work.since });
  expect(jobState("ana", reads([])).kind).toBe("free");
});
