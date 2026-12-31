import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { channelTopic, HELD_TURN_PROTOCOL } from "@agenteschat/adapters";
import { and, eq, schema } from "@agenteschat/db";
import {
  type BrainEvent,
  type BrainTurn,
  cancelRun,
  createJobHandlers,
  createSetupToolSource,
  decideApproval,
  drainLocalRuns,
  drainOutbox,
  executeToolForRun,
  expireQuestions,
  grantScopes,
  openDm,
  postCardsHeldHere,
  postPersonMessage,
  QUESTION_TTL_MS,
} from "../src";
import { suspendRunForTool } from "../src/run-tools";
import { computerAgent, post, scriptedComputerBrain, statusOf, timeline } from "./engine-brains-fixtures";
import { type Fixture, setup } from "./fixtures";
import { ALL_GITHUB_SCOPES, fakeGithub } from "./tool-fixtures";

/**
 * A computer brain asks mid-turn and goes on writing what its card is about (ADR 0032 §3): the card goes up with
 * those words, in the order they read, and never waits for them for long.
 */

setDefaultTimeout(30_000);

let f: Fixture;
let stopHearing: (() => void) | undefined;
afterEach(() => {
  stopHearing?.();
  stopHearing = undefined;
  return f?.close();
});

const DRAFT =
  "Here is the notice for the whole team:\n\n" +
  "Good morning! Today at 3pm we go over the plan for the fair, in the big room on the second floor.\n\n" +
  "Each area brings the list of what is still missing for the stand, who takes care of each item and by when it is " +
  "ready. Whoever can't come tells me before lunch and I send the summary later. Bring your questions.";

type Ask = "question" | "approval" | "secret";
const CARD: Record<Ask, string> = {
  question: "question.asked",
  approval: "approval.created",
  secret: "secret.requested",
};

const rowsOf = {
  question: () => f.db.select().from(schema.agentQuestions),
  approval: () => f.db.select().from(schema.approvals),
  secret: () => f.db.select().from(schema.secretRequests),
};

/** What the people in the conversation hear, as it happens: the agent's words, its cards and that it waits. */
function listen(channelId: string) {
  const heard: string[] = [];
  stopHearing = f.pubsub.subscribe(channelTopic(channelId), (raw) => {
    const e = raw as { type: string; status?: string; message?: { author: { type: string }; body: string } };
    if (e.type === "message.created" && e.message?.author.type === "agent") heard.push(shown(e.message as never));
    else if ([...Object.values(CARD), "approval.decided"].includes(e.type)) heard.push(e.type);
    else if (e.type === "agent.run" && e.status?.startsWith("waiting_")) heard.push(e.status);
  });
  return heard;
}
const shown = (m: { body: string; meta: Record<string, unknown> }) =>
  m.meta.question || m.meta.approvalId || m.meta.secretRequestId ? "card" : m.body;
const posted = async () => (await timeline(f)).filter((m) => m.author.type === "agent").map(shown);
const runNow = async () => (await f.db.select().from(schema.agentRuns))[0];

/** The agent on its computer, whose turns `script` plays; `ask` makes the call through the bridge. */
async function world(
  script: (turn: BrainTurn, n: number) => AsyncIterable<BrainEvent>,
  options: Pick<NonNullable<Parameters<typeof setup>[0]>, "judge"> = {},
) {
  const github = fakeGithub();
  f = await setup({ askUser: true, toolSources: [github.source, createSetupToolSource({})], ...options });
  await grantScopes(f.db, f.org.id, f.agent.id, ALL_GITHUB_SCOPES);
  const machineId = await computerAgent(f);
  const { brain, seen } = scriptedComputerBrain((n, turn) => script(turn, n));
  const handlers = createJobHandlers({
    ...f.jobDeps,
    brains: { claude_code: () => brain },
    machines: { status: async (id) => statusOf(id) },
  });
  const drain = (now?: Date) => drainOutbox(f.db, handlers, now ? { now } : {});
  const ask = async (turn: BrainTurn, what: Ask, id = `ask-${what}`): Promise<BrainEvent> => {
    const who = { orgId: turn.orgId, agentId: turn.agentId, runId: turn.runId, machineId };
    const why = "The notice goes to the whole team, so a person approves its words first.";
    if (what !== "secret") {
      const call =
        what === "question"
          ? { id, name: "ask_user", input: { why, question: "Can I post this notice?" } }
          : { id, name: "github_merge_pr", input: { why, repo: "acme/app", pr: 42 } };
      return { type: "tool_call", ...call, executed: await executeToolForRun(f.jobDeps, who, call) };
    }
    const run = await runNow();
    if (!run) throw new Error("no run");
    const [request] = await f.db
      .insert(schema.secretRequests)
      .values({
        orgId: run.orgId,
        runId: run.id,
        agentId: run.agentId,
        channelId: run.channelId,
        toolUseId: id,
        requestedForUserId: f.owner.id,
        name: "MAIL_KEY",
        purpose: "Send the notice",
        targetKind: "env",
        publicKey: "pk",
        expiresAt: new Date(Date.now() + 60_000),
      })
      .returning();
    const call = { id, name: "request_secret" };
    const output = await suspendRunForTool(f.jobDeps, run, call, { type: "secret", requestId: request?.id ?? "" });
    return { type: "tool_call", ...call, input: {}, executed: output };
  };
  /** Offers an app to connect: a card nobody waits on (ADR 0349). */
  const offer = async (turn: BrainTurn): Promise<BrainEvent> => {
    const who = { orgId: turn.orgId, agentId: turn.agentId, runId: turn.runId, machineId };
    const call = {
      id: "offer",
      name: "offer_connect_app",
      input: { app: "linear", why: "Its tasks go in the notice." },
    };
    return { type: "tool_call", ...call, executed: await executeToolForRun(f.jobDeps, who, call) };
  };
  return { ask, offer, drain, seen, executed: github.executed };
}
const OFFER = "Connect Linear: Its tasks go in the notice.";

describe.each(["question", "approval", "secret"] as const)("a %s asked mid-turn", (what) => {
  const waiting = what === "approval" ? "waiting_approval" : "waiting_input";

  test("goes up right after the words it is about, and nothing is put above what people already read", async () => {
    let meanwhile: string[] = [];
    const w = await world(async function* (turn) {
      yield await w.ask(turn, what);
      meanwhile = [...heard];
      await Bun.sleep(400);
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    const heard = listen(f.general.id);
    await post(f, "@dev write the notice");
    await w.drain();

    // While it writes, it is at work: no card yet, nor a word that it waits.
    expect(meanwhile).toEqual([]);
    expect(heard).toEqual([DRAFT, "card", CARD[what], waiting]);
    expect(await posted()).toEqual([DRAFT, "card"]);
    expect((await runNow())?.status).toBe(waiting);
    // The net for a turn that never ends finds the card posted and does nothing.
    await w.drain(new Date(Date.now() + 60_000));
    expect(await posted()).toEqual([DRAFT, "card"]);
    expect(heard).toHaveLength(4);
  });

  test("waits only so long for them: the brain still at work, its card goes up, once", async () => {
    let meanwhile: string[] = [];
    const w = await world(async function* (turn) {
      yield await w.ask(turn, what);
      await w.drain(new Date(Date.now() + 60_000));
      meanwhile = [...heard];
      yield { type: "done", text: "" };
    });
    const heard = listen(f.general.id);
    await post(f, "@dev write the notice");
    await w.drain();

    expect(meanwhile).toEqual(["card", CARD[what], waiting]);
    expect(await posted()).toEqual(["card"]);
  });

  test("goes up at once when the server that ran the turn stopped, with the next one that takes the run", async () => {
    const w = await world(async function* (turn) {
      yield await w.ask(turn, what);
      void drainLocalRuns(0, { graceMs: 0 });
      yield { type: "error", code: "turn_left", message: "The turn goes on on the computer.", retryable: true };
    });
    await f.db.update(schema.machines).set({ protocol: HELD_TURN_PROTOCOL, connectedReplica: "web" });
    await post(f, "@dev write the notice");
    await w.drain();

    expect(await posted()).toEqual(["card"]);
    expect((await runNow())?.status).toBe(waiting);
  });

  test("waits in its own row from the moment it is asked, as any version of the server reads it", async () => {
    let row: unknown;
    const w = await world(async function* (turn) {
      yield await w.ask(turn, what);
      [row] = await rowsOf[what]();
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    await post(f, "@dev write the notice");
    await w.drain();

    const open = what === "question" ? "open" : "pending";
    expect(row).toMatchObject({ status: open, messageId: null });
    expect(await rowsOf[what]()).toMatchObject([{ status: open, messageId: expect.any(String) }]);
  });

  test("goes up when the server that holds it stops, and once though its mark is written back", async () => {
    let meanwhile: string[] = [];
    let asked: Awaited<ReturnType<typeof runNow>>;
    const w = await world(async function* (turn) {
      yield await w.ask(turn, what);
      asked = await runNow();
      await postCardsHeldHere();
      meanwhile = await posted();
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    await post(f, "@dev write the notice");
    await w.drain();
    // A version that knows no held cards ends a turn with the pending calls it read before the card went up.
    await f.db.update(schema.agentRuns).set({ transcript: asked?.transcript });
    await w.drain(new Date(Date.now() + 60_000));

    expect(meanwhile).toEqual(["card"]);
    expect(await posted()).toEqual([DRAFT, "card"]);
    expect((await runNow())?.status).toBe(waiting);
  });

  test("goes up when the brain fails after asking", async () => {
    const w = await world(async function* (turn) {
      yield await w.ask(turn, what);
      yield { type: "error", code: "executor_crashed", message: "Claude Code exited", retryable: true };
    });
    await post(f, "@dev write the notice");
    await w.drain();

    expect(await posted()).toEqual(["card"]);
    expect((await runNow())?.status).toBe(waiting);
  });

  test("stands last, under its words and the card it offered before asking", async () => {
    let meanwhile: string[] = [];
    const w = await world(async function* (turn) {
      yield await w.offer(turn);
      yield await w.ask(turn, what);
      meanwhile = [...heard];
      await Bun.sleep(400);
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    const heard = listen(f.general.id);
    await post(f, "@dev write the notice");
    await w.drain();

    expect(meanwhile).toEqual([]);
    expect(heard).toEqual([DRAFT, OFFER, "card", CARD[what], waiting]);
    expect(await posted()).toEqual([DRAFT, OFFER, "card"]);
  });

  test("never goes up for a run stopped before its turn ended", async () => {
    const w = await world(async function* (turn) {
      yield await w.ask(turn, what);
      await cancelRun({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, turn.runId);
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    const heard = listen(f.general.id);
    await post(f, "@dev write the notice");
    await w.drain();
    await w.drain(new Date(Date.now() + 60_000));

    expect(await posted()).not.toContain("card");
    expect(heard).not.toContain(CARD[what]);
    expect((await runNow())?.status).toBe("canceled");
  });
});

describe("a card it offered before asking", () => {
  test("waits for its words when the question couldn't, and goes above it with them", async () => {
    let meanwhile: string[] = [];
    const w = await world(async function* (turn) {
      yield await w.offer(turn);
      yield await w.ask(turn, "question");
      await w.drain(new Date(Date.now() + 40_000));
      meanwhile = await posted();
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    await post(f, "@dev write the notice");
    await w.drain();

    expect(meanwhile).toEqual(["card"]);
    expect(await posted()).toEqual([DRAFT, OFFER, "card"]);
  });

  test("goes above the question when its server stopped, as no words are coming", async () => {
    const w = await world(async function* (turn) {
      yield await w.offer(turn);
      yield await w.ask(turn, "question");
      void drainLocalRuns(0, { graceMs: 0 });
      yield { type: "error", code: "turn_left", message: "The turn goes on on the computer.", retryable: true };
    });
    await f.db.update(schema.machines).set({ protocol: HELD_TURN_PROTOCOL, connectedReplica: "web" });
    await post(f, "@dev write the notice");
    await w.drain();

    expect(await posted()).toEqual([OFFER, "card"]);
  });

  test("still goes up when the approval was taken back before its card did", async () => {
    const w = await world(async function* (turn, n) {
      if (n > 0) return;
      yield await w.offer(turn);
      yield await w.ask(turn, "approval");
      await f.db.update(schema.approvals).set({ status: "canceled" });
      yield { type: "done", text: "" };
    });
    await post(f, "@dev write the notice");
    await w.drain();

    expect(await posted()).toEqual([OFFER]);
  });
});

/** The approval is on the Approvals page from the moment it is asked, so a person can decide it there first. */
describe("an approval decided while its card waits for the turn's words", () => {
  const AFTER = "That is settled, and the list for the stand comes next.";
  const decide = async (decision: "approve" | "refuse") => {
    const [approval] = await f.db.select().from(schema.approvals).where(eq(schema.approvals.status, "pending"));
    const deps = { db: f.db, pubsub: f.pubsub };
    await decideApproval(deps, f.owner.id, f.org.id, approval?.id ?? "", { decision });
  };

  test.each([
    { decision: "approve", merges: 1 },
    { decision: "refuse", merges: 0 },
  ] as const)("$decision: its card goes up decided, under them, and the run goes on once", async (c) => {
    let meanwhile: unknown;
    const w = await world(async function* (turn, n) {
      const text = n > 0 ? AFTER : DRAFT;
      if (n === 0) {
        yield await w.ask(turn, "approval");
        await decide(c.decision);
        // The decision's own job, while the turn that asked is still at work.
        await w.drain();
        meanwhile = { posted: await posted(), turns: w.seen.length, merges: w.executed.length };
      }
      yield { type: "text_delta", text };
      yield { type: "done", text };
    });
    const heard = listen(f.general.id);
    await post(f, "@dev write the notice");
    await w.drain();
    // The looks that decision left for later, and the net for a turn that never ends, find nothing to do.
    await w.drain(new Date(Date.now() + 60_000));

    expect(meanwhile).toEqual({ posted: [], turns: 1, merges: 0 });
    expect(await posted()).toEqual([DRAFT, "card", AFTER]);
    expect(heard.filter((h) => h !== "approval.decided")).toEqual([DRAFT, "card", "waiting_approval", AFTER]);
    // Whoever has the conversation open gets the card with its decision, never as one to decide.
    expect(heard.slice(heard.indexOf("card"))).toContain("approval.decided");
    expect(w.seen).toHaveLength(2);
    expect(w.executed).toHaveLength(c.merges);
    expect((await runNow())?.status).toBe("done");
  });

  test("never goes up, nor does what it approved happen, for a run stopped before its turn ended", async () => {
    const w = await world(async function* (turn) {
      yield await w.ask(turn, "approval");
      await decide("approve");
      await cancelRun({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, turn.runId);
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    await post(f, "@dev write the notice");
    await w.drain();
    await w.drain(new Date(Date.now() + 60_000));

    expect(await posted()).not.toContain("card");
    expect(w.seen).toHaveLength(1);
    expect(w.executed).toEqual([]);
    expect((await runNow())?.status).toBe("canceled");
  });

  test("leaves the run waiting for the other request of its turn", async () => {
    const w = await world(async function* (turn) {
      yield await w.ask(turn, "approval");
      yield await w.ask(turn, "question");
      await decide("approve");
      yield { type: "text_delta", text: DRAFT };
      yield { type: "done", text: DRAFT };
    });
    await post(f, "@dev write the notice");
    await w.drain();
    await w.drain(new Date(Date.now() + 60_000));

    expect(await posted()).toEqual([DRAFT, "card", "card"]);
    expect(w.seen).toHaveLength(1);
    expect(w.executed).toEqual([]);
    expect((await runNow())?.status).toBe("waiting_input");
  });

  test("goes up once, and the run goes on, when the server that ran the turn stopped", async () => {
    const w = await world(async function* (turn, n) {
      if (n > 0) {
        yield { type: "done", text: AFTER };
        return;
      }
      yield await w.ask(turn, "approval");
      await decide("approve");
      void drainLocalRuns(0, { graceMs: 0 });
      yield { type: "error", code: "turn_left", message: "The turn goes on on the computer.", retryable: true };
    });
    await f.db.update(schema.machines).set({ protocol: HELD_TURN_PROTOCOL, connectedReplica: "web" });
    await post(f, "@dev write the notice");
    await w.drain();
    await w.drain(new Date(Date.now() + 60_000));

    expect(await posted()).toEqual(["card", AFTER]);
    expect(w.executed).toHaveLength(1);
    expect((await runNow())?.status).toBe("done");
  });
});

test("two requests of one turn go up together, after its words", async () => {
  const w = await world(async function* (turn) {
    yield await w.ask(turn, "approval");
    yield await w.ask(turn, "question");
    await Bun.sleep(400);
    yield { type: "text_delta", text: DRAFT };
    yield { type: "done", text: DRAFT };
  });
  await post(f, "@dev write the notice");
  await w.drain();

  expect(await posted()).toEqual([DRAFT, "card", "card"]);
  expect((await runNow())?.status).toBe("waiting_input");
});

test("what a person writes before they see the question is no answer to it", async () => {
  const w = await world(async function* (turn, n) {
    if (n > 0) return;
    yield await w.ask(turn, "question");
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, dm.id, { body: "Make it short" });
    await Bun.sleep(400);
    yield { type: "text_delta", text: DRAFT };
    yield { type: "done", text: DRAFT };
  });
  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, dm.id, { body: "Write the notice" });
  await w.drain();

  const [question] = await f.db.select().from(schema.agentQuestions);
  expect(question).toMatchObject({ status: "open", answer: null });
  const [first] = await f.db
    .select({ status: schema.agentRuns.status })
    .from(schema.agentRuns)
    .where(and(eq(schema.agentRuns.orgId, f.org.id), eq(schema.agentRuns.id, question?.runId ?? "")));
  expect(first?.status).toBe("waiting_input");
});

test("a question nobody was shown never runs out of time: its day starts when its card goes up", async () => {
  const nextDay = () => new Date(Date.now() + QUESTION_TTL_MS + 60_000);
  const question = async () => (await f.db.select().from(schema.agentQuestions))[0];
  let unseen: Awaited<ReturnType<typeof question>>;
  const w = await world(async function* (turn, n) {
    if (n > 0) return;
    yield await w.ask(turn, "question");
    await expireQuestions({ db: f.db, pubsub: f.pubsub }, nextDay());
    unseen = await question();
    yield { type: "text_delta", text: DRAFT };
    yield { type: "done", text: DRAFT };
  });
  await post(f, "@dev write the notice");
  await w.drain();

  expect(unseen).toMatchObject({ status: "open", messageId: null });
  expect(await posted()).toEqual([DRAFT, "card"]);
  expect((await question())?.expiresAt.getTime()).toBeLessThan(nextDay().getTime());
  await expireQuestions({ db: f.db, pubsub: f.pubsub }, nextDay());
  expect((await question())?.status).toBe("expired");
});

describe("an answer written before the turn went on to another call", () => {
  const ANSWER =
    "Yes, both are in. The export now keeps the order of the columns as they are on the screen, and the totals row " +
    "comes last instead of first. The second one was a typo in the address of the supplier: it went out with the old " +
    "street until Tuesday, and I fixed it in the three orders still open. Nothing else used that address, I checked.";
  const LEAD = "One thing is left before the fair.";
  const note = (id = "note"): BrainEvent => ({
    type: "tool_call",
    id,
    name: "Bash",
    input: { command: "echo answered >> notes.md" },
    executed: { content: "" },
  });

  test.each(["question", "approval", "secret"] as const)("stays above the %s it asks next", async (what) => {
    const w = await world(async function* (turn) {
      yield { type: "text_delta", text: ANSWER };
      yield note();
      yield await w.ask(turn, what);
      yield { type: "done", text: "" };
    });
    await post(f, "@dev did both fixes go in?");
    await w.drain();

    expect(await posted()).toEqual([ANSWER, "card"]);
  });

  test("opens the words that lead to the question", async () => {
    const w = await world(async function* (turn) {
      yield { type: "text_delta", text: "Let me check." };
      yield note("look");
      yield { type: "text_delta", text: ANSWER };
      yield note();
      yield { type: "text_delta", text: LEAD };
      yield await w.ask(turn, "question");
      yield { type: "done", text: LEAD };
    });
    await post(f, "@dev did both fixes go in?");
    await w.drain();

    expect(await posted()).toEqual([`${ANSWER}\n\n${LEAD}`, "card"]);
  });

  test("is told by its length on the page: a Korean one takes half the letters", async () => {
    const answer =
      "네, 두 가지 모두 반영했어요. 내보내기는 이제 화면에 보이는 열 순서를 그대로 지키고, 합계 줄은 맨 아래에 나와요. " +
      "거래처 주소는 화요일까지 예전 주소로 나갔는데, 아직 열려 있는 주문 세 건은 새 주소로 고쳤어요. " +
      "그 주소를 쓰는 다른 곳은 없는지도 모두 확인했어요. 두 가지 다 오늘 아침부터 적용돼 있고, 더 고칠 것은 없어요.";
    const w = await world(async function* (turn) {
      yield { type: "text_delta", text: answer };
      yield note();
      yield { type: "text_delta", text: LEAD };
      yield await w.ask(turn, "question");
      yield { type: "done", text: LEAD };
    });
    await post(f, "@dev 두 가지 다 반영됐어?");
    await w.drain();

    expect(await posted()).toEqual([`${answer}\n\n${LEAD}`, "card"]);
  });

  test("is said once when the turn writes it again whole", async () => {
    const rewritten = `${ANSWER.replace("Yes, both are in.", "Both are in now.")} The fair is next.`;
    const w = await world(
      async function* (turn) {
        yield { type: "text_delta", text: ANSWER };
        yield note();
        yield { type: "text_delta", text: rewritten };
        yield await w.ask(turn, "question");
        yield { type: "done", text: rewritten };
      },
      { judge: (kind) => (kind === "held_reply" ? "reply" : undefined) },
    );
    await post(f, "@dev did both fixes go in?");
    await w.drain();

    expect(await posted()).toEqual([rewritten, "card"]);
  });

  test("stays above the question of an agent that thinks with a model, too", async () => {
    f = await setup({
      askUser: true,
      toolSources: [fakeGithub().source],
      reply: (req) => {
        if (!JSON.stringify(req.messages).includes("tool_result"))
          return { chunks: [ANSWER], toolUses: [{ name: "github_get_pr", input: { repo: "acme/app", pr: 42 } }] };
        const why = "The stand needs a size before anything is ordered.";
        return { chunks: [LEAD], toolUses: [{ name: "ask_user", input: { why, question: "Which size?" } }] };
      },
    });
    await grantScopes(f.db, f.org.id, f.agent.id, ALL_GITHUB_SCOPES);
    await post(f, "@dev did both fixes go in?");
    await drainOutbox(f.db, f.handlers);

    expect(await posted()).toEqual([`${ANSWER}\n\n${LEAD}`, "card"]);
  });
});
