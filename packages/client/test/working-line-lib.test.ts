import { afterEach, expect, test } from "bun:test";
import i18next from "i18next";
import { resources } from "../../i18n/src/index";
import type { ActiveRun, Message } from "../src/api/types";
import { activitySentence, barEntries, turnAtWork } from "../src/lib/activity";
import { runsOnLine } from "../src/lib/working-line";
import { steerStore } from "../src/realtime/steer";
import { applyChannelEvent, emptyStreams, type LiveRun, reconcileRuns } from "../src/realtime/streams";

/**
 * The working line stands under the newest message: work that began before that message must not read as the answer
 * to it.
 */

afterEach(() => steerStore.reset());

const MIN = 60_000;
const NOW = Date.parse("2026-11-10T12:00:00.000Z");
const said = (id: string, by: string, minutesAgo: number, over: Partial<Message> = {}): Message =>
  ({
    id,
    channelId: "c1",
    author: { type: by === "atlas" ? "agent" : "person", id: by },
    body: "",
    createdAt: new Date(NOW - minutesAgo * MIN).toISOString(),
    ...over,
  }) as Message;
const run = (over: Partial<LiveRun> = {}): LiveRun => ({
  runId: "old",
  agentId: "ada",
  channelId: "c1",
  threadId: null,
  status: "running",
  triggerMessageId: "ask",
  startedAt: NOW - 20 * MIN,
  workingSince: NOW - 20 * MIN,
  ...over,
});
/** Bia asked twenty minutes ago; then these came. */
const line = (later: Message[], { me = "ana", runs = [run()] }: { me?: string; runs?: LiveRun[] } = {}) =>
  runsOnLine(runs, [said("ask", "bia", 21), ...later], me, steerStore.get());
const minutes = (r: LiveRun | undefined) => (NOW - (r?.workingSince ?? 0)) / MIN;
const steered = (messageId: string, runId = "old", agentId = "ada") =>
  steerStore.apply({ type: "agent.run.steered", channelId: "c1", runId, agentId, messageId });
const read = (messageId: string, runId = "old", agentId = "ada") =>
  steerStore.apply({ type: "agent.run.read", channelId: "c1", runId, agentId, messageIds: [messageId] });
const listed = (runId: string, agentId: string, pendingMessageIds: string[]): ActiveRun => ({
  runId,
  agentId,
  channelId: "c1",
  threadId: null,
  status: "running",
  triggerMessageId: "ask",
  pendingMessageIds,
});
const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources });
const sentence = (runs: LiveRun[], lng = "en") =>
  activitySentence(
    i18n.getFixedT(lng),
    barEntries(runs, [], (id) => (id === "ada" ? "Ada" : "Atlas"), String),
  );

test("a message it hasn't taken in: it is on another request, for as long as it has been", () => {
  const [on] = line([said("new", "ana", 1)]);
  expect(on?.behind).toBe("other");
  expect(minutes(on)).toBe(20);
});

test("nothing new from a person since it began: its step, as ever", () => {
  expect(line([])[0]?.behind).toBeUndefined();
  expect(line([said("note", "atlas", 1)])[0]?.behind).toBeUndefined();
  // A line the workspace posts in a person's name.
  expect(line([said("missed", "ana", 1, { meta: { bodyCode: "call_missed" } })])[0]?.behind).toBeUndefined();
  // Work a routine or another agent started after the newest message.
  expect(line([said("new", "ana", 21)])[0]?.behind).toBeUndefined();
});

test("a message handed to it waits for its pause, then its time counts from that message", () => {
  steered("new");
  expect(line([said("new", "ana", 3)])[0]?.behind).toBe("next");
  read("new");
  const [on] = line([said("new", "ana", 3)]);
  expect(on?.behind).toBeUndefined();
  expect(minutes(on)).toBe(3);
});

test("who asked keeps seeing its step while others talk, and after an aside of their own", () => {
  expect(line([said("chat", "caio", 1)], { me: "bia" })[0]?.behind).toBeUndefined();
  expect(line([said("chat", "caio", 1)])[0]?.behind).toBe("other");
  const aside = said("aside", "bia", 1);
  expect(line([aside], { me: "bia" })[0]?.behind).toBeUndefined();
  // The others don't read it as an answer to that aside either.
  expect(line([aside])[0]?.behind).toBeUndefined();
  // Taken for the agent's at first, then released as not meant for them, before a reload and after it.
  steered("aside");
  expect(line([aside], { me: "bia" })[0]?.behind).toBe("next");
  steerStore.reconcile("c1", [listed("old", "ada", ["aside"])]);
  steerStore.apply({
    type: "agent.run.released",
    channelId: "c1",
    runId: "old",
    agentId: "ada",
    messageId: "aside",
  });
  expect(line([aside], { me: "bia" })[0]?.behind).toBeUndefined();
  // Long work whose run this app hasn't heard: its card says who asked.
  const unheard = { ...run({ triggerMessageId: undefined }), askedById: "bia" };
  expect(line([said("chat", "caio", 1)], { me: "bia", runs: [unheard] })[0]?.behind).toBeUndefined();
  expect(line([said("chat", "caio", 1)], { runs: [unheard] })[0]?.behind).toBe("other");
});

test("whose message it took in keeps seeing its step too while others talk", () => {
  steered("new");
  read("new");
  const [on] = line([said("new", "ana", 3), said("chat", "caio", 1)]);
  expect(on?.behind).toBeUndefined();
  expect(minutes(on)).toBe(3);
});

test("an answer to the agent's own question and a message the server doesn't have are no new request", () => {
  expect(line([said("a", "ana", 1, { meta: { answersQuestionId: "q1" } })])[0]?.behind).toBeUndefined();
  expect(line([said("f", "ana", 1, { local: "failed" })])[0]?.behind).toBeUndefined();
  expect(line([said("p", "ana", 1, { local: "pending" })])[0]?.behind).toBeUndefined();
});

test("two turns of one agent: the line speaks for the one the newest message started", () => {
  const fresh = run({ runId: "fresh", triggerMessageId: "new", startedAt: NOW - MIN, workingSince: NOW - MIN });
  const runs = line([said("new", "ana", 1)], { runs: [run(), fresh] });
  expect(turnAtWork(runs, "ada")?.runId).toBe("fresh");
  expect(barEntries(runs, [], String, String)[0]?.behind).toBeUndefined();
  // A row only this app guessed says nothing the server has: the work it does have speaks.
  const guess = line([said("new", "ana", 1)], { runs: [run(), { ...fresh, provisional: true }] });
  expect(turnAtWork(guess, "ada")?.runId).toBe("old");
});

const both = [run(), run({ runId: "hers", agentId: "atlas" })];

test("two agents on my request, both handed what I add: both read it next, then each as they get to it", () => {
  const more = [said("more", "bia", 1)];
  const now = () => line(more, { me: "bia", runs: both });
  steered("more");
  steered("more", "hers", "atlas");
  expect(now().map((r) => r.behind)).toEqual(["next", "next"]);
  expect(sentence(now())).toBe("Ada and Atlas read it at the next pause…");
  expect(sentence(now(), "pt-BR")).toBe("Ada e Atlas leem na próxima pausa…");
  read("more");
  expect(now().map((r) => r.behind)).toEqual([undefined, "next"]);
  read("more", "hers", "atlas");
  expect(now().map((r) => r.behind)).toEqual([undefined, undefined]);
});

test("the same after a reload, from the messages and the runs the server lists", () => {
  const more = said("more", "bia", 1, { meta: { steeredRunIds: ["old", "hers"] } });
  steerStore.seed("c1", [more]);
  steerStore.reconcile("c1", [listed("old", "ada", []), listed("hers", "atlas", ["more"])]);
  expect(line([more], { me: "bia", runs: both }).map((r) => r.behind)).toEqual([undefined, "next"]);
});

test("after a reconnect: a second agent that took my message in meanwhile is at it, not on another request", () => {
  const more = (...steeredRunIds: string[]) => said("more", "ana", 1, { meta: { steeredRunIds } });
  steerStore.seed("c1", [more("old")]);
  steerStore.reconcile("c1", [listed("old", "ada", []), listed("hers", "atlas", [])]);
  expect(line([more("old")], { runs: both }).map((r) => r.behind)).toEqual([undefined, "other"]);
  steerStore.seed("c1", [more("old", "hers")]);
  steerStore.reconcile("c1", [listed("old", "ada", []), listed("hers", "atlas", [])]);
  const now = line([more("old", "hers")], { runs: both });
  expect(now.map((r) => r.behind)).toEqual([undefined, undefined]);
  expect(now.map(minutes)).toEqual([1, 1]);
});

test("one that reads the message next beside one on something else: neither is said of both", () => {
  steered("new");
  const runs = line([said("new", "ana", 1)], { runs: both });
  expect(runs.map((r) => r.behind)).toEqual(["next", "other"]);
  expect(sentence(runs)).toBe("Ada and Atlas are working…");
});

/** Work an agent's message started: a stopped reply gone on with, or a part another agent handed over. */
const reply = said("reply", "atlas", 20.5);
const goesOn = { type: "agent.run", channelId: "c1", threadId: null as never, runId: "on", agentId: "ada" } as const;

test("work an agent's message started is still its asker's, live and after a reload", () => {
  const live = applyChannelEvent(emptyStreams, {
    ...goesOn,
    status: "running",
    triggerMessageId: "reply",
    askedById: "bia",
    startedAt: new Date(NOW - 20 * MIN).toISOString(),
  });
  const reloaded = reconcileRuns(
    emptyStreams,
    "c1",
    [{ ...listed("on", "ada", []), triggerMessageId: "reply", askedById: "bia", workingMs: 20 * MIN }],
    NOW,
  );
  for (const state of [live, reloaded]) {
    const runs = Object.values(state.runs);
    const later = [reply, said("chat", "caio", 1)];
    expect(line(later, { me: "bia", runs })[0]?.behind).toBeUndefined();
    expect(line(later, { runs })[0]?.behind).toBe("other");
    // Their request further back than the messages here.
    expect(runsOnLine(runs, later, "bia", steerStore.get())[0]?.behind).toBeUndefined();
  }
});

test("who asked isn't known here: never on another request, since the reader may be the one who asked elsewhere", () => {
  const carried = [run({ triggerMessageId: "reply" })];
  const later = [reply, said("chat", "caio", 1)];
  expect(line(later, { me: "bia", runs: carried })[0]?.behind).toBeUndefined();
  expect(line([reply, said("aside", "bia", 1)], { me: "bia", runs: carried })[0]?.behind).toBeUndefined();
  // The request is further back than the messages here, and an older server doesn't say whose it is.
  expect(runsOnLine([run()], later, "bia", steerStore.get())[0]?.behind).toBeUndefined();
  // What someone adds to it waits as ever, and says nothing of who asked.
  steered("chat");
  expect(line(later, { me: "bia", runs: carried })[0]?.behind).toBe("next");
  read("chat");
  const after = [...later, said("more", "ana", 0.5)];
  expect(line(after, { me: "bia", runs: carried })[0]?.behind).toBeUndefined();
});

test("an answer it goes on from keeps who asked", () => {
  const working = applyChannelEvent(emptyStreams, { ...goesOn, status: "running", askedById: "bia" });
  const answered = applyChannelEvent(working, {
    type: "message.created",
    channelId: "c1",
    messageId: "part",
    goesOn: true,
    message: said("part", "ada", 1, { author: { type: "agent", id: "ada" }, agentRunId: "on", threadId: null }),
  } as never);
  expect(answered.runs.on?.askedById).toBe("bia");
});
