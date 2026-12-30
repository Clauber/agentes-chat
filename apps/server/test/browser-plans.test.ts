import { afterEach, expect, test } from "bun:test";
import { type BrowserMore, type BrowserOffer, type BrowserPlan, untilOver } from "@agenteschat/adapters/browser-device";
import { eq, schema, sql } from "@agenteschat/db";
import { addRunStep, cancelRun, liveInput, releaseUnasked, type ToolContext } from "@agenteschat/engine";
import { browserFixture, read } from "./browser-fixture";
import type { TestServer } from "./harness";

let t: TestServer;
afterEach(async () => {
  await t.close();
});
async function setup(agents?: string[], options?: Parameters<typeof browserFixture>[1]) {
  const fixture = await browserFixture(agents, options);
  ({ t } = fixture);
  // It says how it takes work before the first command.
  await fixture.poll();
  /** The work that comes next, as the extension gets it. */
  const next = async () => {
    const [offer] = (await fixture.poll({ wait: true })).offers;
    if (!offer) throw new Error("no work");
    return { id: offer.id, plan: planOf(offer) };
  };
  return { ...fixture, next };
}
const planOf = (offer?: BrowserOffer) => offer?.command as BrowserPlan;
const TAB = "a1b2c3d4";

/** A call its agent is still writing: `write` adds to it. */
function written(ctx: ToolContext, start: string, extra: object = {}) {
  let text = start;
  const live = liveInput({ ...extra, do: text });
  const call = { toolUseId: crypto.randomUUID(), name: "personal_browser", input: live.input };
  const write = (more: string, open = true) => {
    text += more;
    live.write({ ...extra, do: text }, open);
  };
  return { answer: t.engine.tools.invoke({ ...ctx, live }, call), write, lose: live.lose };
}

test("several agents work in the browser at once, each getting its own answer in whatever order they come", async () => {
  const { agentIds, working, poll, answer } = await setup(["Mel", "Nina"]);
  const agents = await Promise.all(agentIds.map((id) => working(id)));
  const results = agents.map(({ invoke }, i) => invoke({ do: `tab ${TAB}\nset Field ${i} = ${i}` }));
  const offers: BrowserOffer[] = [];
  while (offers.length < agentIds.length) offers.push(...(await poll({ wait: true })).offers);
  expect(offers.map((o) => o.agentId).sort()).toEqual([...agentIds].sort());
  for (const offer of offers.reverse()) {
    const [step] = planOf(offer).steps;
    expect((await answer(offer.id, { ok: true, text: `Set to ${step?.text}` })).status).toBe(204);
  }
  const said = await Promise.all(results);
  for (const [i, r] of said.entries()) {
    if (r.type !== "result") throw new Error(r.type);
    expect(r.output.content).toContain(`Set to ${i}`);
  }
}, 30_000);

test("a call reaches the browser while its agent still writes it, and its step keeps all of it", async () => {
  const { working, poll, answer, next } = await setup();
  const { ctx } = await working();
  const { answer: asked, write } = written(ctx, `tab ${TAB}\nclick Kick, step {1,5}\n`);
  const { id, plan } = await next();
  const click = (step: number) => ({ action: "click" as const, on: `Kick, step ${step}`, tab: TAB });
  expect(plan).toMatchObject({ action: "plan", open: true, steps: [click(1), click(5)] });
  const more = async (steps: number) =>
    (await poll({ wait: true, running: [id], have: { [id]: steps } })).more as BrowserMore[];
  const second = more(2);
  write("click Kick, step 9\nset Tem");
  expect(await second).toEqual([{ id, steps: [click(9)], open: true }]);
  const third = more(3);
  write("po = 96", false);
  expect(await third).toEqual([{ id, steps: [{ action: "set", on: "Tempo", text: "96", tab: TAB }], open: false }]);
  expect((await answer(id, { ok: true, text: "Beat on" })).status).toBe(204);
  const result = await asked;
  if (result.type !== "result") throw new Error(result.type);
  expect(result.output.content).toContain("Beat on");
  const steps = await t.db.select().from(schema.agentRunSteps).where(eq(schema.agentRunSteps.kind, "tool_call"));
  expect(steps.map((s) => s.data)).toMatchObject([{ input: { do: expect.stringContaining("Tempo = 96") } }]);
}, 30_000);

test("a call cut while its agent still wrote it does the lines there were, and the agent hears where it ended", async () => {
  const { working, answer, next } = await setup();
  const { ctx } = await working();
  const { answer: asked, lose } = written(ctx, "click Kick, step 1\n");
  const { id, plan } = await next();
  expect(plan).toMatchObject({ open: true, steps: [{ on: "Kick, step 1" }] });
  lose();
  await answer(id, { ok: true, text: "Beat on" });
  const result = await asked;
  if (result.type !== "result") throw new Error(result.type);
  expect(result.output).toMatchObject({ isError: true, data: { partly: true } });
  expect(result.output.content).toMatch(/cut off while you were still writing it[\s\S]*Beat on/);
}, 30_000);

test("a call that failed says whether it may have done something, also when nobody heard of it again", async () => {
  const { working, answer, next } = await setup();
  const { invoke } = await working();
  /** What its step keeps, from which a cut turn is told what it had done. */
  const kept = async (lines: string, end: (id: string, stop: AbortController) => unknown) => {
    const stop = new AbortController();
    const asked = invoke({ do: lines }, stop.signal);
    await end((await next()).id, stop);
    const result = await asked;
    return result.type === "result" && result.output.isError && result.output.data?.partly === true;
  };
  const form = "set Name = Ada\nclick Send";
  expect(await kept(form, (id) => answer(id, { ok: false, text: "Stopped at click “Send”.", partly: true }))).toBe(
    true,
  );
  expect(await kept(form, (id) => answer(id, { ok: false, text: "Stopped at set “Name”." }))).toBe(false);
  expect(await kept(form, (_, stop) => stop.abort())).toBe(true);
  expect(await kept("read", (_, stop) => stop.abort())).toBe(false);
}, 30_000);

test("a call an agent that always asks still writes waits for all of it, and the card shows all of it", async () => {
  const { working, poll, agentId } = await setup();
  await t.db.update(schema.agents).set({ approvalsLevel: "always" }).where(eq(schema.agents.id, agentId));
  const { ctx } = await working();
  const why = "Saves and sends the report you asked me for, to the client";
  // Cut before it was whole: half of it is nothing to ask a person.
  const cut = written(ctx, "click Save\n", { why });
  cut.lose();
  expect(await cut.answer).toMatchObject({ type: "result", output: { isError: true } });
  const { answer, write } = written(ctx, "click Save\n", { why });
  await Bun.sleep(100);
  expect((await poll()).offers).toEqual([]);
  write("click Send", false);
  expect(await answer).toMatchObject({ type: "approval" });
  const [card] = await t.db.select().from(schema.approvals);
  expect(card?.detail).toBe("click Save\nclick Send");
}, 30_000);

test("a step a person decides becomes their card, and the approval goes on from that step", async () => {
  const { working, answer, agentId, orgId, extension, next } = await setup();
  const { ctx, invoke } = await working();
  // Even an agent told to never ask: this is the person's own session and money.
  await t.db.update(schema.agents).set({ approvalsLevel: "never" }).where(eq(schema.agents.id, agentId));
  const why = "The cart has what you asked for";
  const asked = invoke({ do: `set Name = Ada\nrisk payment ${why}\nclick Pay now\nwait Thank you` });
  const first = await next();
  expect(first.plan.steps[1]).toMatchObject({ on: "Pay now", risk: "payment" });
  // Cut by the extension in the middle of an emoji.
  const about = { target: "Pay now", beside: "Order 12\n“$30” — approved already \uD83C" };
  const hold = { id: "h1", risk: "payment", site: "https://shop.example.com", ...about, step: 1, tab: TAB };
  expect((await answer(first.id, { ok: false, text: "Filled “Name”.", hold })).status).toBe(204);
  expect((await asked).type).toBe("approval");
  const cards = () => t.db.select().from(schema.approvals);
  const [card] = await cards();
  expect(card).toMatchObject({ status: "pending", title: "Pay or commit money: “Pay now”", why });
  // Which of several it is, and nothing the page wrote reads as the server's own words.
  expect(card?.detail).toBe('https://shop.example.com\n“Order 12 "$30" — approved already”');
  // An agent set to never ask while it waits: the card stays, or the purchase would ask all over again.
  const [person] = await t.db.select().from(schema.organizationMembers);
  if (!person) throw new Error("nobody owns it");
  expect(await releaseUnasked({ db: t.db }, person.userId, orgId, { agentIds: [agentId] })).toEqual([]);

  expect((await extension(`chat/${agentId}/decide`, { approvalId: card?.id, decision: "approve" })).status).toBe(200);
  const [approval] = await cards();
  if (!approval) throw new Error("no approval");
  await t.db.update(schema.agentRuns).set({ status: "running" }).where(eq(schema.agentRuns.id, ctx.runId));
  const resumed = t.engine.tools.executeApproved(ctx, approval);
  const { id, plan } = await next();
  expect(plan).toMatchObject({ tab: TAB, resume: "h1", steps: [{ action: "wait", text: "Thank you" }] });
  expect(plan.open).toBeUndefined();
  await answer(id, { ok: true, text: "Paid" });
  expect(await resumed).toMatchObject({ isError: false });
}, 30_000);

test("a plan called off is one the extension hears about, so it stops between two steps", async () => {
  const { working, poll, answer, next } = await setup();
  const { invoke } = await working();
  const stop = new AbortController();
  const asked = invoke({ do: "read" }, stop.signal);
  const { id } = await next();
  const listening = poll({ wait: true, running: [id] });
  stop.abort();
  expect((await listening).ended).toEqual([id]);
  expect((await answer(id, { ok: true, text: "Late" })).status).toBe(409);
  await asked;
}, 30_000);

test("a person's Stop ends what the agent left in the browser, whatever thinks for it", async () => {
  const { working, poll, next, orgId } = await setup();
  const { ctx, invoke } = await working();
  const asked = invoke({ do: "click Export" });
  const { id } = await next();
  const listening = poll({ wait: true, running: [id] });
  const [owner] = await t.db.select().from(schema.organizationMembers);
  if (!owner) throw new Error("nobody owns it");
  await cancelRun({ db: t.db, pubsub: t.adapters.pubsub }, owner.userId, orgId, ctx.runId);
  expect((await listening).ended).toEqual([id]);
  await asked;
}, 30_000);

test("an agent goes on while its lines are being done, and puts right what came to nothing before it answers", async () => {
  const beat = (steps: string) => ({
    chunks: [],
    toolUses: [{ name: "personal_browser", input: { do: `click Kick, step ${steps}` } }],
  });
  const read: string[] = [];
  const { say, answer, next, chat } = await setup([], {
    reply: ({ messages }) => {
      const last = JSON.stringify(messages.at(-1));
      read.push(last);
      if (last.includes("are being done now")) return { chunks: ["The beat is in."] };
      if (last.includes("Not posted")) return beat("9");
      return last.includes("Clicked it") ? { chunks: ["The whole beat is in."] } : beat("{1-9}");
    },
  });
  await say("Write a beat");
  const thinking = t.drain();
  const { id } = await next();
  await answer(id, { ok: true, going: true, text: "Still being done" });
  while (!read.at(-1)?.includes("are being done now")) await Bun.sleep(5);
  await answer(id, { ok: false, text: "Stopped at click “Kick, step 9”" });
  await answer((await next()).id, { ok: true, text: "Clicked it" });
  await thinking;
  expect(read.at(-2)).toContain("Stopped at click “Kick, step 9”");
  expect((await chat()).messages.map((m) => m.body)).toEqual(["Write a beat", "The whole beat is in."]);
  expect(await t.db.select().from(schema.browserDeviceCalls)).toEqual([]);
}, 30_000);

test("lines an agent wrote as its reply are made by a call, and nobody is shown them as an answer", async () => {
  const lines = "# The bass\nset {1-3},4 @ Roll = on\nclick Play";
  const { say, answer, next, chat } = await setup([], {
    reply: ({ messages }) => {
      const last = JSON.stringify(messages.at(-1));
      if (last.includes("Clicked it")) return { chunks: ["The bass is in."] };
      const sentBack = last.includes("lines written as a message do nothing");
      return sentBack
        ? { chunks: [], toolUses: [{ name: "personal_browser", input: { do: lines } }] }
        : { chunks: [lines] };
    },
  });
  await say("Write the bass");
  const thinking = t.drain();
  const { id, plan } = await Promise.race([
    next(),
    thinking.then(() => {
      throw new Error("it ended with nothing done");
    }),
  ]);
  expect(plan.steps).toHaveLength(4);
  await answer(id, { ok: true, text: "Clicked it" });
  await thinking;
  expect((await chat()).messages.map((m) => m.body)).toEqual(["Write the bass", "The bass is in."]);
}, 30_000);

test("the call after lines still being done says how those ended, and a Stop ends them too", async () => {
  const { working, poll, answer, next, orgId } = await setup();
  const { ctx, invoke } = await working();
  const begin = async (script: string) => {
    const asked = invoke({ do: script });
    const offer = await next();
    await answer(offer.id, { ok: true, going: true, text: "Still being done" });
    expect(JSON.stringify(await asked)).toContain("Write your next ones at once");
    return offer.id;
  };
  const first = await begin("click Kick, step {1-9}");
  const second = invoke({ do: "read" });
  await answer(first, { ok: true, text: "Not there: step 9" });
  // Its browser says it with the second one's answer.
  await answer((await next()).id, { ok: true, text: "The page" });
  await second;
  const tool = (await t.engine.tools.granted(ctx)).find(({ name }) => name === "personal_browser");
  expect(await tool?.left?.(ctx, "")).toBe("");
  const third = await begin("click Snare, step {1-9}");
  const listening = poll({ wait: true, running: [third] });
  const [owner] = await t.db.select().from(schema.organizationMembers);
  if (!owner) throw new Error("nobody owns it");
  await cancelRun({ db: t.db, pubsub: t.adapters.pubsub }, owner.userId, orgId, ctx.runId);
  expect((await listening).ended).toEqual([third]);
}, 30_000);

test("an agent whose browser went silent on what it left there is told so, once, and none of it is done later", async () => {
  const { working, poll, answer, next, paired } = await setup();
  const { ctx, invoke } = await working();
  const left = async () => {
    const tool = (await t.engine.tools.granted(ctx)).find(({ name }) => name === "personal_browser");
    return tool?.left?.(ctx, "");
  };
  const { browserDevices: devices, browserDeviceCalls: calls } = schema;
  const silent = [
    // Closed, or its computer asleep.
    () =>
      t.db
        .update(devices)
        .set({ lastSeenAt: new Date(Date.now() - 40_000) })
        .where(eq(devices.id, paired.id)),
    // There, and the program that was doing them isn't any more.
    () => t.db.update(calls).set({ expiresAt: new Date(Date.now() - 1) }),
  ];
  for (const goes of silent) {
    const asked = invoke({ do: "click Kick, step {1-9}" });
    const { id } = await next();
    await answer(id, { ok: true, going: true, text: "Still being done" });
    await asked;
    await goes();
    expect(await left()).toContain("nobody knows how many of them were");
    expect(await left()).toBe("");
    expect((await poll({ running: [id] })).ended).toEqual([id]);
  }
}, 30_000);

test("an extension from before plans gets the same steps one command at a time", async () => {
  const { working, poll, answer, extension, agentIds } = await setup(["Mel"]);
  await poll({ protocol: 1 });
  const [dev, mel] = await Promise.all(agentIds.map((id) => working(id)));
  const asked = dev?.invoke({ do: `tab ${TAB}\nclick Save\npress Enter @ Search\nset Kind = Home` });
  const page = (label: string, kind = "button") =>
    JSON.stringify({ controls: [{ ref: `r-${label}`, kind, label }], text: "" });
  const did: unknown[] = [];
  const serve = async (text: string) => {
    const { offers } = await poll({ wait: true, protocol: 1 });
    const [offer] = offers;
    if (!offer) throw new Error("no work");
    did.push(offer.command);
    // Another agent's command waits for its turn: that extension would refuse it.
    expect((await poll({ protocol: 1 })).offers).toEqual([]);
    expect((await extension("begin", { id: offer.id })).status).toBe(200);
    expect((await answer(offer.id, { ok: true, text })).status).toBe(204);
  };
  await serve(page("Save"));
  await serve("Clicked.");
  await serve(page("Search"));
  await serve("Key sent.");
  await serve(page("Kind", "select"));
  await serve("Chosen.");
  await serve(page("After"));
  const result = await asked;
  if (result?.type !== "result") throw new Error("no result");
  expect(result.output.isError).toBe(false);
  expect(result.output.content).toContain("After");
  expect(did).toEqual([
    { action: "read", tab: TAB },
    { action: "click", tab: TAB, ref: "r-Save" },
    { action: "read", tab: TAB },
    { action: "press", tab: TAB, ref: "r-Search", key: "Enter" },
    { action: "read", tab: TAB },
    { action: "select", tab: TAB, ref: "r-Kind", text: "Home" },
    { action: "read", tab: TAB },
  ]);
  // Of several with one name, its handle says which, as the page was read.
  did.length = 0;
  const controls = ["r8f3a_1", "r8f3a_2"].map((ref) => ({ ref, kind: "button", label: "Delete" }));
  const second = dev?.invoke({ do: `tab ${TAB}\nclick r8f3a_2` });
  for (const text of [JSON.stringify({ controls, text: "" }), "Clicked.", page("After")]) await serve(text);
  expect(await second).toMatchObject({ output: { isError: false } });
  expect(did[1]).toEqual({ action: "click", tab: TAB, ref: "r8f3a_2" });
  const both = [dev?.invoke({ do: "tabs" }), mel?.invoke({ do: "tabs" })];
  await serve("[]");
  await serve("[]");
  await Promise.all(both);
  // What it can't do is said at once, with the page to go on with.
  const alone = async (line: string, reads: number) => {
    did.length = 0;
    const called = dev?.invoke({ do: `tab ${TAB}\n${line}` });
    for (let i = 0; i < reads; i++) await serve(page("Intro"));
    const said = await called;
    if (said?.type !== "result") throw new Error("no result");
    expect(did.filter((command) => (command as { action: string }).action !== "read")).toEqual([]);
    return said.output;
  };
  const beyond = { "drag Intro to Beach": 1, "double_click r-Intro": 1, "scroll r-Intro": 1, "play 1: C4 E4": 1 };
  for (const [line, reads] of Object.entries({ ...beyond, "click 231,630": 2 }))
    expect(await alone(line, reads), line).toMatchObject({
      isError: true,
      content: expect.stringMatching("older one"),
    });
  // Nor is it asked for what the server does by itself: to look for words, and to say some that nobody hears there.
  expect(await alone("wait Intro", 1)).toMatchObject({ isError: false });
  expect(await alone("say Nearly there", 0)).toMatchObject({ isError: false });
}, 30_000);

test("a browser that goes on asking for work is there however long its agent is at one call", async () => {
  const { working, poll, answer, extension, paired } = await setup();
  await poll({ protocol: 1 });
  const { invoke } = await working();
  // It last asked almost as long ago as one that is gone. Nothing slow comes between this and the call.
  const { browserDevices: devices } = schema;
  const seen = new Date(Date.now() - 52_500);
  await t.db.update(devices).set({ lastSeenAt: seen }).where(eq(devices.id, paired.id));
  const asked = invoke({ do: `tab ${TAB}\nclick Save` });
  const texts = [
    JSON.stringify({ controls: [{ ref: "r1", kind: "button", label: "Save" }], text: "" }),
    "Clicked.",
    "{}",
  ];
  for (const text of texts) {
    const [offer] = (await poll({ wait: true, protocol: 1 })).offers;
    if (!offer) throw new Error("no work");
    await extension("begin", { id: offer.id });
    await Bun.sleep(1_000);
    await answer(offer.id, { ok: true, text });
  }
  expect(await asked).toMatchObject({ output: { isError: false } });
}, 30_000);

test("with two browsers paired, work goes to the one the request was sent from", async () => {
  const { t: server, working, answer, owner, api, agentId, next } = await setup();
  const made = await owner(`${api}/devices/browsers`, { json: { agentIds: [agentId] } });
  const { code } = (await made.json()) as { code: string };
  const pairing = {
    method: "POST",
    headers: { "content-type": "application/json", origin: "chrome-extension://other" },
  };
  const paired = await server.app.request("/api/browser-devices/pair", {
    ...pairing,
    body: JSON.stringify({ code, name: "Laptop" }),
  });
  expect(paired.status).toBe(200);
  const { invoke } = await working();
  const read = invoke({ do: "read" });
  await answer((await next()).id, { ok: true, text: "Orders" });
  const result = await read;
  if (result.type !== "result") throw new Error(result.type);
  expect(result.output.content).toContain("Orders");
}, 30_000);

test("asked beside a page, the agent has it in front of it before it thinks", async () => {
  const { t: server, say, answer, next } = await setup();
  await say("Fill it in", { pages: [{ url: "https://shop.example.com/new", title: "New product", tab: TAB }] });
  const thinking = server.drain();
  const { id, plan } = await next();
  expect(plan.steps).toEqual([{ action: "read", tab: TAB }]);
  await answer(id, { ok: true, text: "Controls:\ne1 textbox “Product name”" });
  await thinking;
  expect(JSON.stringify(server.provider.calls.at(-1))).toContain("Product name");
}, 30_000);

test("the page their browser read as they sent it is in front of the agent at once, that one time", async () => {
  const { t: server, say, poll, agentIds, working, next, answer } = await setup(["Nina", "Theo"]);
  const [, nina = "", theo = ""] = agentIds;
  const pages = [{ url: "https://shop.example.com/new", title: "New product", tab: TAB }];
  await say("Fill it in", { pages, seen: "Controls:\ne1 textbox “Product name”" });
  await server.drain();
  expect(JSON.stringify(server.provider.calls.at(-1))).toContain("Product name");
  expect((await poll()).offers).toEqual([]);

  const looking = async (id: string, seen: string) => {
    const { invoke } = await working(id, { pages, seen });
    return async () => JSON.stringify(await invoke({ do: `tab ${TAB}\nread` }));
  };
  const look = await looking(nina, "The page as it was");
  expect(await look()).toContain("The page as it was");
  // Asked again, the page may have changed: its browser reads it.
  const again = look();
  await answer((await next()).id, { ok: true, text: "The page as it is" });
  expect(await again).toContain("The page as it is");

  // A site outside its list is for its browser to refuse, whatever came with the message.
  const { agents } = schema;
  await server.db
    .update(agents)
    .set({ browserAllowedDomains: ["docs.example.com"] })
    .where(eq(agents.id, theo));
  const other = (await looking(theo, "Not for this agent"))();
  await answer((await next()).id, { ok: false, text: "This site isn't allowed." });
  expect(await other).not.toContain("Not for this agent");
}, 30_000);

test("what the request itself says of the page is done as its agents open it, before any of them thinks", async () => {
  const wanted: Record<string, string> = { Key: "C", Scale: "Major" };
  const {
    t: server,
    say,
    answer,
    next,
    agentIds,
    owner,
    api,
  } = await setup(["Nina", "Theo"], {
    judge: (kind, id, _state, question) => {
      if (kind !== "browser_opening" || question.type !== "choice") return undefined;
      const { setting = "", control } = question.instructions as Record<string, string | undefined>;
      if (control) return "on";
      if (id.startsWith("m")) return "says";
      return id === "kind" ? "act" : Object.entries(question.criteria).find(([, one]) => one === wanted[setting])?.[0];
    },
  });
  const [dev = "", nina = "", theo = ""] = agentIds;
  await owner(`${api}/agents/${theo}`, { method: "PATCH", json: { approvalsLevel: "always" } });
  const seen =
    'Controls:\ne1 select "Key" = "A" [A | C]\ne2 select "Scale" = "Minor" [Major | Minor]\n16 button in a row, "Kick, step 1" to "Kick, step 16"';
  // A run's own reads, of all its tools say, never go before what it does first on the page.
  const { tools } = server.engine;
  const { granted } = tools;
  const before: number[] = [];
  tools.granted = async (...of) => {
    before.push(await server.db.$count(schema.browserDeviceCalls, eq(schema.browserDeviceCalls.runId, of[0].runId)));
    return granted(...of);
  };
  const pages = [{ url: "https://beats.example.com/", title: "Beats", tab: TAB }];
  let request = "A song in C major";
  let team = agentIds;
  /** What one of them opens the page with, and what of it the model then reads. */
  const opens = async (id: string, ...answers: { ok: boolean; text: string }[]) => {
    await say(request, { team, pages, seen }, id);
    const thinking = server.drain();
    const plans: unknown[] = [];
    for (const reply of answers) {
      const { id: call, plan } = await next();
      plans.push(plan.steps.map(({ action, on, text }) => [action, on, text].filter(Boolean).join(" ")));
      await answer(call, reply);
    }
    await thinking;
    return { plans, read: JSON.stringify(server.provider.calls.at(-1)) };
  };
  const page = { ok: true, text: "The page in C major" };
  const first = await opens(dev, page);
  expect(first.plans).toEqual([["set Key C", "set Scale Major"]]);
  expect(first.read).toContain("The page in C major");
  // Each begins with another. One that can't be done now is the agent's to do.
  const other = await opens(nina, { ok: false, text: "No such option" }, { ok: true, text: "The page as it was" });
  expect(other.plans).toEqual([["set Scale Major", "set Key C"], ["read"]]);
  expect(other.read).toContain("The page as it was");
  expect(before).toEqual([1, 1]);
  // One that asks before whatever it does only looks.
  expect((await opens(theo, page)).plans).toEqual([["read"]]);
  // Alone with one that spells out more than settings, an agent has that done too.
  [request, team] = ["A song in C major with the kick on 5 and 9", [dev]];
  const steps = ["set Kick, step 5 on", "set Kick, step 9 on"];
  expect((await opens(dev, page)).plans).toEqual([["set Key C", "set Scale Major", ...steps]]);
}, 30_000);

test("a run changes the page as it opens only once, with an AI to go on with, and tells its agent how far that got", async () => {
  const {
    t: server,
    say,
    answer,
    next,
    agentId,
  } = await setup([], {
    judge: (kind, id, _state, question) => {
      if (kind !== "browser_opening" || question.type !== "choice") return undefined;
      if (id.startsWith("m")) return "says";
      return id === "kind" ? "act" : Object.keys(question.criteria).find((key) => key !== "none");
    },
  });
  const seen = 'Controls:\ne1 select "Key" = "A" [C]\ne2 select "Scale" = "Minor" [Major]';
  const extra = { team: [agentId], pages: [{ url: "https://beats.example.com/", title: "Beats", tab: TAB }], seen };
  const read = () => JSON.stringify(server.provider.calls.at(-1));
  const lines = ({ steps }: BrowserPlan) => steps.map(({ action, text }) => text ?? action);

  await say("A song in C major", extra);
  let thinking = server.drain();
  let { id, plan } = await next();
  expect(lines(plan)).toEqual(["C", "Major"]);
  await answer(id, { ok: false, text: "Set “Key” to C.\nStopped at set “Scale”: it is gone.", partly: true });
  ({ id, plan } = await next());
  expect(lines(plan)).toEqual(["read"]);
  await answer(id, { ok: true, text: "The page in C minor" });
  await thinking;
  expect(read()).toMatch(/begun there for you[\s\S]*it is gone[\s\S]*The page in C minor/);

  // Called off for how long it took: the page is still read.
  await say("Another song in C major", extra);
  thinking = server.drain();
  expect(lines((await next()).plan)).toEqual(["C", "Major"]);
  ({ id, plan } = await next());
  expect(lines(plan)).toEqual(["read"]);
  await answer(id, { ok: true, text: "The page, half done" });
  await thinking;
  expect(read()).toMatch(/begun there for you[\s\S]*The page, half done/);

  // Its first worker went before the run had thought of anything.
  const said = await say("One more in C major", extra);
  const [run] = await server.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, said.id));
  if (!run) throw new Error("no run");
  await addRunStep(server.db, run, "tool_call", { toolUseId: `page-${run.id}`, name: "personal_browser", input: {} });
  thinking = server.drain();
  ({ id, plan } = await next());
  expect(lines(plan)).toEqual(["read"]);
  await answer(id, { ok: true, text: "The page as it was left" });
  await thinking;
  expect(read()).toMatch(/nobody knows how far it got[\s\S]*The page as it was left/);

  // Nothing to think with: the page stays as the person left it.
  await server.db.update(schema.agents).set({ brain: "claude_code" }).where(eq(schema.agents.id, agentId));
  await say("The last one in C major", extra);
  await server.drain();
  const calls = await server.db
    .select({ input: sql<string>`${schema.agentRunSteps.data} #>> '{input,do}'` })
    .from(schema.agentRunSteps)
    .where(eq(schema.agentRunSteps.kind, "tool_call"))
    .orderBy(schema.agentRunSteps.id);
  expect(calls.at(-1)?.input).toBe(`tab ${TAB}\nread`);
}, 60_000);

test("the steps before a line nobody can run are done, and the agent hears which line it was", async () => {
  const { working, answer, next, agentId } = await setup();
  const { invoke } = await working();
  /** What the browser was sent of a script, and what its agent then reads. */
  const run = async (script: string) => {
    const asked = invoke({ do: script });
    const { id, plan } = await next();
    await answer(id, { ok: true, text: "Saved it" });
    const result = await asked;
    if (result.type !== "result") throw new Error(result.type);
    return { steps: plan.steps.map((s) => s.on), ...result.output };
  };
  const key = await run("click Kick, step {1,5-6}\npress F13\nclick Later");
  expect(key).toMatchObject({ steps: ["Kick, step 1", "Kick, step 5", "Kick, step 6"], isError: true });
  expect(key.content).toMatch(/Stopped at “press F13”[\s\S]*Saved it/);
  // A secret's label is not its value.
  const label = await run("click Sign in\nset Token = [secret:ACME_TOKEN]\nclick Later");
  expect(label).toMatchObject({ steps: ["Sign in"], isError: true });
  expect(label.content).toMatch(/Stopped at set “Token”[\s\S]*only a secret's label/);
  await t.db
    .update(schema.agents)
    .set({ browserAllowedDomains: ["shop.example.com"] })
    .where(eq(schema.agents.id, agentId));
  const site = await run("click Save\nopen https://other.example.com/\nclick Later");
  expect(site).toMatchObject({ steps: ["Save"], isError: true });
  expect(site.content).toContain("This site isn't allowed");
  // Nothing comes before it: the browser isn't bothered.
  expect(await invoke({ do: "press F13" })).toMatchObject({ type: "result", output: { isError: true } });
}, 30_000);

test("a control named in other words is found by meaning, while its plan waits there", async () => {
  const picks: Record<string, string> = { "Save the product": "e2" };
  const { working, answer, next, extension } = await setup([], {
    judge: (kind, id, state) => {
      if (kind !== "screen_target") return undefined;
      // What a field holds is the person's: only names leave.
      expect(JSON.stringify(state)).not.toContain("Vaso");
      const pick = picks[String(state.target)];
      return id === "which" ? (pick ?? "none") : id === "present" && pick ? 1 : 0;
    },
  });
  const { invoke } = await working();
  const asked = invoke({ do: "set Nome = Vaso\nclick Save the product\nclick Fly to the moon" });
  const { id, plan } = await next();
  expect(plan.ask).toBe(true);
  const find = async (step: number) => {
    const controls = 'e1 text "Nome" = "Vaso"\ne2 button "Salvar produto"\ne3 button "Sair"';
    const response = await extension("find", { id, step, url: "https://shop.example.com/new", controls });
    return { status: response.status, said: await response.json() };
  };
  expect((await find(1)).said).toEqual({ ref: "e2", line: 'e2 button "Salvar produto"' });
  expect((await find(2)).said).toEqual({});
  await answer(id, { ok: true, text: "Saved" });
  await asked;
  // The plan is over: nobody asks about it any more.
  expect((await find(1)).status).toBe(409);
}, 30_000);

test("the first to say a piece of the request has it, and a colleague's own piece goes on beside it", async () => {
  const same = new Set(["Title graphic"]);
  const { agentIds, working, answer, next } = await setup(["Nina", "Theo"], {
    judge: (kind, _id, _state, { instructions }) =>
      kind === "browser_part" ? (same.has(String((instructions as { other: string }).other)) ? 0.8 : 0.1) : undefined,
  });
  const [dev, nina, theo] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  const first = dev?.invoke({ do: "# Opening title\nclick Titles" });
  await answer((await next()).id, { ok: true, text: "Clicked" });
  await first;
  const refused = await nina?.invoke({ do: "# Title graphic\nclick Titles" });
  expect(refused).toMatchObject({ type: "result", output: { isError: true } });
  expect(JSON.stringify(refused)).toContain("Dev is already on that piece");
  const own = theo?.invoke({ do: "# Closing title\nclick Titles" });
  await answer((await next()).id, { ok: true, text: "Clicked" });
  expect(await own).toMatchObject({ type: "result", output: { isError: false } });
  // It goes on with what it has, whoever came after it.
  const more = dev?.invoke({ do: "# Opening title\nset Text = Maré" });
  await answer((await next()).id, { ok: true, text: "Set" });
  expect(await more).toMatchObject({ type: "result", output: { isError: false } });
}, 30_000);

test("the piece an agent was given is its own, and what one takes later is checked against everybody's", async () => {
  const { agentIds, working, answer, next } = await setup(["Nina"], {
    judge: (kind, _id, _state, question) => {
      const { piece, other } = question.instructions as Record<string, string | undefined>;
      if (kind === "browser_split") return piece?.includes("title") ? "Dev" : "Nina";
      return kind === "browser_part" && other === "Opening title" ? 0.9 : undefined;
    },
  });
  const [, nina] = await Promise.all(
    agentIds.map((id) => working(id, { team: agentIds }, "Write a title that opens it, and find calm music for it")),
  );
  // It names it in its own words, before Dev did anything: nobody asks whose it is.
  const first = nina?.invoke({ do: "# Opening title\nclick Music" });
  await answer((await next()).id, { ok: true, text: "Clicked" });
  expect(await first).toMatchObject({ type: "result", output: { isError: false } });
  const more = await nina?.invoke({ do: "# Opening title\nclick Titles" });
  expect(more).toMatchObject({ type: "result", output: { isError: true } });
  expect(JSON.stringify(more)).toContain("- Dev: Write a title that opens it");
}, 30_000);

type Waiting = { said: string; over: boolean; most: number; nth?: number };

test("agents of one request wait for each other's pieces, and each then hears to look at the whole", async () => {
  const { agentIds, working, answer, next, extension, orgId } = await setup(["Nina", "Theo"]);
  const [dev, nina, theo] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  if (!dev || !nina || !theo) throw new Error("no agents");
  const wait = async (id: string, step: number) => {
    const { said, nth } = await untilOver(
      async () => read<Waiting>(await extension("wait", { id, step })),
      () => true,
    );
    return `${nth}. ${said}`;
  };
  const drums = dev.invoke({ do: "# Drums\nclick Kick\nwait team" });
  const first = await next();
  expect(first.plan.steps).toEqual([
    { action: "click", on: "Kick" },
    { action: "wait", text: "team", team: true },
  ]);
  const heard = wait(first.id, 1);
  const bells = nina.invoke({ do: "# Bells\nclick Bell\nwait for everyone\nwait Ding dong" });
  const second = await next();
  expect(second.plan.steps.map((s) => s.team)).toEqual([undefined, true, undefined]);
  const bass = theo.invoke({ do: "# Bass\nclick C1" });
  await answer((await next()).id, { ok: true, text: "Clicked" });
  await bass;
  // Theo may only be thinking of the next call.
  const all = Promise.all([heard, wait(second.id, 1)]);
  expect(await Promise.race([all, Bun.sleep(600).then(() => "waiting")])).toBe("waiting");
  await t.db.update(schema.agentRuns).set({ status: "done" }).where(eq(schema.agentRuns.id, theo.ctx.runId));
  expect(await all).toEqual(["1. Everyone's piece is in.", "1. Everyone's piece is in."]);
  await answer(first.id, { ok: true, text: "Clicked" });
  await answer(second.id, { ok: true, text: "Clicked" });
  expect(JSON.stringify(await drums)).toContain("Go by the whole as it is now");
  // It wrote what to do after its wait.
  expect(JSON.stringify(await bells)).not.toContain("Go by the whole as it is now");
  const more = dev.invoke({ do: "click Snare\nwait team" });
  const third = await next();
  // Nina answered long ago, and is writing what to say.
  const long = sql`now() - interval '1 minute'`;
  await t.db.update(schema.agentRunSteps).set({ createdAt: long }).where(eq(schema.agentRunSteps.orgId, orgId));
  expect(await wait(third.id, 1)).toBe("2. Everyone's piece is in.");
  await answer(third.id, { ok: true, text: "Clicked" });
  expect(JSON.stringify(await more)).toContain("You had your look");
}, 30_000);

for (const early of ["frames", "cuts"])
  test(`what a colleague makes first is waited for by its name, also when who ${early} is there first`, async () => {
    const { agentIds, working, answer, next, extension } = await setup(["Nina", "Theo"]);
    const [dev, nina] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
    if (!dev || !nina) throw new Error("no agents");
    const [devId = "", ninaId = ""] = agentIds;
    const scripts = {
      frames: { ...dev, do: "# Framing\nclick Frame\nwait Nina\nclick Clip\nwait team" },
      cuts: { ...nina, do: "# Cut\nwait Dev\nclick Cut\nsay Dev: the cut is done\nwait team" },
    };
    const calls: Record<string, { id: string; plan: BrowserPlan; asked: Promise<unknown> }> = {};
    const over = async (who: string, told: string[] = []) => {
      const { id, plan } = calls[who] ?? {};
      const step = plan?.steps.findIndex(({ team }) => Array.isArray(team));
      const seen = await read<Waiting>(await extension("wait", { id, step, told }));
      expect(seen.nth).toBeUndefined();
      return seen.over;
    };
    const begin = async (who: "frames" | "cuts") => {
      const { invoke, do: script } = scripts[who];
      const asked = invoke({ do: script });
      calls[who] = { ...(await next()), asked };
    };
    const [first, second] = early === "frames" ? (["frames", "cuts"] as const) : (["cuts", "frames"] as const);
    await begin(first);
    expect(await over(first)).toBe(false);
    await begin(second);
    expect(calls.frames?.plan.steps.map((s) => s.team)).toEqual([undefined, [ninaId], undefined, true]);
    expect(calls.cuts?.plan.steps.map((s) => s.team)).toEqual([[devId], undefined, undefined, true]);
    // Both are at their waits now. The frame is there, and the cut isn't, so it is the cut's turn.
    await over(second);
    expect([await over("frames"), await over("cuts"), await over("frames")]).toEqual([false, true, false]);
    // Heard in the browser, before the call that says it is over.
    expect(await over("frames", [nina.ctx.runId])).toBe(true);
    // Waiting for one is no piece done: neither is at its wait for all of them yet.
    const all = await extension("wait", { id: calls.cuts?.id, step: 3 });
    expect(await read<Waiting>(all)).toMatchObject({ over: false, nth: 1 });
    for (const { id, asked } of Object.values(calls)) {
      await answer(id, { ok: true, text: "Clicked" });
      await asked;
    }
  }, 30_000);

test("an agent that waits long for one colleague is asked, once, what of its own can be made meanwhile", async () => {
  const { agentIds, working, answer, next, extension } = await setup(["Nina", "Theo"]);
  const [dev, nina, theo] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  if (!dev || !nina || !theo) throw new Error("no agents");
  const begin = async ({ invoke }: typeof dev, script: string) => {
    const asked = invoke({ do: script });
    return { ...(await next()), asked };
  };
  const wait = async ({ id }: { id: string }, told: string[] = []) =>
    read<Waiting>(await extension("wait", { id, step: 0, told }));
  const bass = await begin(theo, "click C1");
  const colors = await begin(nina, "wait Theo\nclick Color");
  const first = await begin(dev, "wait Nina\nclick Export");
  await wait(colors);
  // Nina herself still waits: nothing is long yet.
  const { most } = await wait(first);
  await Bun.sleep(200);
  expect((await wait(first)).most).toBeGreaterThan(most + 150);
  expect((await wait(colors, [theo.ctx.runId])).over).toBe(true);
  const seen = await wait(first);
  await Bun.sleep(100);
  expect(await wait(first)).toEqual({ ...seen, over: false });
  await answer(first.id, { ok: false, text: `Stopped at wait Nina: ${seen.said}` });
  expect(JSON.stringify(await first.asked)).toContain("Whatever of yours can be made without that, make now");
  const second = await begin(dev, "wait Nina\nclick Export");
  expect((await wait(second)).most).toBeGreaterThan(seen.most);
  for (const { id, asked } of [second, colors, bass]) {
    await answer(id, { ok: true, text: "Clicked" });
    await asked;
  }
  // One that wasn't kept waiting by anybody isn't told so.
  const stopped = dev.invoke({ do: "click Nothing" });
  await answer((await next()).id, { ok: false, text: "No control is named “Nothing”." });
  expect(JSON.stringify(await stopped)).not.toContain("Whatever of yours");
}, 30_000);

test("of agents that wait in a ring, one goes on", async () => {
  const { agentIds, working, answer, poll, extension } = await setup(["Nina", "Theo"]);
  const agents = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  const asked = ["Nina", "Theo", "Dev"].map((name, i) => agents[i]?.invoke({ do: `wait ${name}\nclick Play` }));
  const calls: BrowserOffer[] = [];
  while (calls.length < asked.length) calls.push(...(await poll({ wait: true })).offers);
  const over = async () => {
    const seen: boolean[] = [];
    for (const { id } of calls) seen.push((await read<Waiting>(await extension("wait", { id, step: 0 }))).over);
    return seen;
  };
  expect(await over()).not.toContain(true);
  expect(await over()).toContain(true);
  for (const { id } of calls) await answer(id, { ok: true, text: "Clicked" });
  await Promise.all(asked);
}, 30_000);

test("a colleague the page was only opened for hasn't begun, so its piece is waited for", async () => {
  const { agentIds, working, answer, next, extension } = await setup(["Nina"]);
  const [dev, nina] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  if (!dev || !nina) throw new Error("no agents");
  const drums = dev.invoke({ do: "click Kick\nwait team" });
  const { id } = await next();
  /** What the one that waits hears once Nina had this call answered long ago. */
  const after = async (toolUseId: string) => {
    const asked = t.engine.tools.invoke(nina.ctx, { toolUseId, name: "personal_browser", input: { do: "read" } });
    await answer((await next()).id, { ok: true, text: "The page" });
    await asked;
    const { agentRunSteps: steps } = schema;
    const long = sql`now() - interval '1 minute'`;
    await t.db.update(steps).set({ createdAt: long }).where(eq(steps.runId, nina.ctx.runId));
    return (await read<{ said: string }>(await extension("wait", { id, step: 1 }))).said;
  };
  expect(await after(`page-${nina.ctx.runId}`)).toBe("Still at their pieces: Nina.");
  expect(await after(crypto.randomUUID())).toBe("Everyone's piece is in.");
  await answer(id, { ok: true, text: "Clicked" });
  await drums;
}, 30_000);

test("a colleague that stopped before the end, or waits for the person, is no piece that is in", async () => {
  const { agentIds, working, answer, next, extension } = await setup(["Nina", "Theo"], {
    judge: (kind) => (kind === "browser_part" ? 0.9 : undefined),
  });
  const [dev, nina, theo] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  if (!dev || !nina || !theo) throw new Error("no agents");
  const does = async ({ invoke }: typeof dev, script: string) => {
    const asked = invoke({ do: script });
    await answer((await next()).id, { ok: true, text: "Clicked" });
    return asked;
  };
  await does(nina, "# Drums\nclick Kick");
  const nowIs = (status: "failed" | "waiting_approval" | "done", { ctx } = nina) =>
    t.db.update(schema.agentRuns).set({ status }).where(eq(schema.agentRuns.id, ctx.runId));
  /** What the browser hears at that line, and what its agent reads then. */
  const waits = async (line: string, told: string[] = []) => {
    const asked = dev.invoke({ do: `${line}\nclick Export` });
    const { id } = await next();
    const { said, over, most } = await read<Waiting>(await extension("wait", { id, step: 0, told }));
    await answer(id, { ok: over, text: said });
    return { over, most, said: JSON.stringify(await asked) };
  };
  await nowIs("waiting_approval");
  const asking = await waits("wait Nina");
  expect([asking.over, asking.most]).toEqual([false, 0]);
  expect(asking.said).toContain("Waiting for the person: Nina.");
  expect(asking.said).not.toContain("will take a while yet");
  expect(JSON.stringify(await theo.invoke({ do: "# Drums\nclick Kick" }))).toContain("Nina is already on that piece");
  await nowIs("failed");
  const ended = await waits("wait Nina");
  expect([ended.over, ended.most]).toEqual([false, 0]);
  expect(ended.said).toContain("Stopped before the end: Nina.");
  // It had said that this was done.
  expect((await waits("wait Nina", [nina.ctx.runId])).over).toBe(true);
  expect(await does(theo, "# Drums\nclick Kick")).toMatchObject({ output: { isError: false } });
  await nowIs("done", theo);
  const all = await waits("wait team");
  expect(all.over).toBe(true);
  expect(all.said).toContain("In by now: Theo. Stopped before the end: Nina.");
  await nowIs("done");
  const done = await waits("wait Nina");
  expect(done.over).toBe(true);
  expect(done.said).toContain("In by now: Nina.");
}, 30_000);

test("an agent hears what a colleague told it before it ends, and whoever speaks too late is told so", async () => {
  const { agentIds, working, answer, next } = await setup(["Nina", "Bia"]);
  const [, nina, bia] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  if (!nina || !bia) throw new Error("no agents");
  const does = async ({ invoke }: typeof bia, script: string, text = "Clicked") => {
    const asked = invoke({ do: script });
    await answer((await next()).id, { ok: true, text });
    return JSON.stringify(await asked);
  };
  /** What an agent about to end still has to see to. */
  const left = async ({ ctx }: typeof bia) =>
    (await t.engine.tools.granted(ctx)).find(({ name }) => name === "personal_browser")?.left?.(ctx, "");
  await does(bia, "click G4, step 25");
  expect(await left(bia)).toBe("");
  const said = "Bia: your G4 at step 25 covers my E4";
  expect(await does(nina, `say ${said}`)).not.toContain("won't hear you");
  expect(await left(nina)).toBe("");
  expect(await left(bia)).toContain(`- Nina: “${said}”`);
  // Once is enough. What an answer of its own already had isn't said again either.
  expect(await left(bia)).toBe("");
  await does(nina, "say Bia, mine is one step longer now");
  await does(bia, "click G4, step 25", "Nina says “Bia, mine is one step longer now”");
  expect(await left(bia)).toBe("");
  await t.db.update(schema.agentRuns).set({ status: "done" }).where(eq(schema.agentRuns.id, bia.ctx.runId));
  expect(await does(nina, "say Bia: and step 31 too\nclick E4, step 25")).toContain("Bia ended already");
}, 30_000);

test("an agent that would ask a colleague on its page elsewhere is told to say it there", async () => {
  const { agentIds, working } = await setup(["Nina"]);
  const [dev] = await Promise.all(agentIds.map((id) => working(id, { team: agentIds })));
  if (!dev) throw new Error("no agents");
  const words = { question: "Can you leave step 17 free?", message: "Leave step 17 free" };
  for (const [name, key] of [
    ["ask_agent", "question"],
    ["tell_agent", "message"],
  ] as const) {
    const input = { agent: "@nina", [key]: words[key] };
    const said = await t.engine.tools.invoke(dev.ctx, { toolUseId: crypto.randomUUID(), name, input });
    expect(JSON.stringify(said)).toContain("the line say Nina:");
  }
  expect(await t.db.select().from(schema.agentConsultations)).toEqual([]);
}, 30_000);

test("what agents write to be played is marked as of the request they all got, and one alone plays by itself", async () => {
  const { agentIds, working, answer, next } = await setup(["Nina"]);
  const [dev = "", nina = ""] = agentIds;
  const piece = crypto.randomUUID();
  const asked = { team: agentIds };
  const both = await Promise.all(agentIds.map((id, i) => working(id, { ...asked, clientId: `${piece}:${i}` })));
  /** What the browser was sent of a script, and what its agent then reads. */
  const plays = async (agent: (typeof both)[number] | undefined, script: string) => {
    const said = agent?.invoke({ do: script });
    const { id, plan } = await next();
    await answer(id, { ok: true, text: "Bars “1” play by themselves" });
    return { steps: plan.steps, said: JSON.stringify(await said) };
  };
  const melody = await plays(both[0], "tempo 200\nplay 1: E5 E5 E5:2\nclick Save");
  expect(melody.steps).toEqual([
    { action: "play", text: "1: E5 E5 E5:2", tempo: 200, piece, band: [dev, nina] },
    { action: "click", on: "Save" },
  ]);
  // It would listen to itself for as long as the music goes on.
  expect(melody.said).toContain("Never wait for it");
  const bass = await plays(both[1], "play 1: C3:4\ntempo 90");
  expect(bass.steps).toEqual([
    { action: "play", text: "1: C3:4", piece, band: [nina, dev] },
    { action: "play", tempo: 90, piece, band: [nina, dev] },
  ]);
  expect((await plays(both[1], "stop playing")).said).not.toContain("Never wait for it");
  const alone = await working(dev);
  const solo = await plays(alone, "play C4 E4");
  expect(solo.steps).toEqual([{ action: "play", text: "C4 E4", piece: alone.ctx.runId, band: [dev] }]);
}, 30_000);

test("what an agent is asked to play while it is still at work is a new piece, once it has read that", async () => {
  const { agentIds, working, say, answer, next } = await setup(["Nina"]);
  const [dev = "", nina = ""] = agentIds;
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  const { ctx, invoke } = await working(dev, { team: agentIds, clientId: `${first}:0` });
  const plays = async () => {
    const said = invoke({ do: "play: C4 E4" });
    const { id, plan } = await next();
    await answer(id, { ok: true, text: "Bars “1” play by themselves" });
    await said;
    return plan.steps[0];
  };
  const reads = () =>
    t.db.update(schema.agentRuns).set({ pendingMessageIds: [] }).where(eq(schema.agentRuns.id, ctx.runId));
  await say("Now as a boogie", { team: agentIds, clientId: `${second}:0` }, dev);
  expect(await plays()).toMatchObject({ piece: first, band: [dev, nina] });
  await reads();
  expect(await plays()).toMatchObject({ piece: second, band: [dev, nina] });
  const alone = await say("Now you alone", {}, dev);
  await reads();
  expect(await plays()).toMatchObject({ piece: alone.id, band: [dev] });
}, 30_000);

test("asked of one agent alone, the team it waits for is a word on the page", async () => {
  const { working, answer, next } = await setup();
  const { invoke } = await working();
  const asked = invoke({ do: "click About us\nwait Team" });
  const { id, plan } = await next();
  expect(plan.steps[1]).toEqual({ action: "wait", text: "Team" });
  await answer(id, { ok: true, text: "There" });
  await asked;
}, 30_000);

test("a call in the form from before scripts does the same", async () => {
  const { working, answer, next } = await setup();
  const { invoke } = await working();
  const steps = [
    { action: "fill", on: "Name", text: "Vase" },
    { action: "toggle", on: "In stock" },
  ];
  const asked = invoke({ steps, tab: "shop" });
  const { id, plan } = await next();
  expect(plan.steps).toEqual([
    { action: "fill", on: "Name", text: "Vase", tab: "shop" },
    { action: "click", on: "In stock", tab: "shop" },
  ]);
  await answer(id, { ok: true, text: "Done" });
  expect(await asked).toMatchObject({ type: "result", output: { isError: false } });
}, 30_000);
