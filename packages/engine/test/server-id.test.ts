import { afterEach, beforeEach, expect, test } from "bun:test";
import type { KeyWrapper, VoiceServiceConfig } from "@agenteschat/adapters";
import { type Database, schema } from "@agenteschat/db";
import { createTestDatabase } from "@agenteschat/db/testing";
import { createLocalKeyWrapper, createServerCalls, createServerIdentity, serverIdOf, telemetryState } from "../src";

/** A self-hosted server's id at agentes.chat's voice service, and when it asks whether it has calls. */

let db: Database;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
});
afterEach(() => close());

const wrapper = createLocalKeyWrapper("test-master-secret");
const identityWith = (w: KeyWrapper) => createServerIdentity(db, () => [w]);
const set = (values: Partial<typeof schema.instanceTelemetry.$inferInsert>) =>
  db.update(schema.instanceTelemetry).set(values);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The rhythm on a clock the test moves; `answer` is what the service says. */
function asking() {
  const t = { now: Date.parse("2026-12-29T12:00:00Z"), asked: [] as number[], warned: [] as string[] };
  const start = t.now;
  let answer: () => VoiceServiceConfig = () => ({ calls: "off", orgs: "all" });
  let read: VoiceServiceConfig = { calls: "off", orgs: [] };
  const make = () =>
    createServerCalls({
      db,
      identity: identityWith(wrapper),
      ask: async () => {
        t.asked.push((t.now - start) / MINUTE);
        return answer();
      },
      config: async () => read,
      log: { warn: (message, data) => void t.warned.push(`${message} ${JSON.stringify(data)}`) },
      now: () => new Date(t.now),
    });
  return {
    ...t,
    clock: t,
    make,
    says: (next: () => VoiceServiceConfig) => {
      answer = next;
    },
    /** What the switch says to whoever reads it. */
    reads: (next: VoiceServiceConfig) => {
      read = next;
    },
  };
}

test("the id is the first 16 bytes of the secret's SHA-256, as a UUID of version 8", () => {
  expect(serverIdOf(Buffer.alloc(32).toString("base64url"))).toBe("66687aad-f862-8d77-ac8f-c18b8e9f8e20");
});

test("two first looks at once show one id, which a restart keeps and the row holds sealed", async () => {
  // The second reads the empty column, then seals so slowly that the first has already answered.
  let sealing = () => {};
  const started = new Promise<void>((resolve) => {
    sealing = resolve;
  });
  let go = () => {};
  const held = new Promise<void>((resolve) => {
    go = resolve;
  });
  const slow = identityWith({
    ...wrapper,
    wrap: async (key, aad) => {
      sealing();
      await held;
      return wrapper.wrap(key, aad);
    },
  }).id();
  await started;
  const first = await identityWith(wrapper).id();
  go();
  expect(await slow).toBe(first);

  const proof = await identityWith(wrapper).proof();
  expect(proof).toMatchObject({ id: first, granted: false });
  expect(serverIdOf(proof?.secret ?? "")).toBe(first);
  expect((await telemetryState(db)).serverSecret).not.toContain(proof?.secret ?? "");
});

test("an emptied column or a secret that never opens gives another id, with nothing copied or granted yet", async () => {
  const identity = identityWith(wrapper);
  const first = await identity.id();
  await set({ callsGranted: true, callsAskedAt: new Date() });
  await set({ serverSecret: null });
  expect(await identity.proof()).toBeNull();
  const second = await identity.id();
  expect(second).not.toBe(first);
  expect(await telemetryState(db)).toMatchObject({ callsGranted: false, callsAskedAt: null });

  const elsewhere = identityWith(createLocalKeyWrapper("another-install-secret"));
  expect(await elsewhere.proof()).toBeNull();
  expect(await elsewhere.id()).not.toBe(second);
});

test("a key service that doesn't answer now is an error, never another id", async () => {
  const first = await identityWith(wrapper).id();
  const away = identityWith({
    ...wrapper,
    unwrap: async () => {
      throw new Error("the key service is away");
    },
  });
  await expect(away.id()).rejects.toThrow("away");
  await expect(away.proof()).rejects.toThrow("away");
  expect(await identityWith(wrapper).id()).toBe(first);
});

test("nothing is asked until the id is copied: not by a look at it, not by the minute's turn", async () => {
  const f = asking();
  const calls = f.make();
  await calls.askWhenDue();
  expect(await calls.view()).toMatchObject({ waiting: false });
  expect(await calls.check()).toMatchObject({ waiting: false });
  f.clock.now += DAY;
  await calls.askWhenDue();
  expect(f.asked).toEqual([]);
});

test("copied: asked at once, each minute for an hour, every 15 minutes after, nothing past 7 days; a copy starts again", async () => {
  const f = asking();
  const calls = f.make();
  expect(await calls.copied()).toMatchObject({ waiting: true });
  expect(f.asked).toEqual([0]);
  // Turns come a little less than a minute apart too.
  const turns = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) {
      f.clock.now += MINUTE - 5;
      await calls.askWhenDue();
      f.clock.now += 5;
    }
  };
  await turns(180);
  expect(f.asked.map(Math.round)).toEqual([
    ...Array.from({ length: 61 }, (_, minute) => minute),
    ...[75, 90, 105, 120, 135, 150, 165, 180],
  ]);

  f.clock.now += 7 * DAY - 3 * HOUR - 15 * MINUTE;
  await calls.askWhenDue();
  expect(f.asked).toHaveLength(70);
  f.clock.now += 20 * MINUTE;
  await calls.askWhenDue();
  expect(await calls.check()).toMatchObject({ waiting: false });
  expect(f.asked).toHaveLength(70);

  expect(await calls.copied()).toMatchObject({ waiting: true });
  await turns(2);
  expect(f.asked).toHaveLength(73);
});

test("past the first hour two processes that take turns keep the one rhythm", async () => {
  const f = asking();
  const both = [f.make(), f.make()] as const;
  await both[0].copied();
  for (let minute = 1; minute <= 120; minute++) {
    f.clock.now += MINUTE;
    await both[minute % 2 === 0 ? 0 : 1].askWhenDue();
  }
  expect(f.asked.filter((minute) => minute > 60)).toEqual([75, 90, 105, 120]);
});

test("the open page asks at once; presses in a row are one question; a restart costs one more", async () => {
  const f = asking();
  const calls = f.make();
  await Promise.all([calls.copied(), calls.copied(), calls.check()]);
  expect(f.asked).toHaveLength(1);
  f.clock.now += 15_000;
  await calls.check();
  expect(f.asked).toHaveLength(2);
  await calls.askWhenDue();
  expect(f.asked).toHaveLength(2);
  await f.make().askWhenDue();
  expect(f.asked).toHaveLength(3);
});

test("a yes is kept and ends the asking, a copy after it too", async () => {
  const f = asking();
  const calls = f.make();
  f.says(() => ({ calls: "on", orgs: "all" }));
  expect(await calls.copied()).toMatchObject({ waiting: false });
  expect((await telemetryState(db)).callsGranted).toBe(true);
  f.clock.now += HOUR;
  await calls.askWhenDue();
  await calls.copied();
  await calls.check();
  expect(f.asked).toHaveLength(1);
});

test("too old for calls is a yes too: it ends the asking, and the view says so as long as the switch does", async () => {
  const f = asking();
  const calls = f.make();
  f.says(() => ({ calls: "off", orgs: "all", outdated: true }));
  f.reads({ calls: "off", orgs: "all", outdated: true });
  expect(await calls.copied()).toMatchObject({ waiting: false, outdated: true });
  expect((await telemetryState(db)).callsGranted).toBe(true);
  f.clock.now += HOUR;
  await calls.askWhenDue();
  expect(f.asked).toHaveLength(1);
  f.reads({ calls: "on", orgs: "all", outdated: false });
  expect(await calls.view()).toMatchObject({ waiting: false, outdated: false });
});

test("a question that fails is a line in the log, with no id in it, and waits for the next turn", async () => {
  const f = asking();
  const calls = f.make();
  f.says(() => {
    throw new Error("voice service GET /v1/config: 429");
  });
  const { id, waiting } = await calls.copied();
  expect(waiting).toBe(true);
  expect(f.asked).toHaveLength(1);
  expect(f.warned).toHaveLength(1);
  expect(f.warned[0]).toContain("429");
  expect(f.warned[0]).not.toContain(id);
  f.clock.now += MINUTE;
  await calls.askWhenDue();
  expect(f.asked).toHaveLength(2);
});
