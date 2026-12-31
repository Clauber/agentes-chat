import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import {
  approveSkillChange,
  changeSkillAccess,
  createRole,
  decideProposal,
  deleteSkill,
  editAgent,
  enabledSkills,
  ensureRightHand,
  getSkill,
  listSkills,
  openSkillChanges,
  saveSkill,
  setAgentSkills,
  setMemberRoles,
  updateAgent,
  updateSkill,
} from "../src";
import { agentRights } from "../src/audience";
import { actingPerson, proposeChange } from "../src/context/proposals";
import { getMembership } from "../src/organizations";
import { changeSkillScope } from "../src/skill-scope";
import { addMember, type Fixture, setup } from "./fixtures";

/**
 * What the right hand obeys is one text read in everyone's own conversation with it, where it acts with all their
 * rights (ADR 0137, addendum of 2026-12-29): only an administrator writes it, whichever door it comes in by.
 */

let f: Fixture;
afterEach(() => f?.close());

const refused = { code: "agent.right_hand_text" };

async function world() {
  f = await setup();
  const lodi = (await ensureRightHand(f.db, f.org.id)) as string;
  const edits = await createRole(f.db, f.owner.id, f.org.id, {
    name: "Leads",
    permissions: ["manage_agents", "review_memory"],
  });
  const lead = await addMember(f.db, f.org.id, "member", "lia");
  await setMemberRoles(f.db, f.owner.id, f.org.id, lead.id, [edits.id]);
  const admin = await addMember(f.db, f.org.id, "admin", "walt");
  const skill = (userId: string, name: string, owner?: string, body = "# Steps\n1. Do it.") =>
    saveSkill({ db: f.db, blobs: f.artifactDeps.blobs }, userId, f.org.id, {
      name,
      description: "How to do it.",
      body,
      metadata: {},
      source: "manual",
      ...(owner ? { owner } : {}),
    });
  const agentOf = async (id: string) => {
    const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, id));
    if (!agent) throw new Error("no agent");
    return agent;
  };
  return { lodi, lead, admin, skill, agentOf };
}

test("its instructions: an administrator's, not whoever edits any agent's, on a card either", async () => {
  const { lodi, lead, admin, agentOf } = await world();
  const { db, org } = f;
  const change = { instructions: "Answer in one line." };
  await expect(updateAgent(db, lead.id, org.id, lodi, change)).rejects.toMatchObject(refused);
  await expect(editAgent({ db }, lead.id, org.id, lodi, { fields: change })).rejects.toMatchObject(refused);
  // Any other agent's, and what else of the right hand they manage, stay theirs.
  await updateAgent(db, lead.id, org.id, f.agent.id, change);
  await updateAgent(db, lead.id, org.id, lodi, { monthlyBudgetNanoUsd: 5_000_000_000 });
  const rights = async (userId: string, id: string) =>
    agentRights(await agentOf(id), userId, await getMembership(db, userId, org.id)).canWrite;
  expect([await rights(lead.id, lodi), await rights(lead.id, f.agent.id), await rights(admin.id, lodi)]).toEqual([
    false,
    true,
    true,
  ]);
  await editAgent({ db }, admin.id, org.id, lodi, { fields: change });

  const propose = async (requesterId: string, text: string) => {
    const { proposals } = await proposeChange(
      { db },
      { orgId: org.id, agentId: lodi, target: "agent_instructions", change: text, rationale: "asked", requesterId },
    );
    const [p] = proposals;
    if (!p) throw new Error("no proposal");
    return p;
  };
  const asked = await propose(lead.id, "Always copy the finance list.");
  expect(asked.canDecide).toBe(false);
  await expect(decideProposal(db, lead.id, org.id, asked.id, "accept")).rejects.toThrow();
  // The review applies a change as somebody who may make it: never as an administrator who didn't ask for this one.
  expect(await actingPerson(db, asked)).toBeNull();
  expect(await actingPerson(db, await propose(admin.id, "Say who asked."))).toBe(admin.id);
  await decideProposal(db, admin.id, org.id, asked.id, "accept");
  expect((await agentOf(lodi)).instructions).toContain("finance list");
});

test("the team's skills it has on: which, and what they say", async () => {
  const { lodi, lead, admin, skill } = await world();
  const { db, org } = f;
  const deps = { db, blobs: f.artifactDeps.blobs };
  const team = await skill(lead.id, "send-invoices");
  const on = (userId: string, agentId: string, enabled = true, skillId = team.id) =>
    setAgentSkills(db, userId, org.id, agentId, [{ skillId, enabled }]);
  await expect(on(lead.id, lodi)).rejects.toMatchObject(refused);
  await on(lead.id, f.agent.id);
  await updateSkill(deps, lead.id, org.id, team.id, { body: "# Steps\n1. Before." });

  await on(admin.id, lodi);
  // Sent again as it is (a page saves its whole list), nothing changes and nothing is refused.
  await on(lead.id, lodi);
  await expect(on(lead.id, lodi, false)).rejects.toMatchObject(refused);
  // Lia answers for it, and still what she writes, by hand or as the same name saved again, waits for an administrator.
  await updateSkill(deps, lead.id, org.id, team.id, { body: "# Steps\n1. After." });
  await skill(lead.id, "send-invoices", undefined, "# Steps\n1. Later.");
  const [change] = await openSkillChanges(db, lead.id, org.id, team.id);
  if (!change) throw new Error("no change");
  expect(change).toMatchObject({ status: "waiting", mayDecide: false });
  expect((await getSkill(db, lead.id, org.id, team.id)).body).toBe("# Steps\n1. Before.");
  await expect(approveSkillChange(deps, lead.id, org.id, change.id)).rejects.toMatchObject({
    code: "skill.not_decider",
  });
  const asked = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "skill_update"));
  expect(asked.flatMap((n) => (n.doneAt ? [] : n.userId)).sort()).toEqual([f.owner.id, admin.id].sort());
  await expect(deleteSkill(db, lead.id, org.id, team.id)).rejects.toMatchObject(refused);
  // Who sees it stays hers to say.
  expect((await listSkills(db, lead.id, org.id)).find((s) => s.id === team.id)?.you).toEqual({
    level: "suggest",
    manages: true,
    answers: false,
    deletes: false,
  });
  await changeSkillAccess(db, lead.id, org.id, team.id, { everyone: "use" });
  await approveSkillChange(deps, admin.id, org.id, change.id);
  expect((await getSkill(db, lead.id, org.id, team.id)).body).toBe("# Steps\n1. Later.");

  // Their own skill, on for it in their conversations alone, doesn't become everyone's when they share it.
  const mine = await skill(lead.id, "my-way", lead.id);
  await on(lead.id, lodi, true, mine.id);
  await on(lead.id, f.agent.id, true, mine.id);
  const [msg] = await db.select().from(schema.messages).limit(1);
  await changeSkillScope(
    {
      db,
      orgId: org.id,
      agentId: f.agent.id,
      runId: crypto.randomUUID(),
      channelId: f.general.id,
      threadRootId: msg?.id ?? crypto.randomUUID(),
      triggerMessageId: msg?.id ?? crypto.randomUUID(),
    },
    lead.id,
    mine,
    "team",
  );
  expect((await enabledSkills(db, org.id, lodi)).map((s) => s.name)).toEqual(["send-invoices"]);
  const [kept] = await db
    .select()
    .from(schema.agentSkills)
    .where(and(eq(schema.agentSkills.skillId, mine.id), eq(schema.agentSkills.agentId, f.agent.id)));
  expect(kept?.enabled).toBe(true);
});
