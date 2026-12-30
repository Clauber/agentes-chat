import { describe, expect, test } from "bun:test";
import type { TFunction } from "i18next";
import type { Agent, Message, TalkAsk } from "../src/api/types";
import { lockedMentions, nobodyAnswers, nobodyWords, silenceOf, talkLinesOf, talkRefusal } from "../src/lib/talk-asks";

const me = "u-ana";
const agents = new Map([
  ["a-atlas", { id: "a-atlas", canTalk: false }],
  ["a-nina", { id: "a-nina", canTalk: true }],
]);
const mine = { id: "m1", author: { type: "person" as const, id: me }, mentionedAgentIds: ["a-atlas", "a-nina"] };

const ask = (over: Partial<TalkAsk>): TalkAsk => ({
  id: "k1",
  agentId: "a-atlas",
  channelId: "c1",
  messageId: "m1",
  requesterUserId: me,
  status: "pending",
  decidedByUserId: null,
  sentTo: ["u-bruno"],
  canDecide: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("talkLinesOf", () => {
  test("my message naming an agent that doesn't answer me: why, and the way to ask", () => {
    expect(talkLinesOf(mine, me, agents, [], null)).toEqual([{ kind: "locked", agentId: "a-atlas" }]);
    const receipts = { seenBy: [], pickedBy: [], handled: [] };
    expect(talkLinesOf({ ...mine, receipts: { ...receipts, blocked: ["a-atlas"] } }, me, agents, [], null)).toEqual([
      { kind: "locked", agentId: "a-atlas" },
    ]);
    // An old message it answered before it stopped answering me: nothing to ask there.
    expect(talkLinesOf({ ...mine, receipts: { ...receipts, blocked: [] } }, me, agents, [], null)).toEqual([]);
  });

  test("asked: sent, then refused; let through: nothing", () => {
    const sent = ask({});
    expect(talkLinesOf(mine, me, agents, [sent], null)).toEqual([{ kind: "sent", agentId: "a-atlas", ask: sent }]);
    const denied = ask({ status: "denied" });
    expect(talkLinesOf(mine, me, agents, [denied], null)).toEqual([
      { kind: "denied", agentId: "a-atlas", ask: denied },
    ]);
    expect(talkLinesOf(mine, me, agents, [ask({ status: "once" })], null)).toEqual([]);
    expect(talkLinesOf(mine, me, agents, [ask({ status: "always" })], null)).toEqual([]);
  });

  test("without talking to agents at all, no ask is offered", () => {
    expect(talkLinesOf(mine, me, agents, [], "audience.no_talk")).toEqual([]);
  });

  test("kept from every agent here: once the receipt says so, why, once for all I named, and to me alone", () => {
    const receipts = { seenBy: [], pickedBy: [], handled: [], blocked: ["a-atlas", "a-nina"] };
    for (const code of ["audience.no_talk", "channel.agents_denied"] as const)
      expect(talkLinesOf({ ...mine, receipts }, me, agents, [], code)).toEqual([
        { kind: "refused", agentId: "a-atlas", code },
      ]);
    expect(talkLinesOf({ ...mine, receipts }, "u-other", agents, [], "audience.no_talk")).toEqual([]);
    // One that answered all the same (mine), or before I was kept out.
    expect(
      talkLinesOf({ ...mine, receipts: { ...receipts, blocked: [] } }, me, agents, [], "audience.no_talk"),
    ).toEqual([]);
    expect([talkRefusal(true, true), talkRefusal(true, false), talkRefusal(false, false)]).toEqual([
      null,
      "channel.agents_denied",
      "audience.no_talk",
    ]);
  });

  test("someone else's message: only who decides sees the waiting ask", () => {
    const theirs = { ...mine, author: { type: "person" as const, id: "u-other" } };
    const waiting = ask({ requesterUserId: "u-other", canDecide: true, sentTo: [] });
    expect(talkLinesOf(theirs, me, agents, [], null)).toEqual([]);
    expect(talkLinesOf(theirs, me, agents, [waiting], null)).toEqual([
      { kind: "decide", agentId: "a-atlas", ask: waiting },
    ]);
    expect(talkLinesOf(theirs, me, agents, [{ ...waiting, status: "once" }], null)).toEqual([]);
  });

  test("its plan answers only its owner: once the receipt says it kept the agent out, the plan's line", () => {
    const plan = { ownerUserId: "u-bruno", canOpen: false };
    const onPlan = new Map<string, Pick<Agent, "id" | "canTalk" | "brain">>([
      ...agents,
      [
        "a-nina",
        { id: "a-nina", canTalk: true, brain: { kind: "claude_code" as const, model: null, planOwnerOnly: plan } },
      ],
    ]);
    const receipts = { seenBy: [], pickedBy: [], handled: [] };
    expect(talkLinesOf({ ...mine, mentionedAgentIds: ["a-nina"] }, me, onPlan, [], null)).toEqual([]);
    const blocked = { ...mine, mentionedAgentIds: ["a-nina"], receipts: { ...receipts, blocked: ["a-nina"] } };
    expect(talkLinesOf(blocked, me, onPlan, [], null)).toEqual([{ kind: "plan", agentId: "a-nina" }]);
  });

  test("a message still sending shows nothing", () => {
    expect(talkLinesOf({ ...mine, local: "pending" }, me, agents, [], null)).toEqual([]);
  });
});

describe("lockedMentions", () => {
  const atlas = { handle: "atlas", canTalk: false };
  const list = [atlas, { handle: "nina", canTalk: true }];
  test("the draft's mentions of agents that don't answer me, ignoring case", () => {
    expect(lockedMentions("@Atlas e @nina, revisam o texto?", list)).toEqual([atlas]);
    expect(lockedMentions("@nina oi", list)).toEqual([]);
    expect(lockedMentions("sem menção", list)).toEqual([]);
  });

  test("and the ones whose plan answers only its owner, said before sending", () => {
    const nina = {
      handle: "nina",
      canTalk: true,
      brain: { kind: "claude_code" as const, model: null, planOwnerOnly: { ownerUserId: "u-bruno", canOpen: false } },
    };
    expect(lockedMentions("@nina oi", [atlas, nina])).toEqual([nina]);
  });
});

describe("where no agent answers me", () => {
  const agent = (id: string, over: Partial<Agent> = {}) =>
    ({
      id,
      name: id,
      canTalk: false,
      audience: { mode: "owner", userIds: [] },
      ownerUserId: "u-joao",
      ...over,
    }) as Agent;
  const ada = agent("Ada");
  const atlas = agent("Atlas");
  const said = { ...mine, id: "m2", body: "anyone?", mentionedAgentIds: [], channelId: "c1" } as unknown as Message;
  const people = new Map([["joao", true]]);

  const seat = (a: Agent, autoReply = true) => ({ id: a.id, autoReply });
  const among = (...list: Agent[]) =>
    nobodyAnswers(
      list,
      list.map((a) => seat(a)),
    );

  test("the right hand counts for neither; one that answers me ends it", () => {
    const lodi = agent("Lodi", { canTalk: true, builtin: "right_hand" });
    expect(among(ada, lodi)).toEqual([ada]);
    expect(among(lodi)).toBeNull();
    expect(among(ada, agent("Nina", { canTalk: true }))).toBeNull();
  });

  test("an agent that waits for a mention here keeps nobody out: it counts for neither", () => {
    const nina = agent("Nina", { canTalk: true });
    expect(nobodyAnswers([ada, atlas], [seat(ada, false), seat(atlas, false)])).toBeNull();
    expect(nobodyAnswers([ada, nina], [seat(ada), seat(nina, false)])).toEqual([ada]);
  });

  test("only my last message that waits for an agent is met with silence", () => {
    const of = (over: Partial<Message>) => silenceOf({ ...said, ...over }, me, [ada], people);
    expect(of({})).toEqual({ messageId: "m2", agents: [ada] });
    expect(of({ local: "pending" })).not.toBeNull();
    expect(of({ local: "failed" })).toBeNull();
    expect(of({ author: { type: "person", id: "u-joao" } })).toBeNull();
    expect(of({ body: "@joao did you see it?" })).toBeNull();
    expect(of({ body: "@everyone the meeting moved to 3pm" })).toBeNull();
    const receipts = { seenBy: [], pickedBy: [], handled: [] };
    expect(of({ receipts: { ...receipts, noAi: true } })).toBeNull();
    expect(of({ receipts: { ...receipts, pickedBy: ["Ada"] } })).toBeNull();
  });

  test("its line asks once: then it is sent, and the next message says that one still waits", () => {
    const silence = { messageId: "m2", agents: [ada, atlas] };
    const line = (asks: TalkAsk[] | undefined, code: ReturnType<typeof talkRefusal> = null) =>
      talkLinesOf(said, me, new Map(), asks, code, silence);
    expect(line([])).toEqual([{ kind: "nobody", agentId: "Ada", agents: [ada, atlas] }]);
    expect(line(undefined)).toEqual([]);
    const here = ask({ agentId: "Ada", messageId: "m2" });
    expect(line([here])).toEqual([{ kind: "sent", agentId: "Ada", ask: here }]);
    const before = ask({ agentId: "Ada", messageId: "m0" });
    expect(line([before])).toEqual([{ kind: "sent", agentId: "Ada", ask: before }]);
    expect(line([{ ...here, status: "once" }])).toEqual([]);
    // This channel's exceptions keep me out: its owner can't change that.
    expect(line([], "channel.agents_denied")).toEqual([
      { kind: "refused", agentId: "Ada", code: "channel.agents_denied" },
    ]);
  });

  test("the words name the one person they answer, else that they answer some", () => {
    const t = ((key: string, o?: object) => (o ? `${key} ${JSON.stringify(o)}` : key)) as unknown as TFunction;
    const words = (agents: Agent[], name: string | undefined = "João Prado") =>
      nobodyWords(
        t,
        agents,
        () => name,
        () => undefined,
      );
    expect(words([ada, atlas])).toMatchObject({ text: expect.stringContaining("nobodyOwner"), ask: "João" });
    expect(words([ada, agent("Bia", { ownerUserId: "u-bia" })])).toEqual({ text: "talkAsk.nobodySome", ask: "João" });
    expect(words([agent("Ada", { ownerUserId: null }), atlas])).toEqual({ text: "talkAsk.nobodySome", ask: null });
  });
});
