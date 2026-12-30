import { afterAll, beforeAll, expect, setSystemTime, spyOn, test } from "bun:test";
import fs, {
  existsSync,
  type Mode,
  mkdirSync,
  mkdtempSync,
  type OpenMode,
  type PathLike,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { createDatabase } from "../src/client";
import {
  CHECKPOINT_AFTER_BYTES,
  CHECKPOINT_LOOK_MS,
  DatabaseInUseError,
  DumpFormatError,
  dumpPglite,
  FOLDER_FILE,
  folderVersion,
  openPglite,
  PG_MAJOR,
  PGLITE_VERSION,
  PgMajorMismatchError,
  pgliteFolder,
  pgliteUrl,
  restorePglite,
  syncFolder,
} from "../src/pglite";
import { users } from "../src/schema";

let root = "";
let db = "";
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "agentes-native-db-"));
  db = join(root, "db");
  // One migrated folder for the whole file: migrating it is the slow part.
  const first = createDatabase({ url: `pglite://${db}`, poolMax: 1 });
  await first.migrate();
  await first.db.insert(users).values({ id: "u1", name: "Ana", email: "ana@example.com" });
  await first.close();
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a folder's URL and back, on a Mac or Linux and on Windows", () => {
  expect(pgliteUrl("/home/ana/.agentes/db")).toBe("pglite:///home/ana/.agentes/db");
  expect(pgliteFolder("pglite:///home/ana/.agentes/db")).toBe("/home/ana/.agentes/db");
  expect(pgliteUrl("C:\\Users\\ana\\.agentes\\db")).toBe("pglite:///C:\\Users\\ana\\.agentes\\db");
  expect(pgliteFolder("pglite:///C:\\Users\\ana\\.agentes\\db")).toBe("C:\\Users\\ana\\.agentes\\db");
  expect(pgliteFolder("pglite:///D:/data/db")).toBe("D:/data/db");
  expect(pgliteFolder("pglite://relative/db")).toBeNull();
  expect(pgliteFolder("postgres://db.example.com/agentes")).toBeNull();
});

test("a folder keeps its data across a reopen and records what wrote it", async () => {
  expect(folderVersion(db)).toEqual({ pglite: PGLITE_VERSION, pgMajor: PG_MAJOR });
  const again = createDatabase({ url: `pglite://${db}`, poolMax: 1 });
  // Already migrated: the guard passes and nothing new runs.
  await again.migrate();
  await again.ping();
  expect(await again.db.select({ name: users.name }).from(users).where(eq(users.id, "u1"))).toEqual([{ name: "Ana" }]);
  await again.close();
});

test("a folder written by another Postgres major is refused before anything opens it", () => {
  const old = join(root, "old");
  mkdirSync(old);
  writeFileSync(join(old, FOLDER_FILE), JSON.stringify({ pglite: "0.3.0", pgMajor: PG_MAJOR - 1 }));
  expect(() => createDatabase({ url: `pglite://${old}`, poolMax: 1 })).toThrow(PgMajorMismatchError);
  // Without our file, Postgres's own says the major.
  const bare = join(root, "bare");
  mkdirSync(bare);
  writeFileSync(join(bare, "PG_VERSION"), `${PG_MAJOR - 1}\n`);
  expect(folderVersion(bare)).toEqual({ pglite: "", pgMajor: PG_MAJOR - 1 });
  expect(() => openPglite(bare)).toThrow(PgMajorMismatchError);
});

test("the pinned versions are the ones that run", async () => {
  const pg = new PGlite();
  const { rows } = await pg.query<{ v: string }>("select current_setting('server_version_num') as v");
  await pg.close();
  expect(Math.floor(Number(rows[0]?.v) / 10000)).toBe(PG_MAJOR);
  const pkg = join(dirname(Bun.resolveSync("@electric-sql/pglite", import.meta.dir)), "..", "package.json");
  expect(JSON.parse(readFileSync(pkg, "utf8")).version).toBe(PGLITE_VERSION);
});

test("a dump restores into a new folder, data and migrations included, and never over a database", async () => {
  const dump = await dumpPglite(db);
  expect(dump).toContain("CREATE EXTENSION IF NOT EXISTS vector");
  expect(dump).not.toContain("COPY ");
  const copy = join(root, "copy");
  await restorePglite(copy, dump);
  const restored = createDatabase({ url: `pglite://${copy}`, poolMax: 1 });
  await restored.migrate();
  expect(await restored.db.select({ email: users.email }).from(users)).toEqual([{ email: "ana@example.com" }]);
  await restored.close();
  expect(folderVersion(copy)?.pgMajor).toBe(PG_MAJOR);
  await expect(restorePglite(copy, dump)).rejects.toThrow(/already holds a database/);
  // A dump and a restore of every migration: past 5 s on a shared CI runner.
}, 30_000);

const COPY_BLOCK = "COPY public.notes (id, body) FROM stdin;\n1\tHello\n\\.\n";
/** What a dump holds before its rows, each with one quote that doesn't open a text. */
const LONE_QUOTES = {
  "a comment": "-- it's a comment\n",
  "a name": `CREATE TABLE public."it's a name" (id integer);\n`,
  "a function's body": `CREATE FUNCTION public.note() RETURNS integer LANGUAGE sql AS $_$ SELECT 1 /* it's one */ $_$;\n`,
};

test("an archive, a dump that isn't in UTF-8 and one cut in its rows are refused before a database is made", async () => {
  const folder = join(root, "refused");
  const refused: (string | Buffer)[] = [
    Buffer.from("PGDMP\u0001\u0010\u0000"),
    "toc.dat\u0000\u0000",
    "SET client_encoding = 'LATIN1';\n",
    Buffer.from("SET client_encoding = 'UTF8';\n-- café\n", "latin1"),
    COPY_BLOCK.replace("\\.\n", ""),
    `CREATE TABLE public.notes (id integer, body text);\n${COPY_BLOCK}COPY public.notes (id, body) FROM stdin`,
  ];
  for (const dump of refused) {
    const restore = restorePglite(folder, dump);
    await expect(restore).rejects.toBeInstanceOf(DumpFormatError);
    await expect(restore).rejects.toThrow("pg_dump --format=plain --encoding=UTF8");
    expect(existsSync(folder)).toBe(false);
  }
});

/** What a query answers on a database just restored from `dump`. */
async function restored<T>(name: string, dump: string, query: string): Promise<T[]> {
  const folder = join(root, name);
  await restorePglite(folder, dump);
  const { pg, ready } = openPglite(folder);
  await ready;
  const { rows } = await pg.query<T>(query);
  await pg.close();
  return rows;
}

test("a plain pg_dump restores: rows with escapes, and no owners or grants", async () => {
  const dump = `\\restrict abc
SET client_encoding = 'UTF8';
CREATE TABLE public.notes (id integer, body text);
ALTER TABLE public.notes OWNER TO "an ""owner""";
ALTER TABLE ONLY public.notes ALTER COLUMN body SET DEFAULT 'an OWNER TO b'::text;
CREATE TABLE public.empty (id integer);
COPY public.empty (id) FROM stdin;
\\.
COPY public.notes (id, body) FROM stdin;
1	a\\tb\\nc\\\\d\\r
2	\\N
3	\\\\N
4	
5	\\\\.
6	GRANT a 🎉 'quote
\\.
ALTER DEFAULT PRIVILEGES FOR ROLE agentes IN SCHEMA public GRANT SELECT ON TABLES TO reader;
SET SESSION AUTHORIZATION agentes;
GRANT SELECT ON TABLE public.notes TO "a;reader";
RESET SESSION AUTHORIZATION;
ALTER TABLE ONLY public.notes ADD CONSTRAINT notes_pkey PRIMARY KEY (id);
\\unrestrict abc
`;
  // As pg_dump writes it, and with the line breaks of Windows.
  for (const [name, text] of Object.entries({ plain: dump, windows: dump.replaceAll("\n", "\r\n") })) {
    const rows = await restored<{ body: string | null }>(name, text, "SELECT body FROM public.notes ORDER BY id");
    expect(rows.map((row) => row.body)).toEqual(["a\tb\nc\\d\r", null, "\\N", "", "\\.", "GRANT a 🎉 'quote"]);
  }
}, 30_000);

test("a role or a table with an odd name takes nothing else out of the dump", async () => {
  const dump = `SET client_encoding = 'UTF8';
SET SESSION AUTHORIZATION 'a"b';
CREATE TABLE public.first (id integer);
SET SESSION AUTHORIZATION 'it''s; "';
CREATE TABLE public."two
lines" (id integer);
COPY public."two
lines" (id) FROM stdin;
7
\\.
SET SESSION AUTHORIZATION DEFAULT;
`;
  const query = `SELECT id, to_regclass('public.first')::text AS first FROM public."two\nlines"`;
  expect(await restored("odd-names", dump, query)).toEqual([{ id: 7, first: "first" }]);
}, 30_000);

test.each(["utf8", "UTF-8", "UNICODE"])(
  "a dump that calls its encoding %s restores",
  async (name) => {
    const dump = `SET client_encoding = '${name}';\nCREATE TABLE public.notes (body text);\nINSERT INTO public.notes VALUES ('café');\n`;
    expect(await restored(`encoding-${name}`, dump, "SELECT body FROM public.notes")).toEqual([{ body: "café" }]);
  },
  30_000,
);

test("an error that Postgres places says its line of the dump, and any other stays as it is", async () => {
  const start = `ALTER SCHEMA public OWNER TO agentes;\nCREATE TABLE public.notes (id integer, body text);\n`;
  const party = `INSERT INTO public.notes VALUES (1, '${"🎉".repeat(40)}\n');\n`;
  const failures = {
    [`${start}${party}CREATE TABEL x (id integer);\n`]: 'Line 5 of the dump: syntax error at or near "TABEL"',
    [`${start}${COPY_BLOCK}${party}CREATE TABEL x (id integer);\n`]:
      'Line 8 of the dump: syntax error at or near "TABEL"',
    [`${start}${COPY_BLOCK.replace("\\.", "two, line 9\tHi\n\\.")}`]:
      'Line 5 of the dump: invalid input syntax for type integer: "two, line 9"',
    [`CREATE TABLE public."two\nlines" (id integer);\nCOPY public."two\nlines" (id) FROM stdin;\n1\nx\n\\.\n`]:
      'Line 6 of the dump: invalid input syntax for type integer: "x"',
    [`${start}${COPY_BLOCK}${COPY_BLOCK}ALTER TABLE public.notes ADD PRIMARY KEY (id);\n`]:
      'could not create unique index "notes_pkey"',
  };
  for (const [i, [dump, message]] of Object.entries(failures).entries()) {
    const failed = await restorePglite(join(root, `line-${i}`), dump).catch((error: Error) => error);
    expect((failed as Error).message).toBe(message);
  }
}, 60_000);

test.each(Object.entries(LONE_QUOTES))(
  "a text that holds lines of a dump restores as it is, in an INSERT and in a COPY, after a quote in %s",
  async (where, before) => {
    const body = `It's how a dump begins:\n\\restrict abc\nALTER TABLE public.notes OWNER TO ana;\n${COPY_BLOCK}`;
    const rows = await restored<{ body: string }>(
      `copy-in-a-text-after-${where}`,
      `${before}CREATE TABLE public.notes (id integer, body text);
INSERT INTO public.notes VALUES (0, '${body.replaceAll("'", "''")}');\n${COPY_BLOCK}`,
      "SELECT body FROM public.notes ORDER BY id",
    );
    expect(rows).toEqual([{ body }, { body: "Hello" }]);
  },
  30_000,
);

test("a dump finishes when the tables' names make a statement longer than 8 KiB", async () => {
  const folder = join(root, "long-names");
  const names = Array.from(
    { length: 200 },
    (_, i) => `long_table_name_for_the_dump_test_${String(i).padStart(4, "0")}`,
  );
  const { pg, ready } = openPglite(folder);
  await ready;
  await pg.exec(names.map((name) => `CREATE TABLE public.${name} (id integer);`).join("\n"));
  await pg.close();
  // pg_dump sends its LOCK TABLE of all of them, past 8 KiB, in pieces: without holding the pieces until a
  // message is whole, the dump spins without end, so it runs in another process that a timeout can stop.
  const script = `const { dumpPglite } = await import(${JSON.stringify(join(import.meta.dir, "../src/pglite.ts"))});
    const names = ${JSON.stringify(names)};
    const dump = await dumpPglite(${JSON.stringify(folder)});
    console.log(names.filter((name) => dump.includes(\`CREATE TABLE public.\${name}\`)).length);`;
  const run = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 30_000 });
  const out = await new Response(run.stdout).text();
  const err = await new Response(run.stderr).text();
  const code = await run.exited;
  expect({ code, out: out.trim(), err }).toEqual({ code: 0, out: String(names.length), err: "" });
}, 35_000);

test("back-to-back queries leave room for timers", async () => {
  const { pg, ready } = openPglite(db);
  await ready;
  let outside = false;
  setTimeout(() => {
    outside = true;
  }, 0);
  for (let i = 0; i < 200 && !outside; i++) await pg.query("select 1");
  let inside = false;
  await pg.transaction(async (tx) => {
    setTimeout(() => {
      inside = true;
    }, 0);
    for (let i = 0; i < 200 && !inside; i++) await tx.query("select 1");
  });
  await pg.close();
  expect([outside, inside]).toEqual([true, true]);
});

test("a query made while the database still starts waits for it, then answers", async () => {
  const { pg } = openPglite(db);
  try {
    expect((await pg.query<{ x: number }>("select 1 as x")).rows).toEqual([{ x: 1 }]);
  } finally {
    await pg.close();
  }
}, 15_000);

test("queries queued at once still leave room for timers between them", async () => {
  const { pg, ready } = openPglite(db);
  await ready;
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const seen: number[] = [];
  try {
    // A page's requests, the workers and a run's streaming, all querying at the same moment. Each answer then
    // holds the thread for 2 ms, past the timer's 1 ms, so the timer is due before the next query may start.
    await Promise.all(
      Array.from({ length: 100 }, () =>
        pg.query("select 1").then(() => {
          seen.push(ticks);
          Bun.sleepSync(2);
        }),
      ),
    );
  } finally {
    clearInterval(timer);
    await pg.close();
  }
  // The timer ran between every two answers: no two answers saw the same count.
  expect(new Set(seen).size).toBe(seen.length);
});

test("commits reach the disk: Postgres syncs, and its syncs reach the system", async () => {
  const { pg, ready } = openPglite(db);
  const sync = spyOn(fs, "fsyncSync");
  try {
    await ready;
    const { rows } = await pg.query<{ fsync: string; method: string }>(
      "select current_setting('fsync') as fsync, current_setting('wal_sync_method') as method",
    );
    expect(rows[0]).toEqual({ fsync: "on", method: "fsync" });
    sync.mockClear();
    await pg.query("update users set name = 'Ana' where id = 'u1'");
    expect(sync).toHaveBeenCalled();
  } finally {
    sync.mockRestore();
    await pg.close();
  }
});

test("a database that stays open is checkpointed as it's written, so its log doesn't fill the disk", async () => {
  const { pg, ready } = openPglite(join(root, "log"));
  await ready;
  const sinceCheckpoint = async () => {
    const { rows } = await pg.query<{ bytes: string }>(
      "select pg_current_wal_insert_lsn() - redo_lsn as bytes from pg_control_checkpoint()",
    );
    return Number(rows[0]?.bytes);
  };
  const size = 8 * 1024 * 1024;
  // The computer's clock is an hour ahead for one query and then set right: the looks go on.
  setSystemTime(new Date(Date.now() + 3_600_000));
  try {
    await pg.query("select 1");
  } finally {
    setSystemTime();
  }
  // Twice: a checkpoint keeps coming while the database is used.
  for (let round = 0; round < 2; round++) {
    // Messages write log and no rows.
    for (let written = 0; written <= CHECKPOINT_AFTER_BYTES; written += size) {
      await pg.query(`select pg_logical_emit_message(false, 'test', repeat('x', ${size}))`);
    }
    await Bun.sleep(CHECKPOINT_LOOK_MS + 50);
    await pg.query("select 1");
    expect(await sinceCheckpoint()).toBeLessThan(CHECKPOINT_AFTER_BYTES);
  }
  await pg.close();
}, 60_000);

test("a folder sync skips Windows and lets a refusing system through, but not a real failure", () => {
  const calls: string[] = [];
  const fail = (code: string) => Object.assign(new Error(code), { code });
  const opens = () => 3;
  const syncs = () => undefined;
  const refuse = (code: string) => (): never => {
    throw fail(code);
  };
  const io = (open: () => number, sync: () => void) => ({
    openSync: ((path: string) => {
      calls.push(`open ${path}`);
      return open();
    }) as unknown as typeof fs.openSync,
    fsyncSync: (() => {
      calls.push("fsync");
      sync();
    }) as typeof fs.fsyncSync,
    closeSync: (() => {
      calls.push("close");
    }) as typeof fs.closeSync,
  });
  // Windows can't open a folder for reading: nothing is tried.
  syncFolder("C:\\data", "win32", io(opens, syncs));
  expect(calls).toEqual([]);
  syncFolder("/data", "linux", io(opens, syncs));
  expect(calls).toEqual(["open /data", "fsync", "close"]);
  calls.length = 0;
  syncFolder("/data", "linux", io(refuse("EISDIR"), syncs));
  syncFolder("/data", "linux", io(opens, refuse("EINVAL")));
  expect(calls).toEqual(["open /data", "open /data", "fsync", "close"]);
  expect(() => syncFolder("/data", "linux", io(opens, refuse("EIO")))).toThrow("EIO");
});

test("a folder that can't be opened for reading (Windows) still reopens, writes and closes", async () => {
  // As on Windows: `openSync(folder, "r")` fails. Postgres syncs folders as it starts, writes and stops; each one
  // used to become an fsync error that aborted the database on reopening a folder.
  const open = fs.openSync.bind(fs);
  let refusals = 0;
  const spy = spyOn(fs, "openSync").mockImplementation(((path: PathLike, flags?: OpenMode, mode?: Mode) => {
    if (flags === "r" && fs.existsSync(path) && fs.statSync(path).isDirectory()) {
      refusals++;
      throw Object.assign(new Error(`EISDIR: illegal operation on a directory, open '${path}'`), { code: "EISDIR" });
    }
    return open(path, flags ?? "r", mode);
  }) as typeof fs.openSync);
  try {
    const first = openPglite(db);
    await first.ready;
    await first.pg.query("create table if not exists windows_sync (id int)");
    await first.pg.query("insert into windows_sync values (1)");
    await first.pg.query("checkpoint");
    await first.pg.close();
    const again = openPglite(db);
    await again.ready;
    const { rows } = await again.pg.query<{ n: number }>("select count(*)::int as n from windows_sync");
    expect(rows[0]?.n).toBeGreaterThan(0);
    await again.pg.query("drop table windows_sync");
    await again.pg.close();
  } finally {
    spy.mockRestore();
  }
  expect(refusals).toBeGreaterThan(0);
});

/**
 * Runs `script` in another process, with `openPglite` imported, until it prints `signal`: this process must
 * be refused the folder while that one lives, and open it once that one is killed.
 */
async function heldByAnotherProcess(script: string, signal: string) {
  const holder = Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { openPglite } = await import(${JSON.stringify(join(import.meta.dir, "../src/pglite.ts"))});\n${script}`,
    ],
    { stdout: "pipe" },
  );
  let opened: ReturnType<typeof openPglite> | undefined;
  try {
    expect(new TextDecoder().decode((await holder.stdout.getReader().read()).value)).toContain(signal);
    expect(() => {
      opened = openPglite(db);
    }).toThrow(DatabaseInUseError);
  } finally {
    // Also after a failed check: left running, it would keep the folder, and the test run's output, open;
    // and a database this process opened anyway would keep the folder from the tests after this one.
    holder.kill("SIGKILL");
    await holder.exited;
    if (opened) await Promise.allSettled([opened.ready, opened.pg.close()]);
  }
  const after = openPglite(db);
  await after.ready;
  await after.pg.close();
}

test("one process at a time has a folder's database open, until it stops however it stops", async () => {
  const first = openPglite(db);
  await first.ready;
  // While held, the lock is one empty file beside the folder, and nothing else that a crash would leave.
  expect(readdirSync(root).filter((name) => name.startsWith("db."))).toEqual(["db.lock"]);
  expect(() => openPglite(db)).toThrow(DatabaseInUseError);
  await first.pg.close();

  // Another program holds it, then is killed: the system lets go of its lock with it.
  await heldByAnotherProcess(
    `const { pg, ready } = openPglite(${JSON.stringify(db)});
     await ready;
     console.log("open");
     setInterval(() => pg.query("select 1"), 1000);`,
    "open",
  );
}, 30_000);

test("a database dropped without being closed still holds its folder, until its process ends", async () => {
  await heldByAnotherProcess(
    `const folder = ${JSON.stringify(db)};
     // Opened and closed once first: while a process has opened only one database, the engine's compiled
     // code can keep that one reachable, and this process must let go of it.
     {
       const { pg, ready } = openPglite(folder);
       await ready;
       await pg.close();
     }
     let collected = false;
     const registry = new FinalizationRegistry(() => {
       collected = true;
     });
     await (async () => {
       const { pg, ready } = openPglite(folder);
       registry.register(pg, "");
       await ready;
     })();
     let rounds = 0;
     const collect = setInterval(() => {
       Bun.gc(true);
       if (collected || ++rounds === 300) {
         clearInterval(collect);
         console.log(collected ? "collected" : "still referenced");
       }
     }, 10);
     setInterval(() => {}, 1000);`,
    "collected",
  );
}, 30_000);
