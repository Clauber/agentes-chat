import { afterEach, beforeEach, expect, test } from "bun:test";
import { createFakeVoiceService, type FakeVoiceService } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  addChannelMember,
  applyVoiceEvents,
  blockPerson,
  type CallsEngine,
  type CarSnapshot,
  carSnapshotOf,
  createChannel,
  createOrganization,
  forgetVoiceConfig,
  openDm,
  postPersonMessage,
  setMyStatus,
  startOrJoinCall,
} from "../src";
import { addMember, everyoneWithout, type Fixture, setup } from "./fixtures";

/** Who can be called from a car (ADR 0356): what CarPlay's screen lists. */

let f: Fixture;
let voice: FakeVoiceService;
let calls: CallsEngine;

beforeEach(async () => {
  forgetVoiceConfig();
  f = await setup({ rightHand: true });
  voice = createFakeVoiceService({ ownAiOrgs: [] });
  calls = {
    db: f.db,
    pubsub: f.pubsub,
    voice,
    gateway: f.gateway,
    replyModel: async () => f.agent.model,
    recapModel: async () => f.agent.model,
  };
});
afterEach(() => f.close());

const car = (userId = f.owner.id, online: string[] = []) =>
  carSnapshotOf(f.db, calls, userId, "pt-BR", { online: async () => online });
const names = (rows: CarSnapshot["agents"]) => rows.map((r) => r.name);
const arrive = (callId: string, userId: string) =>
  applyVoiceEvents(calls, [
    {
      id: crypto.randomUUID(),
      type: "participant",
      callId,
      identity: `u:${userId}`,
      joined: true,
      at: `${new Date().toISOString().slice(0, 19)}Z`,
    },
  ]);

test("whoever they talked to last comes first, by what they do or how they are, and never by what was said", async () => {
  const bia = await addMember(f.db, f.org.id, "member", "Bia Prado");
  const caio = await addMember(f.db, f.org.id, "member", "Caio");
  const lia = await addMember(f.db, f.org.id, "member", "Lia");
  await setMyStatus({ db: f.db }, bia.id, f.org.id, { status: { text: "Em reunião", emoji: "🗓️" } });
  const dm = await openDm(f.db, f.owner.id, f.org.id, { userId: caio.id }, { pubsub: f.pubsub });
  await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, dm.id, { body: "a senha é 1234" });

  const seen = await car(f.owner.id, [caio.id]);
  expect(seen.available).toBe(true);
  expect(seen.people.map((r) => [r.name, r.line, r.channelId])).toEqual([
    ["Caio", "Online", dm.id],
    ["Bia Prado", "Em reunião", null],
    ["Lia", "", null],
  ]);
  expect(seen.people.every((r) => r.whoId === r.id && r.kind === "person")).toBe(true);
  expect(seen.people.some((r) => r.id === lia.id)).toBe(true);
  expect(JSON.stringify(seen)).not.toContain("1234");
  // An agent nobody talked to yet is called all the same: it says what it is.
  const dev = seen.agents.find((r) => r.id === f.agent.id);
  expect(dev).toMatchObject({ kind: "agent", name: "Dev", line: f.agent.role, channelId: null, photo: null });
  expect(dev?.look).toEqual({ color: expect.any(String), eyes: expect.any(String), accessory: expect.any(String) });
});

test("a call going on: a channel's is listed by itself, a direct one puts whoever it is with first", async () => {
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  const caio = await addMember(f.db, f.org.id, "member", "Caio");
  await openDm(f.db, f.owner.id, f.org.id, { userId: caio.id }, { pubsub: f.pubsub });
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
  const room = await startOrJoinCall(calls, bia.id, f.org.id, f.general.id);
  await arrive(room.call.id, bia.id);
  const dm = await openDm(f.db, bia.id, f.org.id, { userId: f.owner.id }, { pubsub: f.pubsub });
  await startOrJoinCall(calls, bia.id, f.org.id, dm.id);

  const seen = await car();
  expect(seen.live).toMatchObject([
    { kind: "call", id: room.call.id, name: "#general", line: "1 na chamada", channelId: f.general.id, whoId: null },
  ]);
  expect(seen.people[0]).toMatchObject({ name: "Bia", line: "Em chamada", channelId: dm.id });
  // A channel they aren't in is nobody's business in their car.
  const secret = await createChannel(f.db, bia.id, f.org.id, { name: "folha", visibility: "private" });
  await startOrJoinCall(calls, bia.id, f.org.id, secret.id);
  expect((await car()).live.map((r) => r.name)).toEqual(["#general"]);
});

test("only who would be called: not who blocked them or they blocked, nor an agent their roles don't talk to alone", async () => {
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  const caio = await addMember(f.db, f.org.id, "member", "Caio");
  const lia = await addMember(f.db, f.org.id, "member", "Lia");
  await blockPerson(f.db, f.org.id, bia.id, caio.id);
  await blockPerson(f.db, f.org.id, lia.id, bia.id);
  expect(names((await car(bia.id)).people)).toEqual([f.owner.name]);

  expect(names((await car(bia.id)).agents)).toContain("Dev");
  await everyoneWithout(f.db, f.org.id, "dm_agents");
  const left = names((await car(bia.id)).agents);
  expect(left).not.toContain("Dev");
  expect(left).toHaveLength(1);
});

test("where calls are off, or on a server without them, nobody is listed and the car can say so", async () => {
  const off = { v: 1 as const, available: false, live: [], agents: [], people: [] };
  expect(await carSnapshotOf(f.db, null, f.owner.id, "en")).toEqual(off);
  forgetVoiceConfig();
  calls = { ...calls, voice: createFakeVoiceService({ calls: "off" }) };
  expect(await car()).toEqual(off);
});

test("with several workspaces each line says which, somebody in two is there once, and one with no calls is left out", async () => {
  const bia = await addMember(f.db, f.org.id, "member", "Bia");
  const { organization: other } = await createOrganization(f.db, f.owner.id, { name: "Beta" });
  await f.db.insert(schema.organizationMembers).values({ orgId: other.id, userId: bia.id, role: "member" });
  const dm = await openDm(f.db, f.owner.id, other.id, { userId: bia.id }, { pubsub: f.pubsub });

  const both = await car(f.owner.id, [bia.id]);
  expect(both.people.map((r) => [r.name, r.line, r.orgId, r.orgName, r.channelId])).toEqual([
    ["Bia", "Online · Beta", other.id, "Beta", dm.id],
  ]);
  expect(both.agents.find((r) => r.id === f.agent.id)?.line).toBe(`${f.agent.role} · ${f.org.name}`);

  forgetVoiceConfig();
  calls = { ...calls, voice: createFakeVoiceService({ orgs: [f.org.id], ownAiOrgs: [] }) };
  const one = await car(f.owner.id, [bia.id]);
  expect(one.people.map((r) => [r.line, r.orgId])).toEqual([["Online", f.org.id]]);
  await f.db.update(schema.users).set({ deletionDueAt: new Date() }).where(eq(schema.users.id, f.owner.id));
  expect((await car()).people).toEqual([]);
});
