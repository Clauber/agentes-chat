import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  type ArtifactActor,
  createContextToolSource,
  createLiveFile,
  createLiveFileToolSource,
  createLiveImages,
  createToolGateway,
  deleteArtifact,
  insertMessage,
  liveFileAccess,
  openFileConversation,
  openPersonAgentDm,
  postPersonMessage,
  RIGHT_HAND,
  type RouterStrategy,
  rightHandReader,
  routeMessage,
  runPerson,
  setAgentMailServer,
  setFileAccess,
  type ToolContext,
  updateArtifact,
} from "../src";
import { mailWorld } from "./agent-mail-fixtures";
import { addMember, addUser, type Fixture, setup } from "./fixtures";
import { liveDocsFor } from "./live-fixtures";

/**
 * A comment on a file the right hand made (ADR 0199, addendum of 2026-12-30): it is an agent of that file's
 * conversation, so a comment that names nobody reaches it. Its run acts as who wrote the comment, never as the person
 * the file was made for.
 */

let f: Fixture;
afterEach(() => f?.close());

const policy = { minScore: 0.5, maxAgents: 2, maxHops: 3 };
const failing: RouterStrategy = { name: "boom", decide: async () => Promise.reject(new Error("down")) };
/** A step that finds every candidate a clear fit, and keeps who it was asked about. */
const fitsAll = () => {
  const seen: { agentId: string; rightHand?: boolean; about: string }[][] = [];
  const strategy: RouterStrategy = {
    name: "fixed",
    decide: async (input) => {
      seen.push(input.candidates);
      return { agents: input.candidates.map((c) => ({ agentId: c.agentId, score: 0.9 })), needsAgent: 0.9 };
    },
  };
  return { strategy, seen };
};

/** Ana's right hand made a spreadsheet in her own conversation with it; the workspace sees it at `level`. */
async function anasFile(level: "none" | "view" | "edit", world?: Fixture) {
  f = world ?? (await setup({ rightHand: true }));
  const [lodi] = await f.db.select().from(schema.agents).where(eq(schema.agents.builtin, RIGHT_HAND));
  if (!lodi) throw new Error("no right hand");
  const dm = await openPersonAgentDm(f.db, f.org.id, f.owner.id, lodi.id);
  const file = await createLiveFile(
    f.artifactDeps,
    { type: "agent", agentId: lodi.id, channelId: dm.id, threadId: null },
    f.org.id,
    { kind: "spreadsheet", title: "Budget" },
  );
  if (level !== "none")
    await setFileAccess(f.artifactDeps, f.owner.id, f.org.id, file.id, {
      place: "edit",
      workspace: level,
      users: [],
      roles: [],
      agents: "edit",
      agentRows: [],
    });
  const at = await openFileConversation(f.artifactDeps, f.owner.id, f.org.id, file.id);
  const comment = async (userId: string, body: string, strategy: RouterStrategy = fitsAll().strategy) => {
    const message = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, at.channelId, {
      body,
      threadId: at.rootId,
    });
    return routeMessage({ db: f.db, strategy, policy }, { orgId: f.org.id, messageId: message.id });
  };
  /** The run the comment started, as its tools see it. */
  const runOf = (result: Awaited<ReturnType<typeof comment>>) => {
    const [run] = result.runs;
    if (!run) throw new Error("nobody answers");
    const ctx: ToolContext = {
      db: f.db,
      orgId: f.org.id,
      agentId: run.agentId,
      runId: run.id,
      channelId: run.channelId,
      threadRootId: run.threadRootId,
      triggerMessageId: run.triggerMessageId,
    };
    const actor: ArtifactActor = {
      type: "agent",
      agentId: run.agentId,
      channelId: run.channelId,
      threadId: run.threadRootId,
      runId: run.id,
    };
    return { ctx, actor };
  };
  const modeOf = async (actor: ArtifactActor, id = file.id) =>
    (await liveFileAccess(f.artifactDeps, actor, f.org.id, id))?.mode ?? null;
  return { lodi, dm, file, at, comment, runOf, modeOf };
}

describe("a comment on a file the right hand made, that names nobody", () => {
  test("its own person: it answers, and changes the file", async () => {
    const { lodi, comment, runOf, modeOf } = await anasFile("none");
    const step = fitsAll();
    const asked = await comment(f.owner.id, "add a column for the taxes", step.strategy);
    expect(asked.runs.map((r) => [r.agentId, r.trigger])).toEqual([[lodi.id, "router"]]);
    // Told to the step as the agent that works on this file, not as one more voice for setting the team up.
    const [candidate] = step.seen[0] ?? [];
    expect(candidate?.rightHand).toBeUndefined();
    expect(candidate?.about).toContain("this conversation's file");
    expect(await modeOf(runOf(asked).actor)).toBe("edit");
    // With no step to read it, the one agent of the file answers (R2), as on any agent's file.
    expect((await comment(f.owner.id, "and one for the total", failing)).selected).toEqual([lodi.id]);
  });

  test("a teammate: it answers as them, with nothing of the person the file was made for", async () => {
    const { lodi, dm, comment, runOf, modeOf } = await anasFile("view");
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: dm.id,
      author: { type: "person", userId: f.owner.id },
      body: "the raise is 12 percent",
    });
    const other = await createLiveFile(
      f.artifactDeps,
      { type: "agent", agentId: lodi.id, channelId: dm.id, threadId: null },
      f.org.id,
      { kind: "document", title: "Salaries" },
    );
    const asked = await comment(bia.id, "what does the second column mean?");
    expect(asked.runs.map((r) => r.agentId)).toEqual([lodi.id]);
    const { ctx, actor } = runOf(asked);

    // Bia is behind it, and what is one person's stays out where others read the answer.
    expect(await runPerson(f.db, f.org.id, ctx.runId)).toBe(bia.id);
    expect(await rightHandReader(ctx)).toBeNull();
    const read = await createToolGateway({ sources: [createContextToolSource(f.context)] }).invoke(ctx, {
      toolUseId: "tu_1",
      name: "read_conversation",
      input: { channel: dm.id },
    });
    if (read.type !== "result") throw new Error(`not a result: ${read.type}`);
    expect(read.output.isError).toBe(true);
    expect(JSON.stringify(read.output)).not.toContain("12 percent");
    expect(await modeOf(actor, other.id)).toBeNull();

    // She only views the file, so it doesn't change it for her; it still does for Ana, and for Bia once she edits.
    expect(await modeOf(actor)).toBe("view");
    expect(await modeOf(runOf(await comment(f.owner.id, "make the header bold")).actor)).toBe("edit");
    const file = await f.db.select().from(schema.artifacts).where(eq(schema.artifacts.title, "Budget"));
    await f.db
      .update(schema.artifacts)
      .set({ editorUserIds: [bia.id] })
      .where(eq(schema.artifacts.id, file[0]?.id ?? ""));
    expect(await modeOf(actor)).toBe("edit");
  });

  test("a teammate who only views it: the refusal says that, and who can change it", async () => {
    const { comment, runOf, file } = await anasFile("view");
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const live = liveDocsFor(f, "a");
    const images = createLiveImages({ artifacts: f.artifactDeps, live, gateway: f.gateway });
    const gateway = createToolGateway({
      sources: [createLiveFileToolSource({ artifacts: f.artifactDeps, live, images })],
    });
    const edit = async (ctx: ToolContext) => {
      const done = await gateway.invoke(ctx, {
        toolUseId: "tu_1",
        name: "edit_spreadsheet",
        input: { ops: [{ op: "set", range: "A1", values: [[42]] }] },
      });
      if (done.type !== "result") throw new Error(`not a result: ${done.type}`);
      return done.output;
    };
    try {
      const { ctx, actor } = runOf(await comment(bia.id, "put 42 in the first cell"));
      const refused = await edit(ctx);
      expect(refused.isError).toBe(true);
      expect(refused.content).toContain("the person who asked you only views it");
      expect(refused.content).toContain("give them edit access");
      // Not where the file is, nor a copy of it: neither is why, nor the way out.
      expect(refused.content).not.toMatch(/a conversation you aren't in|the Drive|Make your own/);
      await expect(updateArtifact(f.artifactDeps, actor, f.org.id, file.id, { content: {} })).rejects.toThrow(
        /only views it\. Say so: someone who edits it/,
      );
      await expect(deleteArtifact(f.artifactDeps, actor, f.org.id, file.id)).rejects.toThrow(
        /only views it\. Say so: who made it, who asked an agent for it or an admin can/,
      );

      // Where the file's own list keeps the agent to viewing, that is the reason, whoever asks.
      await f.db
        .update(schema.artifacts)
        .set({ createdByType: "person", createdById: f.owner.id, agentBase: "view" })
        .where(eq(schema.artifacts.id, file.id));
      const listed = await edit(ctx);
      expect(listed.content).toContain("its access lets you read it, not change it");
    } finally {
      await live.stop();
    }
  });

  test("a routine changes it only when its creator edits it", async () => {
    const { lodi, modeOf } = await anasFile("view");
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    /** A run of the right hand's routine that `creatorId` made, reporting in their own conversation with it. */
    const routineOf = async (creatorId: string): Promise<ArtifactActor> => {
      const { id: channelId } = await openPersonAgentDm(f.db, f.org.id, creatorId, lodi.id);
      const fired = await insertMessage(f.db, {
        orgId: f.org.id,
        channelId,
        author: { type: "person", userId: creatorId },
        body: "Weekly numbers",
        meta: {
          background: true,
          routineBrief: {
            routineId: crypto.randomUUID(),
            routineRunId: crypto.randomUUID(),
            name: "Weekly numbers",
            creatorUserId: creatorId,
            deliverTo: { channelId, threadId: null },
            access: "act",
            report: "when_new",
            trigger: "schedule",
            dueAt: new Date().toISOString(),
          },
        },
      });
      const [run] = await f.db
        .insert(schema.agentRuns)
        .values({
          orgId: f.org.id,
          agentId: lodi.id,
          channelId,
          threadRootId: fired.id,
          triggerMessageId: fired.id,
          trigger: "mention",
          hop: 1,
          status: "running",
          background: true,
        })
        .returning();
      return { type: "agent", agentId: lodi.id, channelId, threadId: null, runId: run?.id ?? "" };
    };
    expect(await modeOf(await routineOf(bia.id))).toBe("view");
    expect(await modeOf(await routineOf(f.owner.id))).toBe("edit");
  });

  test("a member's email changes it only when they edit it", async () => {
    const mail = await mailWorld({ rightHand: true });
    try {
      const { lodi, modeOf } = await anasFile("view", mail.f);
      const bia = await addMember(f.db, f.org.id, "member", "Bia");
      await f.db.update(schema.users).set({ emailVerified: true });
      const to = await mail.addressOf(lodi);
      /** The run an email of theirs to the right hand's own address started. */
      const mailed = async (userId: string): Promise<ArtifactActor> => {
        const [user] = await f.db.select().from(schema.users).where(eq(schema.users.id, userId));
        const { item } = await mail.arrives({ from: `${user?.name} <${user?.email}>`, text: "Put 42 in A1" }, to);
        const { runId, channelId } = await mail.contextOf(item.runId);
        return { type: "agent", agentId: lodi.id, channelId, threadId: null, runId };
      };
      expect(await modeOf(await mailed(bia.id))).toBe("view");
      expect(await modeOf(await mailed(f.owner.id))).toBe("edit");
    } finally {
      setAgentMailServer(null);
    }
  });

  test("somebody who can't open the file, a link's visitor included: no comment, so no answer", async () => {
    const { file, at, comment } = await anasFile("none");
    const member = await addMember(f.db, f.org.id, "member", "Caio");
    // Whoever opens a public link holds no account here: what it serves is the file, never its conversation.
    const visitor = await addUser(f.db, "visitor");
    for (const person of [member, visitor]) {
      await expect(openFileConversation(f.artifactDeps, person.id, f.org.id, file.id)).rejects.toThrow();
      await expect(comment(person.id, "change the price")).rejects.toThrow();
    }
    expect(await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.channelId, at.channelId))).toEqual([]);
  });

  test("another agent's message there never brings it in", async () => {
    const { at } = await anasFile("edit");
    const message = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: at.channelId,
      threadId: at.rootId,
      author: { type: "agent", agentId: f.agent.id, runId: null, hop: 1, stretchId: null },
      body: "I checked the numbers.",
    });
    const step = fitsAll();
    const routed = await routeMessage(
      { db: f.db, strategy: step.strategy, policy },
      { orgId: f.org.id, messageId: message.id },
    );
    expect(routed.skipped).toBe("no_candidates");
    expect(step.seen).toEqual([]);
  });
});
