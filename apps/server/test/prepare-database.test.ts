import { expect, test } from "bun:test";
import type { DatabaseHandle } from "@agenteschat/db";
import type { Logger } from "../src/logger";
import { prepareDatabase } from "../src/start";

/** What boot logs and throws when `migrate` runs like this: PGlite takes no lock, so no real one ends this way there. */
async function boot(migrate: DatabaseHandle["migrate"]) {
  const lines: unknown[][] = [];
  const keep =
    (level: string) =>
    (...line: unknown[]) =>
      void lines.push([level, ...line]);
  const log = { debug: keep("debug"), info: keep("info"), warn: keep("warn"), error: keep("error") } as Partial<Logger>;
  const database = { migrate, db: { execute: async () => [] } } as unknown as DatabaseHandle;
  const failed = await prepareDatabase(database, log as Logger).then(
    () => null,
    (e: unknown) => e,
  );
  return { failed, lines: lines.filter(([level]) => level !== "info") };
}

/** An error as Drizzle throws it: the driver's, with its SQLSTATE, under its own. */
const refused = (code: string) => new Error("Failed query", { cause: Object.assign(new Error("refused"), { code }) });

test("a migration tried again says why: a lock with what holds it, or a deadlock", async () => {
  const dump = { pid: 7, app: "pg_dump" };
  const { failed, lines } = await boot(async (onLocked) => {
    onLocked?.([dump], false);
    onLocked?.([], true);
  });
  expect(failed).toBeNull();
  expect(lines).toEqual([
    ["warn", "a migration waited too long for a lock: rolled back, tried again shortly", { blockedBy: [dump] }],
    ["warn", "a migration lost a deadlock with another query: rolled back, tried again shortly"],
  ]);
});

test("a migration that gave up on a lock or a deadlock says nothing was lost, and any other error doesn't", async () => {
  for (const [code, told] of [
    ["55P03", 1],
    ["40P01", 1],
    ["23505", 0],
  ] as const) {
    const error = refused(code);
    const { failed, lines } = await boot(async () => {
      throw error;
    });
    expect(failed).toBe(error);
    expect(lines.length).toBe(told);
    if (told) expect(lines[0]?.[1]).toContain("nothing was lost, run it again");
  }
});
