import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { addChannelMember, type HomeTeam, homeTeam, notify, postPersonMessage } from "../src";
import { enableSvgRasterizer } from "../src/live/svg-raster";
import { addMember, type Fixture, setup } from "./fixtures";

/** What a phone's Home Screen widget reads of the person's agents (ADR 0307, addendum of 2026-12-30). */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const { agentRuns, agents } = schema;

/** The owner asks @dev in #general, and its run is at work at `now`. */
async function ownerAsksDev(now = new Date()) {
  const asked = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: "@dev olha os bugs",
  });
  await f.db
    .update(agentRuns)
    .set({ status: "running", startedAt: new Date(now.getTime() - 2 * 60_000), heartbeatAt: now })
    .where(eq(agentRuns.triggerMessageId, asked.id));
}

const read = (userId: string, options: Partial<Parameters<typeof homeTeam>[2]> = {}) =>
  homeTeam(f.db, userId, {
    locale: "pt-BR",
    timeZone: "America/Sao_Paulo",
    width: 364,
    height: 170,
    ...options,
  });

test("an agent at work is told, and one the person can't talk to neither told nor drawn", async () => {
  f = await setup();
  const colleague = await addMember(f.db, f.org.id, "member", "bia");
  await ownerAsksDev();
  expect((await read(f.owner.id)).moments[0]).toMatchObject({ title: "Dev trabalhando", lines: 1 });
  expect((await read(colleague.id)).moments[0]?.title).toBe("Dev trabalhando");
  await f.db.update(agents).set({ audienceMode: "owner", ownerUserId: f.owner.id }).where(eq(agents.id, f.agent.id));
  const hidden = await read(colleague.id);
  expect(hidden.moments[0]?.title).toBe("Seu time");
  expect(Object.values(hidden.scenes).flatMap((scene) => scene.faces)).toEqual([]);
  expect((await read(f.owner.id)).moments[0]?.title).toBe("Dev trabalhando");
});

test("work is told as finished once it ended, and only to who reads where it was done", async () => {
  f = await setup();
  const [colleague, outsider] = [
    await addMember(f.db, f.org.id, "member", "bia"),
    await addMember(f.db, f.org.id, "member", "caio"),
  ];
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: colleague.id });
  const line = async (userId: string) => (await read(userId)).moments[0]?.line;
  await ownerAsksDev();
  await f.db.update(agentRuns).set({ status: "waiting_approval" });
  expect(await line(colleague.id)).toBe("Toque para ver como estão");
  await f.db.update(agentRuns).set({ status: "done", finishedAt: new Date() });
  expect(await line(colleague.id)).toMatch(/^Dev terminou às \d\d:\d\d$/);
  expect(await line(outsider.id)).toBe("Toque para ver como estão");
});

test("an agent the person can't talk to may still ask them something", async () => {
  f = await setup();
  const colleague = await addMember(f.db, f.org.id, "member", "bia");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: colleague.id });
  await f.db.update(agents).set({ audienceMode: "owner", ownerUserId: f.owner.id }).where(eq(agents.id, f.agent.id));
  await notify(
    { db: f.db, pubsub: f.pubsub },
    {
      orgId: f.org.id,
      userIds: [colleague.id],
      kind: "agent_question",
      groupKey: "agent_question:q1",
      waiting: true,
      actor: { type: "agent", id: f.agent.id },
      source: { channelId: f.general.id, label: "general", questionId: "q1" },
      latest: { text: "Qual ambiente?" },
    },
  );
  const asked = await read(colleague.id);
  expect(asked.moments[0]).toMatchObject({ title: "Dev espera você", line: "Qual ambiente?" });
  expect(asked.scenes[asked.moments[0]?.scene ?? ""]?.faces).toHaveLength(1);
});

test("a phone that keeps the pictures gets only the ones it lacks", async () => {
  f = await setup();
  await enableSvgRasterizer();
  await ownerAsksDev();
  const pictures = (t: HomeTeam) => [...Object.keys(t.scenes), ...Object.keys(t.faces)];
  const first = await read(f.owner.id);
  const drawn = new Set(first.moments.map((m) => m.scene));
  expect(new Set(Object.keys(first.scenes))).toEqual(drawn);
  const placed = Object.values(first.scenes).flatMap((s) => s.faces.map((face) => face.face));
  expect(placed.length).toBeGreaterThan(0);
  expect(new Set(Object.keys(first.faces))).toEqual(new Set(placed));

  const [lost = "", ...kept] = pictures(first);
  const again = await read(f.owner.id, { have: new Set(kept) });
  expect(again.moments.every((m) => drawn.has(m.scene))).toBe(true);
  expect(pictures(again)).toEqual([lost]);
});

test("where the system draws widgets in one colour, the same agents are under light words at noon too", async () => {
  f = await setup();
  const noon = new Date("2026-12-30T15:00:00Z");
  await ownerAsksDev(noon);
  const team = await read(f.owner.id, { night: true, now: noon });
  const over = team.moments.map((m) => team.scenes[m.night ?? m.scene]);
  expect(over.map((scene) => scene?.ink)).toEqual(team.moments.map(() => "#ffffff"));
  const [first] = team.moments;
  const placed = (scene?: string) => team.scenes[scene ?? ""]?.faces.map(({ x, y }) => ({ x, y }));
  expect(placed(first?.scene)).toHaveLength(1);
  expect(placed(first?.night)).toEqual(placed(first?.scene));
  expect((await read(f.owner.id, { now: noon })).moments.some((m) => m.night)).toBe(false);
});
