import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  createAgent,
  createJobHandlers,
  createPassToolSource,
  drainOutbox,
  insertMessage,
  listMessages,
  postPersonMessage,
  type RouterStrategy,
  type RoutingInput,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

// PGlite setup on a slow machine.
setDefaultTimeout(30_000);

let f: Fixture;
afterEach(() => f?.close());

const WHY = "Invoices are handled by Ada.";

/**
 * Dev and Ada in #general. The router gives every message to Dev at first, and once agents passed on it to
 * `again.to` with `again.need`. Each turn's answer is the next of `turns` (null: it passes, saying `WHY`; a call: it makes
 * it and thinks again), `meanwhile` while the first one thinks.
 */
async function team(
  turns: (string | null | { name: string; input: Record<string, unknown> })[],
  again: { to: "ada" | null; need: number },
  meanwhile?: () => Promise<unknown>,
) {
  f = await setup({
    toolSources: [createPassToolSource()],
    askAgent: true,
    followUps: true,
    reply: () => {
      // Queued on the database before anything the turn's end writes.
      void meanwhile?.();
      meanwhile = undefined;
      const words = turns.length > 0 ? turns.shift() : "Noted.";
      if (words && typeof words !== "string") return { chunks: [], toolUses: [words] };
      return words ? { chunks: [words] } : { chunks: [], toolUses: [{ name: "pass", input: { reason: WHY } }] };
    },
  });
  // A colleague here: nobody is alone with the agents.
  await addMember(f.db, f.org.id, "member", "Bia");
  const ada = await createAgent(
    f.db,
    f.owner.id,
    f.org.id,
    { name: "Ada", handle: "ada", credentialId: f.credential.id },
    { model: "claude-sonnet-5-5" },
  );
  await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: ada.id });
  const read: RoutingInput[] = [];
  const strategy: RouterStrategy = {
    name: "jev",
    async decide(input) {
      read.push(input);
      const to = input.passed ? (again.to ? ada.id : null) : f.agent.id;
      return { agents: to ? [{ agentId: to, score: 0.9 }] : [], needsAgent: input.passed ? again.need : 0.9 };
    },
  };
  const handlers = createJobHandlers({
    ...f.jobDeps,
    router: { enabled: true, model: "claude-haiku-5-5", strategy },
  });
  const ask = async (body: string) => {
    const m = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body });
    for (let i = 0; i < 4; i++) await drainOutbox(f.db, handlers);
    return m;
  };
  return { ada, read, ask };
}

const receiptsOf = async (id: string) =>
  (await listMessages(f.db, f.owner.id, f.org.id, f.general.id)).find((m) => m.id === id)?.receipts;
const agentWords = async () =>
  (await f.db.select().from(schema.messages)).filter((m) => m.authorType === "agent").map((m) => m.body);

test("a request its agent passed on is read once more without it, with its reason, and the right one answers", async () => {
  const { ada, read, ask } = await team([null, "Sent."], { to: "ada", need: 0.9 });
  const events = f.listen(f.general.id);
  const m = await ask("send the March invoice to the Northwind account");

  expect(read).toHaveLength(2);
  expect(read[1]?.passed).toEqual([{ handle: "dev", reason: WHY }]);
  expect(read[1]?.candidates.map((c) => c.handle)).toEqual(["ada"]);
  expect(await agentWords()).toEqual(["Sent."]);
  const [decision] = await f.db
    .select()
    .from(schema.routingDecisions)
    .where(eq(schema.routingDecisions.messageId, m.id));
  expect(decision).toMatchObject({ selectedAgentIds: [ada.id] });
  expect(decision?.reason).toStartWith("routed again");
  const receipts = await receiptsOf(m.id);
  expect(receipts?.handled.map((h) => [h.agentId, h.passed ?? false]).sort()).toEqual(
    [
      [f.agent.id, true],
      [ada.id, false],
    ].sort(),
  );
  // An agent's reason to pass is for the router alone.
  expect(JSON.stringify([events, receipts])).not.toContain(WHY);
});

test("when the second one passes too there is no third reading, and the receipt says it was a request", async () => {
  const { read, ask } = await team([null, null], { to: "ada", need: 0.9 });
  const m = await ask("send the March invoice to the Northwind account");
  expect(read).toHaveLength(2);
  expect(await agentWords()).toEqual([]);
  expect(await receiptsOf(m.id)).toMatchObject({ request: true });
});

test("nobody fits: the message stays as it was, a request only when the second reading heard one", async () => {
  for (const [need, request] of [
    [0.9, true],
    [0.2, undefined],
  ] as const) {
    const { read, ask } = await team([null], { to: null, need });
    const events = f.listen(f.general.id);
    const m = await ask("the March invoices went out this morning");
    expect(read).toHaveLength(2);
    expect((await f.db.select().from(schema.agentRuns)).length).toBe(1);
    expect((await receiptsOf(m.id))?.request).toBe(request);
    const routed = events.filter((e) => e.type === "message.routed" && e.messageId === m.id);
    expect((routed.at(-1) as { request?: true } | undefined)?.request).toBe(request);
    await f.close();
  }
  f = await setup();
});

test("no second reading once the person called an agent meanwhile: one answer, never two", async () => {
  const { read, ask } = await team([null, "Sent.", "Sent again."], { to: "ada", need: 0.9 }, () =>
    insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "person", userId: f.owner.id },
      body: "@ada can you send it?",
    }),
  );
  await ask("send the March invoice to the Northwind account");
  expect(read).toHaveLength(1);
  expect(await agentWords()).toEqual(["Sent."]);
});

test("no second reading once the agent that passed handed it on or left something under way: done once", async () => {
  const words = "send the March invoice to the Northwind account";
  for (const [call, readings] of [
    [{ name: "tell_agent", input: { agent: "@ada", message: words } }, 1],
    [{ name: "ask_agent", input: { agent: "@ada", question: "Did the March invoice go out to Northwind?" } }, 1],
    [{ name: "follow_up", input: { minutes: 60, note: "Send the March invoice.", about: "March invoice" } }, 1],
    // News only: nobody took the request.
    [{ name: "tell_agent", input: { agent: "@ada", message: "The March invoice is due.", heads_up: true } }, 2],
  ] as const) {
    const { ada, read, ask } = await team([call, null, "Sent."], { to: "ada", need: 0.9 });
    await ask(words);
    const calls = (await f.db.select().from(schema.agentRunSteps)).filter((s) => s.kind === "tool_result");
    expect(calls.find((s) => s.data.name === call.name)?.data).toMatchObject({ isError: false });
    expect([call.name, read.length]).toEqual([call.name, readings]);
    const routed = (await f.db.select().from(schema.agentRuns)).filter(
      (r) => r.agentId === ada.id && r.trigger === "router",
    );
    expect(routed).toHaveLength(readings - 1);
    await f.close();
  }
  f = await setup();
});
