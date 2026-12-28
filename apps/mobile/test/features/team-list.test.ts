import { describe, expect, test } from "bun:test";
import type { Agent, AgentWork } from "@agenteschat/client";
import type { WorkItem } from "@agenteschat/client/lib/working";
import {
  firstRows,
  keptOrder,
  lastTalks,
  orderOf,
  routinesNow,
  rowOpens,
  type TeamReads,
  type TeamState,
  teamSections,
  teamStates,
} from "../../src/features/agents/team-list";
import { type TeamRowContext, teamRowFacts } from "../../src/features/agents/team-row";
import type { WaitingItem } from "../../src/features/chats/waiting";
import type { AgentShown } from "../../src/features/status/hooks";
import { agent, at, translator } from "./fixtures";

const NOW = Date.parse(at(0));

const work = (agentId: string, minutes: number, over: Partial<WorkItem> = {}): WorkItem => ({
  key: `r:${agentId}`,
  agentId,
  kind: "run",
  what: "Checking the prices",
  channelId: "c1",
  threadId: null,
  where: { kind: "channel", name: "sales" },
  missionId: null,
  plan: null,
  since: at(minutes),
  waiting: false,
  forAgentId: null,
  messageId: null,
  ...over,
});

const job = (state: AgentWork["state"], over: Partial<AgentWork> = {}): AgentWork => ({
  state,
  ask: null,
  since: at(9),
  runId: "r1",
  channelId: "c1",
  channelKind: "channel",
  channelName: "sales",
  threadId: null,
  messageId: null,
  forAgentId: null,
  routine: false,
  count: 1,
  ...over,
});

const waits = (agentId: string, over: Partial<WaitingItem> = {}): WaitingItem => ({
  key: `a:${agentId}`,
  kind: "approval",
  agentId,
  title: "send an email",
  createdAt: at(4),
  expiresAt: null,
  weight: 1,
  href: "/approval/a1",
  channelId: "c1",
  threadId: null,
  missionId: null,
  ...over,
});

/** Agents as their presence says them; one not named here is free. */
const presenceOf = (of: Record<string, Partial<AgentShown>>) => ({
  agent: (id: string): AgentShown => ({
    presence: "online",
    work: null,
    line: null,
    status: undefined,
    noAi: false,
    ...of[id],
  }),
});

const reads = (over: Partial<TeamReads> = {}): TeamReads => ({
  waiting: [],
  work: [],
  routines: new Map(),
  presence: presenceOf({}),
  offline: new Map(),
  cutOff: new Map(),
  noAi: () => false,
  ...over,
});

const team = (...names: string[]): Agent[] => names.map((name) => agent({ id: name.toLowerCase(), name }));
const kindsOf = (states: ReadonlyMap<string, TeamState>) => [...states].map(([id, s]) => [id, s.kind]);

describe("how an agent stands for me", () => {
  test("one state each, what waits on me over everything it does", () => {
    const agents = team("Ana", "Bento", "Caio", "Davi", "Eva", "Fabi", "Gil");
    const states = teamStates(
      agents,
      reads({
        waiting: [waits("ana"), waits("ana", { key: "q:1", kind: "question", title: "Which one?" })],
        work: [work("ana", 3), work("bento", 5), work("caio", 6), work("davi", 7)],
        routines: new Map([["eva", { since: at(12), what: null }]]),
        // Caio's run only waits for his computer.
        offline: new Map([["caio", { name: "MacBook Air" }]]),
        // Davi's waits on somebody else's ok: the list of runs still has it.
        presence: presenceOf({ davi: { work: job("approval") } }),
        cutOff: new Map([["gil", "offline"]]),
        noAi: (id) => id === "fabi" || id === "bento",
      }),
    );
    expect(kindsOf(states)).toEqual([
      ["ana", "asks"],
      ["bento", "works"],
      ["caio", "away"],
      ["davi", "waits"],
      ["eva", "routine"],
      ["fabi", "noAi"],
      ["gil", "away"],
    ]);
    // The first thing it asked, and how many more.
    expect(states.get("ana")).toMatchObject({ wait: "approval", title: "send an email", more: 1 });
    expect(states.get("caio")).toMatchObject({ computer: "MacBook Air" });
    expect(states.get("gil")).toMatchObject({ computer: null, internet: "offline" });
  });

  test("where I don't read, its work for me says it: at work, out on a routine, or waiting on me", () => {
    const states = teamStates(
      team("Ana", "Bento", "Caio", "Davi"),
      reads({
        presence: presenceOf({
          ana: { work: job("working") },
          bento: { work: job("working", { routine: true }) },
          caio: { work: job("you") },
          davi: { work: job("later") },
        }),
      }),
    );
    expect(kindsOf(states)).toEqual([
      ["ana", "works"],
      ["bento", "routine"],
      ["caio", "asks"],
      ["davi", "later"],
    ]);
    expect(states.get("ana")).toEqual({ kind: "works", work: null, since: at(9) });
  });

  test("a mission goes on while one of its runs waits", () => {
    const states = teamStates(
      team("Ana"),
      reads({ work: [work("ana", 30, { kind: "mission" })], presence: presenceOf({ ana: { work: job("answer") } }) }),
    );
    expect(states.get("ana")?.kind).toBe("works");
  });

  test("a routine still in line hasn't left; of several, the longest says since when and the newest what", () => {
    const run = (agentId: string, minutes: number, over: object = {}) => ({
      agentId,
      background: true,
      status: "running" as const,
      startedAt: at(minutes),
      createdAt: at(minutes + 1),
      label: null,
      ...over,
    });
    const out = routinesNow([
      run("ana", 8, { label: "Low stock" }),
      run("ana", 2, { label: "Morning report" }),
      run("bento", 1, { status: "queued", startedAt: null }),
      run("caio", 3, { background: false }),
    ]);
    expect([...out]).toEqual([["ana", { since: at(8), what: "Morning report" }]]);
  });
});

describe("the team's list", () => {
  const agents = [...team("Zoe", "Ana", "Bento", "Caio", "Davi", "Eva"), agent({ id: "lodi", name: "Lodi" })].map(
    (a) => (a.id === "lodi" ? { ...a, builtin: "right_hand" as const } : a),
  );
  const groups = [
    { id: "g1", name: "Sales", agentIds: ["davi", "ana", "caio"] },
    { id: "g2", name: "Empty", agentIds: [] },
  ];
  const waiting = [waits("caio"), waits("bento")];
  const states = teamStates(agents, reads({ waiting, work: [work("eva", 5)] }));
  const dm = (id: string, minutes: number) => ({
    with: { type: "agent" as const, id, name: id, handle: id },
    lastMessage: { id: `m-${id}`, body: "Done.", createdAt: at(minutes), authorType: "agent" as const },
  });
  const base = {
    agents,
    states,
    waiting,
    filter: "all" as const,
    order: "sector" as const,
    groups,
    pinned: ["ana"],
    talked: lastTalks([dm("zoe", 60), dm("eva", 5), dm("lodi", 900)]),
  };
  const idsOf = (sections: ReturnType<typeof teamSections>) =>
    sections.map((s) => [s.group?.name ?? null, s.agents.map((a) => a.id)]);

  test("who waits on me first, then the right hand, the ones in no department, then each department", () => {
    expect(idsOf(teamSections(base))).toEqual([
      // Asked in this order; Caio leaves his department for it, and nobody is there twice.
      [null, ["caio", "bento", "lodi", "eva", "zoe"]],
      // The favorite leads its own department.
      ["Sales", ["ana", "davi"]],
    ]);
  });

  test("by the latest conversation or by name: no departments, favorites on top, the right hand never sorted", () => {
    expect(idsOf(teamSections({ ...base, order: "recent" }))).toEqual([
      [null, ["caio", "bento", "lodi", "ana", "eva", "zoe", "davi"]],
    ]);
    expect(idsOf(teamSections({ ...base, order: "name", pinned: [] }))).toEqual([
      [null, ["caio", "bento", "lodi", "ana", "davi", "eva", "zoe"]],
    ]);
  });

  test("a filter keeps the list's order and drops its headings", () => {
    expect(idsOf(teamSections({ ...base, filter: "working" }))).toEqual([[null, ["eva"]]]);
    // Free: neither at work nor waiting on me.
    expect(idsOf(teamSections({ ...base, filter: "free" }))).toEqual([[null, ["lodi", "zoe", "ana", "davi"]]]);
    expect(teamSections({ ...base, filter: "working", states: new Map() })).toEqual([]);
  });

  test("by department where there are some, unless the person chose another; never by departments there aren't", () => {
    expect([orderOf(null, true), orderOf(null, false)]).toEqual(["sector", "recent"]);
    expect([orderOf("name", true), orderOf("sector", false)]).toEqual(["name", "recent"]);
    // What this phone kept, unless it is no order at all.
    expect([keptOrder("name"), keptOrder("oldest"), keptOrder(null)]).toEqual(["name", null, null]);
  });

  test("a long list opens on its first rows; a closed department shows its name and takes no room", () => {
    const sections = teamSections(base);
    const some = firstRows(sections, 4, () => false);
    expect([idsOf(some.sections), some.whole]).toEqual([[[null, ["caio", "bento", "lodi", "eva"]]], false]);
    const closed = firstRows(sections, 5, (id) => id === "g1");
    expect([closed.sections.length, closed.whole]).toEqual([2, true]);
    expect(firstRows(sections, 7, () => false).whole).toBe(true);
  });
});

describe("what a press on an agent opens", () => {
  const mine = { work: null, dm: "d1", talks: true, connects: false };
  const asks = (item: WaitingItem | null): TeamState => ({
    kind: "asks",
    wait: item?.kind ?? null,
    title: item?.title ?? "",
    more: 0,
    since: null,
    item,
  });

  test("what it asked elsewhere opens there; asked in our own conversation, that conversation", () => {
    expect(rowOpens(asks(waits("ana")), mine)).toEqual({ kind: "at", href: "/approval/a1" });
    expect(rowOpens(asks(waits("ana", { channelId: "d1" })), mine)).toEqual({ kind: "talk" });
    const elsewhere = job("you", { channelId: "c9", threadId: "t1", messageId: "m1" });
    expect(rowOpens(asks(null), { ...mine, work: elsewhere })).toEqual({ kind: "at", href: "/chat/c9?thread=t1&m=m1" });
    // Somewhere I can't read: nowhere to open but our conversation.
    expect(rowOpens(asks(null), { ...mine, work: { ...elsewhere, private: true } })).toEqual({ kind: "talk" });
  });

  test("no AI: who may connect one goes there; else our conversation, or its page where it doesn't talk to me", () => {
    expect(rowOpens({ kind: "noAi" }, { ...mine, connects: true })).toEqual({ kind: "connect" });
    expect(rowOpens({ kind: "noAi" }, mine)).toEqual({ kind: "talk" });
    expect(rowOpens({ kind: "free" }, { ...mine, talks: false })).toEqual({ kind: "page" });
  });
});

describe("what an agent's row says", async () => {
  const t = await translator("en");
  const base: TeamRowContext = {
    t,
    locale: "en",
    now: NOW,
    presence: presenceOf({}),
    agentName: () => undefined,
    channelName: () => undefined,
    inCall: () => null,
    connects: () => false,
    talked: new Map(),
  };
  const ana = agent({ id: "ana", name: "Ana", role: "Marketing" });
  const says = (state: TeamState, over: Partial<TeamRowContext> = {}, who = ana) =>
    teamRowFacts(who, state, { ...base, ...over });

  test("what it asks, whole, with how many more wait", () => {
    const asks: TeamState = {
      kind: "asks",
      wait: "approval",
      title: "send an email",
      more: 2,
      since: at(4),
      item: waits("ana"),
    };
    const { line, face } = says(asks);
    expect(line).toMatchObject({ kind: "wait", text: "send an email · and 2 more waiting for you" });
    expect(face).toBe("idle");
    // A call doesn't hide what it asks; anything else gives way to it.
    const inCall = { inCall: () => "In a call in #eng" };
    expect(says(asks, inCall).line?.kind).toBe("wait");
    expect(says({ kind: "free" }, inCall).line).toEqual({ kind: "call", text: "In a call in #eng" });
  });

  test("at work: its own words, else what it is on, else only how long", () => {
    const works: TeamState = { kind: "works", work: work("ana", 12), since: at(12) };
    const saying = (text: string, by: "self" | "auto") => ({
      presence: presenceOf({ ana: { line: { icon: "book", text }, status: { status: { by } } as never } }),
    });
    expect(says(works, saying("Writing the campaign", "self")).line).toEqual({
      kind: "doing",
      text: "Writing the campaign",
    });
    // The line picked for its run says less than the name of its work, and more than how long.
    expect(says(works, saying("Coding", "auto")).line).toEqual({ kind: "doing", text: "Checking the prices" });
    const unread: TeamState = { kind: "works", work: null, since: at(12) };
    expect(says(unread, saying("Coding", "auto")).line).toEqual({ kind: "doing", text: "Coding" });
    expect(says(works).line).toEqual({ kind: "doing", text: "Checking the prices" });
    expect(says({ kind: "works", work: null, since: at(12) }).line).toMatchObject({ kind: "state", rest: " · 12 min" });
    expect(says(works).face).toBe("run");
    // Out on a routine, its face is at work too, and the routine's name says more than the line picked for its run.
    const out: TeamState = { kind: "routine", since: at(3), what: "Low stock" };
    expect(says(out, saying("Coding", "auto"))).toMatchObject({ face: "run", line: { text: "Low stock" } });
    expect(says(out, saying("Counting boxes", "self")).line).toMatchObject({ text: "Counting boxes" });
    expect(says({ ...out, what: null }).line).toMatchObject({ kind: "state", tone: "on" });
  });

  test("no AI: a way to connect one only for who may", () => {
    expect(says({ kind: "noAi" }, { connects: () => true }).line?.kind).toBe("link");
    expect(says({ kind: "noAi" }).line?.kind).toBe("last");
    expect(says({ kind: "noAi" }).face).toBe("rest");
  });

  test("free: what it does, else its role, else what was last said; the right hand is the right hand", () => {
    const writes = agent({ id: "ana", name: "Ana", role: "Marketing", instructions: "Write the campaigns. Be brief." });
    expect(says({ kind: "free" }, {}, writes).line).toEqual({ kind: "last", lead: "", text: "Write the campaigns" });
    expect(says({ kind: "free" }).line).toEqual({ kind: "last", lead: "", text: "Marketing" });
    const blank = agent({ id: "ana", name: "Ana", role: "" });
    const gif = { talked: new Map([["ana", { body: "", meta: null, mediaKind: "gif" as const }]]) };
    expect(says({ kind: "free" }, gif, blank).line).toMatchObject({ text: "GIF" });
    expect(says({ kind: "free" }, {}, blank).line).toBeNull();
    const lodi = { ...agent({ id: "ana", name: "Lodi" }), builtin: "right_hand" as const };
    expect(says({ kind: "free" }, {}, lodi).line).toMatchObject({ text: "Your right hand" });
  });

  test("read aloud: its presence, its role and the line, each once", () => {
    const busy = { presence: presenceOf({ ana: { presence: "working" } }) };
    expect(says({ kind: "works", work: work("ana", 2), since: at(2) }, busy).said).toBe(
      "Working, Marketing, Checking the prices",
    );
    expect(says({ kind: "free" }).said).toBe("Available, Marketing");
  });
});
