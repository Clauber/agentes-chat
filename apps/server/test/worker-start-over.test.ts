import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { createMemoryPubSub } from "@agenteschat/adapters";
import type { Database } from "@agenteschat/db";
import { createTestDatabase } from "@agenteschat/db/testing";
import { MEMORY_HELD_STEPS, type PumpTune, recordProcessVitals } from "@agenteschat/engine";
import { createLogger } from "../src/logger";
import { startsOver, startWorkers, WORKER_INTERVALS_MS } from "../src/workers";

let db: Database;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
});
afterEach(() => close());

const MINUTE = 60_000;
const GIB = 1024 ** 3;
const at = (time: string) => new Date(`2026-03-01T${time}:00Z`);
const tune = (memory: number, waitMs = 0): PumpTune => ({
  quick: 12,
  long: 36,
  waits: { quick: 0, long: waitMs, background: 0 },
  longRunning: 30,
  memory,
  resized: false,
  braked: [],
  slow: [],
});
const seen = (id: string, startedAt: Date, seenAt: Date, role = "worker") =>
  recordProcessVitals(
    db,
    { id, role, version: "1", startedAt, seenAt, rssBytes: 1, heapUsedBytes: 1, heapTotalBytes: 1 },
    seenAt,
  );
/** A worker up for hours, warm at a quarter of its memory. */
async function grownWorker() {
  const over = startsOver(db, 8 * GIB);
  await over(tune(0.25), 11 * MINUTE, at("06:20"));
  return async (memory: number, now: Date, waitMs = 0) => {
    for (let i = 0; i < MEMORY_HELD_STEPS; i++) if (await over(tune(memory, waitMs), 600 * MINUTE, now)) return true;
    return false;
  };
}

test("two workers that grew alike start over before they brake, one at a time, the other up", async () => {
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
  const [first, second] = [await grownWorker(), await grownWorker()];
  const both = async (now: Date) => {
    await seen(a, at("06:00"), now);
    await seen(b, at("06:00"), now);
  };
  await both(at("16:20"));
  expect(await first(0.65, at("16:20"))).toBe(false);
  // No turn is taken while runs wait, nor around the top of an hour.
  expect(await first(0.72, at("16:20"), 5_000)).toBe(false);
  await both(at("17:02"));
  expect(await first(0.9, at("17:02"))).toBe(false);

  await both(at("17:20"));
  expect(await first(0.72, at("17:20"))).toBe(true);
  // The other's turn comes once the first has been back a while.
  expect(await second(0.78, at("17:20"))).toBe(false);
  await seen(crypto.randomUUID(), at("17:21"), at("17:31"));
  await seen(b, at("06:00"), at("17:31"));
  expect(await second(0.78, at("17:31"))).toBe(false);
  await seen(b, at("06:00"), at("17:32"));
  expect(await second(0.78, at("17:32"), 5_000)).toBe(true);
});

test("a worker beside one that stopped writing its vitals waits: nothing would take the runs", async () => {
  const worker = await grownWorker();
  const [own, gone] = [crypto.randomUUID(), crypto.randomUUID()];
  await seen(own, at("06:00"), at("16:20"));
  await seen(gone, at("06:00"), at("16:18"));
  expect(await worker(0.78, at("16:20"))).toBe(false);
  await seen(gone, at("06:00"), at("16:20"));
  expect(await worker(0.78, at("16:20"))).toBe(true);
});

test("the looks at the slots stop the process that grew, once", async () => {
  const everyMs = WORKER_INTERVALS_MS.outboxTune;
  const usage = process.memoryUsage();
  let rss = 2 * GIB;
  const spies = [
    spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests")),
    spyOn(process, "uptime").mockReturnValue(36_000),
    spyOn(process, "memoryUsage").mockImplementation((() => ({ ...usage, rss })) as typeof process.memoryUsage),
  ];
  setSystemTime(at("16:20"));
  Object.assign(WORKER_INTERVALS_MS, { outboxTune: 20 });
  for (const id of [crypto.randomUUID(), crypto.randomUUID()]) await seen(id, at("06:00"), at("16:20"));
  let stops = 0;
  const workers = startWorkers({
    db,
    handlers: {},
    pubsub: createMemoryPubSub(),
    outbox: { maxInFlight: 8, quickSlots: 2, memoryBytes: 8 * GIB },
    startOver: () => stops++,
    log: createLogger("error"),
  });
  try {
    await Bun.sleep(300);
    expect(stops).toBe(0);
    rss = 6.2 * GIB;
    for (let n = 0; n < 100 && stops === 0; n++) await Bun.sleep(50);
    await Bun.sleep(300);
    expect(stops).toBe(1);
  } finally {
    workers.stop();
    // The looks under way end before the database closes.
    await Bun.sleep(200);
    Object.assign(WORKER_INTERVALS_MS, { outboxTune: everyMs });
    setSystemTime();
    for (const spy of spies) spy.mockRestore();
  }
});

test("a lone worker, whose runs nothing would take, waits for the brake", async () => {
  const worker = await grownWorker();
  await seen(crypto.randomUUID(), at("06:00"), at("16:20"));
  await seen(crypto.randomUUID(), at("06:00"), at("16:20"), "all");
  expect(await worker(0.78, at("16:20"))).toBe(false);
  // At the brake it goes as before, after steps in a row.
  const over = startsOver(db, 8 * GIB);
  const said: (string | null)[] = [];
  for (let i = 0; i < MEMORY_HELD_STEPS; i++)
    said.push(await over({ ...tune(0.9, MINUTE), braked: ["memory"] }, 600 * MINUTE, at("16:20")));
  expect(said).toEqual([null, null, null, expect.stringContaining("keeps this worker from taking the runs")]);
});

test("a worker as full since it was warm gains nothing from a start", async () => {
  await seen(crypto.randomUUID(), at("06:00"), at("16:20"));
  await seen(crypto.randomUUID(), at("06:00"), at("16:20"));
  const over = startsOver(db, GIB);
  for (let i = 0; i < 10; i++) expect(await over(tune(0.78), 600 * MINUTE, at("16:20"))).toBeNull();
});
