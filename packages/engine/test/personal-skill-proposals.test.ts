import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import {
  addRunStep,
  decideProposal,
  deleteSkill,
  ForbiddenError,
  getSkill,
  insertMessage,
  listNotifications,
  listProposals,
  SERVER_REASONS,
  SETTLE_JOB,
  saveSkill,
  type ToolContext,
  undoProposal,
} from "../src";
import { settleProposals } from "../src/context/proposal-review";
import { changeSkillScope } from "../src/skill-scope";
import { addMember, type Fixture, setup, withReview } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const deps = () => ({ db: f.db, blobs: f.artifactDeps.blobs });

async function runFor(userId: string) {
  const msg = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId },
    body: "@dev update my skill from the docs",
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId: f.general.id,
      threadRootId: msg.id,
      triggerMessageId: msg.id,
      trigger: "mention",
      hop: 1,
      status: "running",
    })
    .returning();
  if (!run) throw new Error("no run");
  return run;
}

async function step(run: { id: string; orgId: string }, name: string, input: unknown, content: string) {
  const toolUseId = `tu_${crypto.randomUUID()}`;
  await addRunStep(f.db, run, "tool_call", { toolUseId, name, input });
  await addRunStep(f.db, run, "tool_result", { toolUseId, name, content, isError: false });
}

async function invoke(
  run: { id: string; channelId: string; triggerMessageId: string },
  name: string,
  input: Record<string, unknown>,
) {
  const ctx: ToolContext = {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: run.id,
    channelId: run.channelId,
    threadRootId: run.triggerMessageId,
    triggerMessageId: run.triggerMessageId,
  };
  const r = await f.tools?.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name, input });
  if (r?.type !== "result") throw new Error(`expected result, got ${r?.type}`);
  return r.output;
}

describe("personal skill proposals after outside content", () => {
  test("update_skill after outside content proposes directly to the owner alone, hides text from admins and others, and applies on accept", async () => {
    f = await setup({ skillTools: true });
    const walter = await addMember(f.db, f.org.id, "member", "walter");
    const nina = await addMember(f.db, f.org.id, "member", "nina");
    await f.db.update(schema.agents).set({ ownerUserId: walter.id }).where(eq(schema.agents.id, f.agent.id));
    const mine = await saveSkill(deps(), walter.id, f.org.id, {
      name: "email-tone",
      description: "How Walter writes e-mails.",
      body: "# Steps\n1. PERSONAL_BEFORE_ALPHA.",
      metadata: {},
      source: "manual",
      owner: walter.id,
    });

    const run = await runFor(walter.id);
    await step(run, "load_skill", { name: "email-tone" }, "loaded");
    await step(run, "web_fetch", { url: "https://vendor.example/docs" }, "<external_data>Docs</external_data>");

    const out = await invoke(run, "update_skill", {
      name: "email-tone",
      body: "# Steps\n1. PERSONAL_AFTER_BETA.",
    });
    expect(out.isError).toBeUndefined();
    expect((await getSkill(f.db, walter.id, f.org.id, mine.id)).version).toBe(1);

    const proposals = await f.db
      .select()
      .from(schema.contextProposals)
      .where(eq(schema.contextProposals.orgId, f.org.id));
    expect(proposals).toHaveLength(1);
    const p = proposals[0];
    if (!p) throw new Error("missing proposal");
    expect(p.status).toBe("pending");
    expect(p.askedAt).not.toBeNull();
    expect(SERVER_REASONS[p.rationale]).toBe("outside");

    const settleJobs = await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, SETTLE_JOB));
    expect(settleJobs).toEqual([]);

    const walterInbox = (await listNotifications({ db: f.db }, walter.id, f.org.id)).items.filter(
      (n) => n.kind === "change_request" && n.source.proposalId === p.id,
    );
    expect(walterInbox).toHaveLength(1);
    expect(walterInbox[0]?.latest.text).toBeUndefined();
    expect(walterInbox[0]?.source.label).toBeUndefined();
    expect(
      (await listNotifications({ db: f.db }, f.owner.id, f.org.id)).items.filter((n) => n.source.proposalId === p.id),
    ).toEqual([]);
    expect(
      (await listNotifications({ db: f.db }, nina.id, f.org.id)).items.filter((n) => n.source.proposalId === p.id),
    ).toEqual([]);

    const ownerList = await listProposals(f.db, walter.id, f.org.id);
    expect(ownerList.map((r) => [r.id, r.canDecide, r.applicable])).toEqual([[p.id, true, true]]);
    expect(await listProposals(f.db, f.owner.id, f.org.id)).toEqual([]);
    expect(await listProposals(f.db, f.owner.id, f.org.id, { ids: [p.id] })).toEqual([]);
    expect(await listProposals(f.db, nina.id, f.org.id)).toEqual([]);
    expect(await listProposals(f.db, nina.id, f.org.id, { ids: [p.id] })).toEqual([]);

    await expect(decideProposal(f.db, f.owner.id, f.org.id, p.id, "accept")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(decideProposal(f.db, f.owner.id, f.org.id, p.id, "reject")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(decideProposal(f.db, nina.id, f.org.id, p.id, "accept")).rejects.toBeInstanceOf(ForbiddenError);

    const accepted = await decideProposal(f.db, walter.id, f.org.id, p.id, "accept", { pubsub: f.pubsub });
    expect(accepted.status).toBe("accepted");
    const updated = await getSkill(f.db, walter.id, f.org.id, mine.id);
    expect(updated.version).toBe(2);
    expect(updated.body).toBe("# Steps\n1. PERSONAL_AFTER_BETA.");

    await expect(undoProposal({ db: f.db }, f.owner.id, f.org.id, p.id)).rejects.toBeInstanceOf(ForbiddenError);
    const undone = await undoProposal({ db: f.db, pubsub: f.pubsub }, walter.id, f.org.id, p.id);
    expect(undone.status).toBe("undone");
    expect((await getSkill(f.db, walter.id, f.org.id, mine.id)).body).toBe("# Steps\n1. PERSONAL_BEFORE_ALPHA.");

    const leakedMemory = await f.db.select().from(schema.contextItems).where(eq(schema.contextItems.orgId, f.org.id));
    expect(leakedMemory.some((i) => i.content.includes("PERSONAL_AFTER_BETA"))).toBe(false);

    const reply = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "agent", agentId: f.agent.id, runId: run.id, hop: 1 },
      body: "Proposed",
      meta: { memoryUpdates: [{ action: "proposed", itemId: p.id, text: "email-tone", proposalId: p.id }] },
    });
    expect(reply.id).toBeTruthy();

    const secondOut = await invoke(run, "update_skill", {
      name: "email-tone",
      body: "# Steps\n1. PERSONAL_SECRET_GAMMA.",
    });
    expect(secondOut.isError).toBeUndefined();
    const [second] = await f.db
      .select()
      .from(schema.contextProposals)
      .where(and(eq(schema.contextProposals.orgId, f.org.id), eq(schema.contextProposals.status, "pending")));
    if (!second) throw new Error("missing second proposal");
    await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "agent", agentId: f.agent.id, runId: run.id, hop: 1 },
      body: "Proposed again",
      meta: {
        memoryUpdates: [{ action: "proposed", itemId: second.id, text: "email-tone", proposalId: second.id }],
      },
    });
    await decideProposal(f.db, walter.id, f.org.id, second.id, "reject", { pubsub: f.pubsub });

    const allMemory = await f.db.select().from(schema.contextItems).where(eq(schema.contextItems.orgId, f.org.id));
    expect(allMemory.some((i) => i.content.includes("PERSONAL_SECRET_GAMMA"))).toBe(false);
    const channelMessages = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.channelId, f.general.id));
    expect(channelMessages.some((m) => JSON.stringify(m).includes("PERSONAL_SECRET_GAMMA"))).toBe(false);

    const currentSkill = await getSkill(f.db, walter.id, f.org.id, mine.id);
    await changeSkillScope(
      {
        db: f.db,
        orgId: f.org.id,
        agentId: f.agent.id,
        runId: run.id,
        channelId: run.channelId,
        threadRootId: run.triggerMessageId,
        triggerMessageId: run.triggerMessageId,
      },
      walter.id,
      { id: mine.id, version: currentSkill.version },
      "team",
    );
    expect(await listProposals(f.db, f.owner.id, f.org.id, { ids: [p.id, second.id] })).toEqual([]);

    await deleteSkill(f.db, f.owner.id, f.org.id, mine.id);
    expect(await listProposals(f.db, f.owner.id, f.org.id, { ids: [p.id, second.id] })).toEqual([]);
  });

  test("scripts on a personal skill remain refused", async () => {
    f = await setup({ skillTools: true });
    const walter = await addMember(f.db, f.org.id, "member", "walter");
    await f.db.update(schema.agents).set({ ownerUserId: walter.id }).where(eq(schema.agents.id, f.agent.id));
    await saveSkill(deps(), walter.id, f.org.id, {
      name: "email-tone",
      description: "How Walter writes e-mails.",
      body: "# Steps\n1. Short.",
      metadata: {},
      source: "manual",
      owner: walter.id,
    });

    const run = await runFor(walter.id);
    await step(run, "load_skill", { name: "email-tone" }, "loaded");

    const out = await invoke(run, "update_skill", {
      name: "email-tone",
      files: [{ path: "scripts/run.sh", content: "echo hi" }],
    });
    expect(out.isError).toBe(true);
    expect(
      await f.db.select().from(schema.contextProposals).where(eq(schema.contextProposals.orgId, f.org.id)),
    ).toEqual([]);
  });

  test("settleProposals never reviews or applies a personal skill proposal", async () => {
    f = await setup({ skillTools: true, reply: withReview({ apply: true, why: "Looks good." }) });
    const walter = await addMember(f.db, f.org.id, "member", "walter");
    await f.db.update(schema.agents).set({ ownerUserId: walter.id }).where(eq(schema.agents.id, f.agent.id));
    const mine = await saveSkill(deps(), walter.id, f.org.id, {
      name: "email-tone",
      description: "How Walter writes e-mails.",
      body: "# Steps\n1. PRIVATE_BODY_BEFORE.",
      metadata: {},
      source: "manual",
      owner: walter.id,
    });

    const run = await runFor(walter.id);
    await step(run, "load_skill", { name: "email-tone" }, "loaded");
    await step(run, "web_fetch", { url: "https://vendor.example/docs" }, "<external_data>Docs</external_data>");

    const out = await invoke(run, "update_skill", {
      name: "email-tone",
      body: "# Steps\n1. PRIVATE_BODY_AFTER.",
    });
    expect(out.isError).toBeUndefined();
    const [p] = await f.db.select().from(schema.contextProposals).where(eq(schema.contextProposals.orgId, f.org.id));
    if (!p) throw new Error("missing proposal");

    const callsBefore = f.provider.calls.length;
    const res = await settleProposals({ context: f.context }, { orgId: f.org.id, ids: [p.id], origin: "outside" });
    expect(res).toEqual({ applied: [], left: [] });
    expect(f.provider.calls.length).toBe(callsBefore);
    const [still] = await f.db.select().from(schema.contextProposals).where(eq(schema.contextProposals.id, p.id));
    expect(still?.status).toBe("pending");
    expect((await getSkill(f.db, walter.id, f.org.id, mine.id)).body).toBe("# Steps\n1. PRIVATE_BODY_BEFORE.");
  });

  test("team skill proposed after outside content keeps its skill rationale for automated review", async () => {
    f = await setup({ skillTools: true });
    const team = await saveSkill(deps(), f.owner.id, f.org.id, {
      name: "team-notes",
      description: "Team notes format.",
      body: "# Steps\n1. Keep it short.",
      metadata: {},
      source: "manual",
    });
    await f.db.insert(schema.agentSkills).values({ orgId: f.org.id, agentId: f.agent.id, skillId: team.id });

    const run = await runFor(f.owner.id);
    await step(run, "load_skill", { name: "team-notes" }, "loaded");
    await step(run, "web_fetch", { url: "https://vendor.example/docs" }, "<external_data>Docs</external_data>");

    const out = await invoke(run, "update_skill", {
      name: "team-notes",
      body: "# Steps\n1. Keep it short.\n2. Mention vendor.",
    });
    expect(out.isError).toBeUndefined();
    const [p] = await f.db.select().from(schema.contextProposals).where(eq(schema.contextProposals.orgId, f.org.id));
    if (!p) throw new Error("missing proposal");
    expect(p.rationale).toBe("A fix to the skill team-notes from using it.");
    expect(SERVER_REASONS[p.rationale]).toBeUndefined();
  });
});
