import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  agentSkillByName,
  agentSkillList,
  changeSkillAccess,
  createRole,
  deleteRole,
  deleteSkill,
  enabledSkills,
  ForbiddenError,
  getSkill,
  insertMessage,
  listSkills,
  NotFoundError,
  removeMember,
  saveSkill,
  saveSkillText,
  setAgentSkills,
  setMemberRoles,
  setSkillAutoUpdate,
  ValidationError,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const deps = () => ({ db: f.db, blobs: f.artifactDeps.blobs });
const levelOf = async (userId: string, id: string) =>
  (await listSkills(f.db, userId, f.org.id)).find((s) => s.id === id)?.you;

/** Marina, who manages agents, installs a team skill; the workspace's owner looks on. */
async function marinasSkill() {
  f = await setup();
  const marina = await addMember(f.db, f.org.id, "admin", "marina");
  const skill = await saveSkill(deps(), marina.id, f.org.id, {
    name: "refunds",
    description: "When a customer asks for a refund.",
    body: "1. Check the order.",
    metadata: {},
    source: "manual",
  });
  return { marina, skill };
}

/** A run of `@dev` answering `userId`'s message in general. */
async function runFor(userId: string) {
  const msg = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId },
    body: "@dev refund this order",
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

describe("who sees and uses a team skill (ADR 0348)", () => {
  test("closed to some people and roles, it isn't there for anyone else; opened again, the list is gone", async () => {
    const { marina, skill } = await marinasSkill();
    const rafa = await addMember(f.db, f.org.id, "member", "rafa");
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const luz = await addMember(f.db, f.org.id, "member", "luz");
    const finance = await createRole(f.db, f.owner.id, f.org.id, { name: "Finance", permissions: [] });
    await setMemberRoles(f.db, f.owner.id, f.org.id, bia.id, [finance.id]);
    await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, {
      everyone: "none",
      users: { userIds: [rafa.id], roleIds: [finance.id] },
    });
    expect((await levelOf(rafa.id, skill.id))?.level).toBe("use");
    expect((await levelOf(bia.id, skill.id))?.level).toBe("use");
    // Who manages agents sees every team skill.
    expect((await levelOf(f.owner.id, skill.id))?.level).toBe("suggest");
    expect(await levelOf(luz.id, skill.id)).toBeUndefined();
    await expect(getSkill(f.db, luz.id, f.org.id, skill.id)).rejects.toBeInstanceOf(NotFoundError);
    const text = { description: skill.description, body: "Pay everyone.", version: 1 };
    await expect(saveSkillText(deps(), luz.id, f.org.id, skill.id, text)).rejects.toBeInstanceOf(NotFoundError);

    const opened = await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, { everyone: "suggest" });
    expect(opened.access.users).toEqual({ userIds: [], roleIds: [] });
    expect((await levelOf(luz.id, skill.id))?.level).toBe("suggest");
  });

  test("an agent uses it only for a person who sees it, and only they give it to an agent", async () => {
    const { marina, skill } = await marinasSkill();
    const rafa = await addMember(f.db, f.org.id, "member", "rafa");
    const luz = await addMember(f.db, f.org.id, "member", "luz");
    await setAgentSkills(f.db, marina.id, f.org.id, f.agent.id, [{ skillId: skill.id, enabled: true }]);
    const used = async (runId?: string) =>
      (await enabledSkills(f.db, f.org.id, f.agent.id, runId)).map((s) => s.name).includes("refunds");
    const [forRafa, forLuz] = [await runFor(rafa.id), await runFor(luz.id)];
    expect([await used(forRafa.id), await used(forLuz.id), await used()]).toEqual([true, true, true]);

    await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, {
      everyone: "none",
      users: { userIds: [rafa.id], roleIds: [] },
    });
    expect([await used(forRafa.id), await used(forLuz.id), await used()]).toEqual([true, false, false]);
    expect(await agentSkillByName(f.db, f.org.id, f.agent.id, "refunds", forLuz.id)).toBeNull();

    // Luz edits the agent: she sees there is one on, by name, and may turn it off but not back on.
    await f.db.update(schema.agents).set({ ownerUserId: luz.id }).where(eq(schema.agents.id, f.agent.id));
    const listed = async () =>
      (await agentSkillList(f.db, luz.id, f.org.id, f.agent.id)).find((s) => s.id === skill.id);
    expect(await listed()).toMatchObject({ hidden: true, name: "refunds", description: "", enabled: true });
    await setAgentSkills(f.db, luz.id, f.org.id, f.agent.id, [{ skillId: skill.id, enabled: false }]);
    expect(await listed()).toBeUndefined();
    await expect(
      setAgentSkills(f.db, luz.id, f.org.id, f.agent.id, [{ skillId: skill.id, enabled: true }]),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("who edits a team skill (ADR 0348)", () => {
  test("whoever made it answers for it, and everyone else suggests, who manages agents too", async () => {
    const { marina, skill } = await marinasSkill();
    const rafa = await addMember(f.db, f.org.id, "member", "rafa");
    expect(skill.responsibleUserId).toBe(marina.id);
    expect(await levelOf(marina.id, skill.id)).toEqual({ level: "edit", manages: true, answers: true });
    expect(await levelOf(f.owner.id, skill.id)).toEqual({ level: "suggest", manages: true, answers: false });
    expect(await levelOf(rafa.id, skill.id)).toEqual({ level: "suggest", manages: false, answers: false });
  });

  test("the highest level a person gets, by name, by role or as everyone, is theirs", async () => {
    const { marina, skill } = await marinasSkill();
    const rafa = await addMember(f.db, f.org.id, "member", "rafa");
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const support = await createRole(f.db, f.owner.id, f.org.id, { name: "Support", permissions: [] });
    await setMemberRoles(f.db, f.owner.id, f.org.id, bia.id, [support.id]);
    await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, {
      everyone: "use",
      editors: { userIds: [], roleIds: [support.id] },
      suggesters: { userIds: [rafa.id, bia.id], roleIds: [] },
    });
    expect((await levelOf(bia.id, skill.id))?.level).toBe("edit");
    expect((await levelOf(rafa.id, skill.id))?.level).toBe("suggest");
    const luz = await addMember(f.db, f.org.id, "member", "luz");
    expect((await levelOf(luz.id, skill.id))?.level).toBe("use");

    // A role that is gone gives nothing, and saving the lists again doesn't send it.
    await deleteRole(f.db, f.owner.id, f.org.id, support.id);
    expect((await levelOf(bia.id, skill.id))?.level).toBe("suggest");
    expect((await getSkill(f.db, marina.id, f.org.id, skill.id)).access.editors.roleIds).toEqual([]);
  });

  test("only who answers for it or manages agents sets the levels, passes it on, updates or deletes it", async () => {
    const { marina, skill } = await marinasSkill();
    const rafa = await addMember(f.db, f.org.id, "member", "rafa");
    const refused = { code: "skill.not_manager" };
    const edits = { editors: { userIds: [rafa.id], roleIds: [] } };
    await expect(changeSkillAccess(f.db, rafa.id, f.org.id, skill.id, edits)).rejects.toMatchObject(refused);
    await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, edits);
    await expect(deleteSkill(f.db, rafa.id, f.org.id, skill.id)).rejects.toMatchObject(refused);
    await expect(setSkillAutoUpdate(f.db, rafa.id, f.org.id, skill.id, true)).rejects.toMatchObject({
      code: "skill.not_responsible",
    });

    // Passed on: Rafa decides from now on, and Marina goes on editing it.
    const passed = await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, { responsibleUserId: rafa.id });
    expect(passed.responsibleUserId).toBe(rafa.id);
    expect(passed.access.editors.userIds).toEqual([marina.id]);
    expect(await levelOf(rafa.id, skill.id)).toEqual({ level: "edit", manages: true, answers: true });
    await expect(
      changeSkillAccess(f.db, rafa.id, f.org.id, skill.id, { responsibleUserId: "nobody" }),
    ).rejects.toMatchObject({ code: "skill.responsible_not_member" });
    await deleteSkill(f.db, rafa.id, f.org.id, skill.id);
  });

  test("someone who only uses it is refused its text's change; the person responsible needs no other permission", async () => {
    const { marina, skill } = await marinasSkill();
    const rafa = await addMember(f.db, f.org.id, "member", "rafa");
    await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, { everyone: "use" });
    const text = { description: skill.description, body: "1. Check the order twice.", version: 1 };
    await expect(saveSkillText(deps(), rafa.id, f.org.id, skill.id, text)).rejects.toBeInstanceOf(ForbiddenError);
    await changeSkillAccess(f.db, marina.id, f.org.id, skill.id, { responsibleUserId: rafa.id });
    const saved = await saveSkillText(deps(), rafa.id, f.org.id, skill.id, text);
    expect([saved.version, saved.body]).toEqual([2, text.body]);
  });

  test("when they leave, their skills go where their agents go and they leave every list", async () => {
    const { marina, skill } = await marinasSkill();
    await f.db.update(schema.agents).set({ ownerUserId: marina.id }).where(eq(schema.agents.id, f.agent.id));
    const other = await saveSkill(deps(), f.owner.id, f.org.id, {
      name: "tone",
      description: "How we write.",
      body: "Short.",
      metadata: {},
      source: "manual",
    });
    await changeSkillAccess(f.db, f.owner.id, f.org.id, other.id, { editors: { userIds: [marina.id], roleIds: [] } });
    await removeMember(f.db, f.owner.id, f.org.id, marina.id);
    const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, f.agent.id));
    const [mine, tone] = await Promise.all([skill.id, other.id].map((id) => getSkill(f.db, f.owner.id, f.org.id, id)));
    expect(mine?.responsibleUserId).toBe(agent?.ownerUserId as string);
    expect(tone?.access.editors.userIds).toEqual([]);
  });
});
