import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import {
  createChannel,
  createIssue,
  createIssueToolSource,
  listIssues,
  openPersonAgentDm,
  pageOfIssues,
  postPersonMessage,
  type ToolContext,
  updateIssue,
  ValidationError,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (userId: string) => ({ type: "person" as const, userId });

async function listTool(fixture: Fixture, ctx?: ToolContext) {
  const context = ctx ?? {
    db: fixture.db,
    orgId: fixture.org.id,
    agentId: fixture.agent.id,
    runId: crypto.randomUUID(),
    channelId: fixture.general.id,
    threadRootId: crypto.randomUUID(),
    triggerMessageId: crypto.randomUUID(),
  };
  const tool = (await createIssueToolSource(fixture.artifactDeps).tools(context)).find((t) => t.name === "list_issues");
  if (!tool) throw new Error("no list_issues");
  return (input: Record<string, unknown>) => tool.execute(input, context);
}

/** A run of the fixture's agent in `channelId`, rooted in a message `userId` wrote there. */
async function agentRunIn(fixture: Fixture, channelId: string, userId = fixture.owner.id): Promise<ToolContext> {
  const message = await postPersonMessage(
    { db: fixture.db, pubsub: fixture.pubsub },
    userId,
    fixture.org.id,
    channelId,
    { body: "quais as tarefas?" },
  );
  const [existing] = await fixture.db
    .select({ id: schema.agentRuns.id })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.orgId, fixture.org.id),
        eq(schema.agentRuns.triggerMessageId, message.id),
        eq(schema.agentRuns.agentId, fixture.agent.id),
      ),
    );
  let runId = existing?.id;
  if (!runId) {
    const [run] = await fixture.db
      .insert(schema.agentRuns)
      .values({
        orgId: fixture.org.id,
        agentId: fixture.agent.id,
        channelId,
        threadRootId: message.id,
        triggerMessageId: message.id,
        trigger: "mention",
        hop: 1,
      })
      .returning();
    runId = run?.id;
  }
  return {
    db: fixture.db,
    orgId: fixture.org.id,
    agentId: fixture.agent.id,
    runId: runId ?? "",
    channelId,
    threadRootId: message.id,
    triggerMessageId: message.id,
  };
}

describe("list_issues filters", () => {
  test("each line shows the priority and the labels", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    await createIssue(deps, person(f.owner.id), f.org.id, {
      title: "Login quebra no Safari",
      priority: "high",
      labels: ["Bug", "Pronto"],
    });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Sem extras" });
    const list = await listTool(f);
    const { content } = await list({});
    expect(content).toContain("#1 [todo] Login quebra no Safari [priority: high] [labels: bug, pronto]");
    expect(content).toContain("#2 [todo] Sem extras [priority: normal]");
  });

  test("labels matches any of them, in any capitals", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Falha no login", labels: ["bug"] });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Fila travada", labels: ["urgent"] });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Tela nova", labels: ["feature"] });
    const list = await listTool(f);
    const { content } = await list({ labels: ["BUG", "urgent"] });
    expect(content).toContain("Falha no login");
    expect(content).toContain("Fila travada");
    expect(content).not.toContain("Tela nova");
    // The query itself takes the same filter.
    expect((await listIssues(f.db, person(f.owner.id), f.org.id, { labels: ["Feature"] })).map((i) => i.title)).toEqual(
      ["Tela nova"],
    );
  });

  test("priority filters the list", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Urgente", priority: "high" });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Comum", priority: "normal" });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Depois", priority: "low" });
    const list = await listTool(f);
    const { content } = await list({ priority: "high" });
    expect(content).toContain("Urgente");
    expect(content).not.toContain("Comum");
    expect(content).not.toContain("Depois");
  });

  test("due filters overdue open tasks or tasks due by a day", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Atrasada", dueDate: "2020-01-01" });
    const done = await createIssue(deps, person(f.owner.id), f.org.id, {
      title: "Concluída atrasada",
      dueDate: "2020-01-02",
    });
    await updateIssue(deps, person(f.owner.id), f.org.id, done.id, { status: "done" });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Futura", dueDate: "2999-01-01" });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Sem prazo" });
    const list = await listTool(f);

    const overdue = await list({ due: "overdue" });
    expect(overdue.content).toContain("Atrasada");
    expect(overdue.content).not.toContain("Concluída atrasada");
    expect(overdue.content).not.toContain("Futura");
    expect(overdue.content).not.toContain("Sem prazo");

    const dueBy = await list({ due: "2026-12-31" });
    expect(dueBy.content).toContain("Atrasada");
    expect(dueBy.content).not.toContain("Futura");
    expect(dueBy.content).not.toContain("Sem prazo");
  });

  test("labels or a due that are only spaces are refused, never a list of everything", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Com rótulo", labels: ["bug"] });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Sem rótulo" });
    const list = await listTool(f);
    for (const input of [{ labels: [" "] }, { labels: ["", "  "] }, { due: " " }]) {
      const refused = await list(input);
      expect({ input, isError: refused.isError }).toEqual({ input, isError: true });
      expect(refused.content).not.toContain("Sem rótulo");
    }
    await expect(listIssues(f.db, person(f.owner.id), f.org.id, { labels: [" "] })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(listIssues(f.db, person(f.owner.id), f.org.id, { due: "  " })).rejects.toBeInstanceOf(ValidationError);
    // Saying nothing is still no filter.
    for (const input of [{}, { labels: [] }]) expect((await list(input)).content).toContain("Sem rótulo");
  });

  test("a malformed due is refused, never silently dropped", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Com prazo válido", dueDate: "2026-06-01" });
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Sem prazo" });
    const list = await listTool(f);
    for (const due of ["2026-13-01", "30-12-2026", "2026-02-30"]) {
      const refused = await list({ due });
      expect(refused.isError).toBe(true);
      expect(refused.content).toContain('"overdue"');
      expect(refused.content).toContain("YYYY-MM-DD");
      expect(refused.content).not.toContain("Com prazo válido");
    }

    const valid = await list({ due: "2026-06-01" });
    expect(valid.isError).toBeFalsy();
    expect(valid.content).toContain("Com prazo válido");
    expect(valid.content).not.toContain("Sem prazo");

    await expect(
      pageOfIssues(f.db, person(f.owner.id), f.org.id, { due: "2026-02-30" }, { offset: 0, size: 30 }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(listIssues(f.db, person(f.owner.id), f.org.id, { due: "30-12-2026" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      createIssue(deps, person(f.owner.id), f.org.id, { title: "Data impossível", dueDate: "2026-02-30" }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  test("tasks outside an agent's reach stay out of the page, total and next-page hint", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const secret = await createChannel(f.db, f.owner.id, f.org.id, { name: "secret", visibility: "private" });
    for (let n = 1; n <= 31; n++) {
      await createIssue(deps, person(f.owner.id), f.org.id, { title: `Visível ${String(n).padStart(2, "0")}` });
    }
    for (let n = 1; n <= 3; n++) {
      await createIssue(deps, person(f.owner.id), f.org.id, {
        title: `Oculta ${String(n).padStart(2, "0")}`,
        channelId: secret.id,
      });
    }
    const list = await listTool(f);
    const first = await list({});
    expect(first.content).not.toContain("Oculta");
    expect(first.content).toContain("Shown: 1 to 30 of 31. The rest: offset 30");

    const second = await list({ offset: 30 });
    expect(second.content).not.toContain("Oculta");
    expect(second.content).toContain("Visível 01");
  }, 120_000);

  test("tasks out of reach between reachable ones leave the order and the total", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const ana = person(f.owner.id);
    const secret = await createChannel(f.db, f.owner.id, f.org.id, { name: "secret", visibility: "private" });
    for (let n = 1; n <= 15; n++) {
      await createIssue(deps, ana, f.org.id, { title: `Visible early ${String(n).padStart(2, "0")}` });
    }
    for (let n = 1; n <= 205; n++) {
      await createIssue(deps, ana, f.org.id, {
        title: `Hidden ${String(n).padStart(3, "0")}`,
        channelId: secret.id,
      });
    }
    for (let n = 1; n <= 20; n++) {
      await createIssue(deps, ana, f.org.id, { title: `Visible late ${String(n).padStart(2, "0")}` });
    }
    const actor = { type: "agent" as const, agentId: f.agent.id, channelId: f.general.id };
    const first = await pageOfIssues(f.db, actor, f.org.id, {}, { offset: 0, size: 30 });
    expect(first.total).toBe(35);
    expect(first.list.map((i) => i.title)).toEqual([
      ...Array.from({ length: 20 }, (_, i) => `Visible late ${String(20 - i).padStart(2, "0")}`),
      ...Array.from({ length: 10 }, (_, i) => `Visible early ${String(15 - i).padStart(2, "0")}`),
    ]);

    const second = await pageOfIssues(f.db, actor, f.org.id, {}, { offset: 30, size: 30 });
    expect(second.total).toBe(35);
    expect(second.list.map((i) => i.title)).toEqual([
      "Visible early 05",
      "Visible early 04",
      "Visible early 03",
      "Visible early 02",
      "Visible early 01",
    ]);

    const list = await listTool(f);
    const { content } = await list({});
    expect(content).not.toContain("Hidden");
    expect(content).toContain("Shown: 1 to 30 of 35. The rest: offset 30");
  }, 120_000);

  test("the run's person brings their task into reach, and only theirs", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    const dm = await openPersonAgentDm(f.db, f.org.id, bia.id, f.agent.id);
    await createIssue(deps, person(f.owner.id), f.org.id, { title: "Do dono" });
    for (let n = 1; n <= 31; n++) {
      await createIssue(deps, person(f.owner.id), f.org.id, {
        title: `Da Bia ${String(n).padStart(2, "0")}`,
        labels: ["bia"],
        audience: { mode: "people", userIds: [bia.id] },
      });
    }
    const ctx = await agentRunIn(f, dm.id, bia.id);
    const actor = { type: "agent" as const, agentId: f.agent.id, channelId: dm.id, runId: ctx.runId };
    const first = await pageOfIssues(f.db, actor, f.org.id, { labels: ["bia"] }, { offset: 0, size: 30 });
    expect(first.total).toBe(31);
    expect(first.list).toHaveLength(30);
    expect(first.list[0]?.title).toBe("Da Bia 31");
    const second = await pageOfIssues(f.db, actor, f.org.id, { labels: ["bia"] }, { offset: 30, size: 30 });
    expect(second.total).toBe(31);
    expect(second.list.map((i) => i.title)).toEqual(["Da Bia 01"]);

    const biaList = await listTool(f, ctx);
    const biaFirst = await biaList({ labels: ["bia"] });
    expect(biaFirst.content).toContain("Da Bia");
    expect(biaFirst.content).not.toContain("Do dono");
    expect(biaFirst.content).toContain("Shown: 1 to 30 of 31. The rest: offset 30");
    const biaSecond = await biaList({ labels: ["bia"], offset: 30 });
    expect(biaSecond.content).toContain("Da Bia 01");
    expect(biaSecond.content).not.toContain("Do dono");
    expect(biaSecond.content).not.toContain("Shown:");

    const ownList = await listTool(f);
    const own = await ownList({});
    expect(own.content).toContain("Do dono");
    expect(own.content).not.toContain("Da Bia");
  }, 120_000);
});
