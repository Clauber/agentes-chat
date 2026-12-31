import { expect, test } from "bun:test";
import { createServer, type Socket } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import postgres from "postgres";
import { createDatabase, type Database, rowsOf, untimedTransaction } from "../src/client";

const timeouts = { statementMs: 60_000, lockMs: 10_000, idleInTransactionMs: 60_000 };

test("the server's pool starts its sessions with its timeouts; its LISTEN connection and scripts' pools without", async () => {
  // postgres.js connects on the first query: none is sent here.
  const pool = createDatabase({ url: "postgres://u:p@127.0.0.1:1/x", poolMax: 1, timeouts });
  const script = createDatabase({ url: "postgres://u:p@127.0.0.1:1/x", poolMax: 1 });
  const listen = pool.listenClient?.();
  try {
    expect(pool.client?.options.connection).toMatchObject({
      statement_timeout: 60_000,
      lock_timeout: 10_000,
      idle_in_transaction_session_timeout: 60_000,
    });
    for (const options of [script.client?.options.connection, listen?.options.connection]) {
      expect(options).not.toHaveProperty("statement_timeout");
      expect(options).not.toHaveProperty("lock_timeout");
      expect(options).not.toHaveProperty("idle_in_transaction_session_timeout");
    }
  } finally {
    await Promise.all([pool.close(), script.close(), listen?.end()]);
  }
});

test("idleTimeoutMs sets postgres.js idle_timeout in whole seconds on the pool only, and directUrl routes LISTEN separately", async () => {
  const pool = createDatabase({
    url: "postgres://u:p@127.0.0.1:6432/pooler",
    directUrl: "postgres://u:p@127.0.0.1:5432/direct",
    poolMax: 1,
    idleTimeoutMs: 1_500,
  });
  const subsecond = createDatabase({
    url: "postgres://u:p@127.0.0.1:1/x",
    poolMax: 1,
    idleTimeoutMs: 250,
  });
  const disabled = createDatabase({
    url: "postgres://u:p@127.0.0.1:1/x",
    poolMax: 1,
    idleTimeoutMs: 0,
  });
  const listen = pool.listenClient?.();
  try {
    expect(pool.client?.options.idle_timeout).toBe(2);
    expect(subsecond.client?.options.idle_timeout).toBe(1);
    expect(disabled.client?.options.idle_timeout).toBeNull();
    expect(listen?.options.idle_timeout).toBeNull();
    expect(pool.client?.options.port).toEqual([6432]);
    expect(pool.client?.options.database).toBe("pooler");
    expect(listen?.options.port).toEqual([5432]);
    expect(listen?.options.database).toBe("direct");
  } finally {
    await Promise.all([pool.close(), subsecond.close(), disabled.close(), listen?.end()]);
  }
});

/** A server that turns every client away, and the database and application each one asked for. */
async function refusing() {
  const seen: string[] = [];
  const text = (field: string) => `${field}\0`;
  const refusal = Buffer.from(`${text("SFATAL")}${text("C3D000")}${text("Mnot here")}\0`);
  const server = createServer((socket: Socket) => {
    socket.once("data", (startup: Buffer) => {
      // Its length and the protocol's version, 4 bytes each, then names and values in turn.
      const words = startup.subarray(8).toString().split("\0");
      seen.push(`${words[words.indexOf("database") + 1]} ${words[words.indexOf("application_name") + 1]}`);
      const head = Buffer.from([69, 0, 0, 0, 0]);
      head.writeInt32BE(refusal.length + 4, 1);
      socket.end(Buffer.concat([head, refusal]));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { seen, port: (server.address() as { port: number }).port, close: () => server.close() };
}

test("migrations go to directUrl, and to url without one", async () => {
  const pooler = await refusing();
  const direct = await refusing();
  const url = `postgres://u:p@127.0.0.1:${pooler.port}/pooler`;
  const both = createDatabase({ url, directUrl: `postgres://u:p@127.0.0.1:${direct.port}/direct`, poolMax: 1 });
  const alone = createDatabase({ url, poolMax: 1 });
  try {
    // The first thing `migrate` does is ask for its lock, on the connection its migrations then run on.
    await expect(both.migrate()).rejects.toMatchObject({ code: "3D000" });
    expect(direct.seen).toEqual(["direct agentes:migrate"]);
    expect(pooler.seen).toEqual([]);
    await expect(alone.migrate()).rejects.toMatchObject({ code: "3D000" });
    expect(pooler.seen).toEqual(["pooler agentes:migrate"]);
  } finally {
    await Promise.all([both.close(), alone.close()]);
    pooler.close();
    direct.close();
  }
});

test("an untimed transaction lifts the statement timeout for itself alone", async () => {
  const pg = new PGlite();
  const db = drizzlePglite(pg) as unknown as Database;
  const shown = async (on: Pick<Database, "execute">) =>
    rowsOf<{ statement_timeout: string }>(await on.execute(sql`show statement_timeout`))[0]?.statement_timeout;
  try {
    await db.execute(sql`set statement_timeout = '5s'`);
    expect(await untimedTransaction(db, shown)).toBe("0");
    expect(await shown(db)).toBe("5s");
  } finally {
    await pg.close();
  }
});

/** A real server only (`TEST_DATABASE_URL`): PGlite is one session, and runs no timers. */
const server = process.env.TEST_DATABASE_URL;
const LOCK = 4_242_099;

test.skipIf(!server)("a stuck lock wait, a long statement and an idle transaction end in errors", async () => {
  const short = { statementMs: 300, lockMs: 200, idleInTransactionMs: 300 };
  const { client, db, close } = createDatabase({ url: server as string, poolMax: 2, timeouts: short });
  const holder = postgres(server as string, { max: 1, onnotice: () => {} });
  try {
    const pool = client as postgres.Sql;
    await holder`select pg_advisory_lock(${LOCK}::bigint)`;
    // lock_not_available, not a wait as long as the holder's.
    await expect(pool`select pg_advisory_lock(${LOCK}::bigint)`).rejects.toMatchObject({ code: "55P03" });
    // query_canceled.
    await expect(pool`select pg_sleep(5)`).rejects.toMatchObject({ code: "57014" });
    // The session ends, and with it the transaction and its locks.
    await expect(
      pool.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(${LOCK + 1}::bigint)`;
        await Bun.sleep(1000);
        await tx`select 1`;
      }),
    ).rejects.toThrow();
    const [free] = await holder`select pg_try_advisory_lock(${LOCK + 1}::bigint) as ok`;
    expect(free?.ok).toBe(true);
    // The pool goes on with new connections, and an untimed transaction runs past the statement timeout.
    expect((await pool`select 1 as n`)[0]?.n).toBe(1);
    await untimedTransaction(db, (tx) => tx.execute(sql`select pg_sleep(0.6)`));
  } finally {
    await holder.end({ timeout: 5 });
    await close();
  }
});
