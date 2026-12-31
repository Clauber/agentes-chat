import { afterEach, describe, expect, test } from "bun:test";
import { countQueries, schema } from "@agenteschat/db";
import {
  addChannelMember,
  createChannel,
  createIssue,
  createIssueToolSource,
  getIssue,
  listIssues,
  openPersonAgentDm,
  openTaskConversation,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (userId: string) => ({ type: "person" as const, userId });

/**
 * One task for each way an agent reaches a task, or doesn't: a workspace task, one of a public channel it's in, one
 * of a private channel it isn't in (alone, and assigned to it), tasks for some people only (assigned to it or not),
 * and two tasks of a private channel it's in, one with its own conversation.
 */
async function world(fx: Fixture) {
  const deps = { db: fx.db, pubsub: fx.pubsub };
  const ana = person(fx.owner.id);
  const bia = await addMember(fx.db, fx.org.id, "member", "Bia");
  const caio = await addMember(fx.db, fx.org.id, "member", "Caio");
  const agent = { type: "agent" as const, id: fx.agent.id };
  const secret = await createChannel(fx.db, fx.owner.id, fx.org.id, { name: "secret", visibility: "private" });
  const team = await createChannel(fx.db, fx.owner.id, fx.org.id, { name: "team", visibility: "private" });
  await addChannelMember(fx.db, fx.owner.id, fx.org.id, team.id, { agentId: fx.agent.id });
  const task = async (title: string, input: Omit<Parameters<typeof createIssue>[3], "title">) =>
    (await createIssue(deps, ana, fx.org.id, { title, ...input })).id;
  const ids = {
    workspace: await task("workspace", {}),
    general: await task("general", { channelId: fx.general.id }),
    secret: await task("secret", { channelId: secret.id }),
    secretAssigned: await task("secret assigned", { channelId: secret.id, assignees: [agent] }),
    forBia: await task("for bia", { audience: { mode: "people", userIds: [bia.id] } }),
    forBiaAssigned: await task("for bia assigned", {
      audience: { mode: "people", userIds: [bia.id] },
      assignees: [agent],
    }),
    forCaioAssigned: await task("for caio assigned", {
      audience: { mode: "people", userIds: [caio.id] },
      assignees: [agent],
    }),
    team: await task("team", { channelId: team.id }),
    teamTalked: await task("team talked", { channelId: team.id }),
  };
  const talk = await openTaskConversation(fx.db, ana, fx.org.id, ids.teamTalked);
  return {
    ids,
    places: {
      general: fx.general.id,
      biaDm: (await openPersonAgentDm(fx.db, fx.org.id, bia.id, fx.agent.id)).id,
      anaDm: (await openPersonAgentDm(fx.db, fx.org.id, fx.owner.id, fx.agent.id)).id,
      teamTalk: talk.channelId,
    },
  };
}

describe("an agent's reach over tasks", () => {
  test("from each conversation it lists exactly the tasks it opens, and no other", async () => {
    f = await setup();
    const { ids, places } = await world(f);
    const expected: Record<keyof typeof places, (keyof typeof ids)[]> = {
      general: ["workspace", "general"],
      // A DM with Bia: her task given to the agent, never Caio's or a channel she isn't in.
      biaDm: ["workspace", "general", "forBiaAssigned"],
      // A DM with Ana: the task given to the agent in a channel she is in.
      anaDm: ["workspace", "general", "secretAssigned"],
      // A task's conversation: that task, and the other tasks of the place it's tied to.
      teamTalk: ["workspace", "general", "team", "teamTalked"],
    };
    for (const [place, channelId] of Object.entries(places) as [keyof typeof places, string][]) {
      const actor = { type: "agent" as const, agentId: f.agent.id, channelId };
      const listed = new Set((await listIssues(f.db, actor, f.org.id)).map((i) => i.id));
      const opened = new Set<string>();
      for (const id of Object.values(ids)) {
        if (
          await getIssue(f.db, actor, f.org.id, { id }).then(
            () => true,
            () => false,
          )
        )
          opened.add(id);
      }
      const names = (set: Set<string>) =>
        (Object.keys(ids) as (keyof typeof ids)[]).filter((k) => set.has(ids[k])).sort();
      expect({ place, listed: names(listed) }).toEqual({ place, listed: [...expected[place]].sort() });
      expect({ place, opened: names(opened) }).toEqual({ place, opened: names(listed) });
    }
  }, 120_000);

  test("a list's queries don't grow with the tasks out of the agent's reach", async () => {
    f = await setup();
    const secret = await createChannel(f.db, f.owner.id, f.org.id, { name: "secret", visibility: "private" });
    const bia = await addMember(f.db, f.org.id, "member", "Bia");
    for (let n = 1; n <= 5; n++)
      await createIssue({ db: f.db, pubsub: f.pubsub }, person(f.owner.id), f.org.id, { title: `Open ${n}` });
    let number = 1000;
    /** `n` tasks of each kind the agent doesn't reach: a private channel's, the same given to it, Bia's given to it. */
    const outOfReach = async (n: number) => {
      const rows = Array.from({ length: n }, () => [
        { channelId: secret.id },
        { channelId: secret.id, assigned: true },
        { restricted: true, audienceUserIds: [bia.id], assigned: true },
      ]).flat();
      const made = await f.db
        .insert(schema.issues)
        .values(
          rows.map(({ assigned: _, ...r }) => ({
            orgId: f.org.id,
            number: number++,
            title: `Hidden ${number}`,
            status: "done" as const,
            createdByType: "person",
            createdById: f.owner.id,
            ...r,
          })),
        )
        .returning({ id: schema.issues.id });
      const assigned = made.filter((_, i) => rows[i]?.assigned);
      await f.db.insert(schema.issueAssignees).values(
        assigned.map((m) => ({
          orgId: f.org.id,
          issueId: m.id,
          assigneeType: "agent" as const,
          assigneeId: f.agent.id,
        })),
      );
    };
    const ctx = {
      db: f.db,
      orgId: f.org.id,
      agentId: f.agent.id,
      runId: crypto.randomUUID(),
      channelId: f.general.id,
      threadRootId: crypto.randomUUID(),
      triggerMessageId: crypto.randomUUID(),
    };
    const tool = (await createIssueToolSource(f.artifactDeps).tools(ctx)).find((t) => t.name === "list_issues");
    const cost = async () => {
      const { result, queries } = await countQueries(async () => tool?.execute({}, ctx));
      expect(result?.content).toContain("Open 5");
      expect(result?.content).not.toContain("Hidden");
      return queries;
    };
    await outOfReach(1);
    const few = await cost();
    await outOfReach(100);
    expect(await cost()).toBe(few);
  }, 120_000);
});
