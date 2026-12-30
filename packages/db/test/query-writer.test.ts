import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { type Column, exists, getTableColumns, relations, type SQL, sql } from "drizzle-orm";
import {
  alias,
  boolean,
  integer,
  jsonb,
  type PgColumn,
  PgDialect,
  type PgTable,
  pgEnum,
  pgSchema,
  pgTable,
  pgView,
  QueryBuilder,
  text,
  timestamp,
  union,
  unionAll,
  uuid,
} from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import root from "../../../package.json";
import own from "../package.json";
import { and, arrayContains, asc, count, desc, eq, inArray, isAnyOf, planOnce, schema } from "../src/index";

/**
 * `patches/drizzle-orm@*.patch` changes how Drizzle writes a statement, not what it writes. It patches the ES modules
 * the server loads; the CommonJS build in the same package stays as published, and is what each answer is held to.
 */
const published = createRequire(import.meta.url);
type Typed = { sql: string; params: unknown[]; typings?: string[] };
type Row = Record<string, unknown>;
type MapRow = (fields: { path: string[]; field: unknown }[], row: unknown[], nullable?: Record<string, boolean>) => Row;
type Parts = { SQL: new (chunks: unknown[]) => SQL };
type Casing = { getColumnCasing: (column: Column) => string; clearCache: () => void };
type Casings = { CasingCache: new (casing?: string) => Casing };
type Utils = { mapResultRow: MapRow; orderSelectedFields: (fields: Row) => { path: string[]; field: unknown }[] };
type Entities = { is: (value: unknown, type: unknown) => boolean };
const old = {
  sql: published("drizzle-orm/sql/sql") as Parts,
  casing: published("drizzle-orm/casing") as Casings,
  utils: published("drizzle-orm/utils") as Utils,
  entity: published("drizzle-orm/entity") as Entities,
};
const now = {
  sql: (await import("drizzle-orm/sql/sql")) as unknown as Parts,
  casing: (await import("drizzle-orm/casing")) as unknown as Casings,
  utils: (await import("drizzle-orm/utils")) as unknown as Utils,
  entity: (await import("drizzle-orm/entity")) as unknown as Entities,
};

const db = drizzle.mock({ schema, casing: "snake_case" });
const tables = Object.values(schema).filter((t) => now.entity.is(t, published("drizzle-orm").Table)) as PgTable[];

/** The statement both ways, for each casing and each way a dialect calls the writer. Returns the text. */
const casings = [undefined, "snake_case", "camelCase"].map((c) => [
  new now.casing.CasingCache(c),
  new old.casing.CasingCache(c),
]);
function same(query: unknown): string {
  const written = (query as SQL).getSQL();
  const before = Object.assign(new old.sql.SQL(written.queryChunks), {
    shouldInlineParams: (written as unknown as { shouldInlineParams: boolean }).shouldInlineParams,
  });
  const dialect = new PgDialect() as unknown as Record<string, unknown>;
  const { escapeName, escapeParam, escapeString, prepareTyping } = dialect;
  let last = "";
  for (const [casing, casingBefore] of casings) {
    for (const extra of [
      { prepareTyping, invokeSource: "indexes" },
      { inlineParams: true },
      { paramStartIndex: 7 },
      {},
      { prepareTyping },
    ]) {
      const config = (casing: unknown) => ({
        escapeName,
        escapeParam,
        escapeString,
        casing,
        ...extra,
        ...("paramStartIndex" in extra && { paramStartIndex: { value: 7 } }),
      });
      const write = (statement: SQL, casing: unknown): Typed | string => {
        try {
          return statement.toQuery(config(casing) as never) as Typed;
        } catch (error) {
          return String(error);
        }
      };
      const [is, was] = [write(written, casing), write(before, casingBefore)];
      expect(is).toStrictEqual(was);
      if (typeof is === "string") last = is;
      else {
        expect(Object.keys(is)).toEqual(Object.keys(was));
        last = is.sql;
      }
    }
  }
  return last;
}

const mood = pgEnum("mood", ["calm", "busy"]);
const other = pgSchema("other");
const otherMood = other.enum("other_mood", ["one"]);
const things = other.table("things", {
  id: uuid().primaryKey().defaultRandom(),
  someName: text(),
  named: text("Quoted \"name'"),
  mood: mood(),
  otherMood: otherMood(),
  labels: text().array(),
  sizes: integer().array().array(),
  facts: jsonb().$type<Record<string, unknown>>(),
  open: boolean().default(false),
  madeAt: timestamp({ withTimezone: true }).defaultNow(),
  changedAt: timestamp({ mode: "string" }).$onUpdate(() => "2026-01-02 03:04:05"),
});
const parts = pgTable("parts", {
  id: uuid().primaryKey(),
  thingId: uuid().references(() => things.id),
  size: integer(),
});
const small = pgView("small_parts").as((qb) => qb.select().from(parts).where(eq(parts.size, 1)));
const kept = other.view("kept_parts", { id: uuid(), size: integer() }).existing();
const id = "00000000-0000-4000-8000-000000000001";
const at = new Date("2026-01-02T03:04:05.678Z");

test("the patch is the one of the version installed, and what the tests compare with is not patched", () => {
  expect(root.patchedDependencies).toHaveProperty([`drizzle-orm@${own.dependencies["drizzle-orm"]}`]);
  expect(published("drizzle-orm/package.json").version).toBe(own.dependencies["drizzle-orm"]);
  expect(String(now.sql.SQL)).toContain("writeChunks(");
  expect(String(old.sql.SQL)).not.toContain("writeChunks(");
});

test("selects: joins, aliased tables, subqueries, with, views, sets, locks", () => {
  const thing = alias(things, "thing");
  const part = alias(parts, "a part");
  same(db.select().from(things));
  same(db.select({ n: count(), max: sql<number>`max(${parts.size})`.as("biggest") }).from(parts));
  same(db.selectDistinctOn([things.someName], { id: things.id }).from(things).orderBy(asc(things.someName)));
  const joined = same(
    db
      .select({ thing, part, both: sql`${thing.someName} || ${part.size}::text` })
      .from(thing)
      .leftJoin(part, and(eq(part.thingId, thing.id), eq(part.size, 3)))
      .innerJoin(things, eq(things.id, thing.id))
      .where(and(inArray(thing.id, [id, id]), eq(thing.mood, "calm"), arrayContains(thing.labels, ["a", "b,c"])))
      .groupBy(thing.id)
      .having(sql`count(*) > ${2}`)
      .orderBy(desc(thing.madeAt), sql`${part.size} nulls last`)
      .limit(5)
      .offset(10)
      .for("update", { of: thing as never, skipLocked: true }),
  );
  expect(joined).toContain(`from "other"."things" "thing" left join "parts" "a part"`);
  expect(joined).toContain(`for update`);

  const sub = db
    .select({ id: parts.thingId, total: sql<number>`sum(${parts.size})`.as("total") })
    .from(parts)
    .where(eq(parts.size, 4))
    .groupBy(parts.thingId)
    .as("sub");
  same(db.select().from(sub).where(eq(sub.total, 9)));
  same(db.select().from(things).leftJoin(sub, eq(sub.id, things.id)));
  same(
    db
      .select({
        one: sub.total,
        inside: db
          .select({ n: count().as("n") })
          .from(parts)
          .as("n"),
      })
      .from(sub),
  );

  same(db.select().from(things).leftJoinLateral(sub, eq(sub.id, things.id)));

  const first = db.$with("first").as(db.select().from(things).where(eq(things.id, id)));
  const second = db.$with("second").as(db.select({ id: first.id }).from(first).where(eq(first.someName, "x")));
  const gone = db.$with("gone").as(db.delete(parts).where(eq(parts.size, 5)).returning({ id: parts.id }));
  same(db.with(first, second).select().from(second).leftJoin(first, eq(first.id, second.id)));
  same(db.with(gone).select().from(gone));
  same(
    db
      .with(first)
      .update(parts)
      .set({ size: 2 })
      .where(eq(parts.thingId, sql`(select id from ${first})`)),
  );
  same(db.with(first).insert(parts).values({ id, size: 1 }));

  same(db.select().from(small).where(eq(small.size, 2)));
  same(db.select().from(kept).leftJoin(alias(kept, "again"), sql`true`));
  same(sql`create view ${kept} as select 1`);

  // New ones each time: a union is kept by the first of its selects.
  const sized = (size: number) => db.select({ id: parts.id }).from(parts).where(eq(parts.size, size));
  same(union(sized(1), sized(2)).orderBy(sql`id`).limit(3));
  same(db.select().from(unionAll(sized(1), union(sized(2), sized(3))).as("all")));
  same(sized(1).intersect(sized(2)).except(sized(3)));
  same(
    db
      .select()
      .from(things)
      .where(exists(sized(1))),
  );
  same(
    db
      .select()
      .from(things)
      .where(inArray(things.id, sized(2))),
  );
  same(new QueryBuilder({ casing: "snake_case" }).select().from(things).where(eq(things.open, true)));
  same(db.$count(parts, eq(parts.size, 6)));
  same(db.select({ n: db.$count(parts, eq(parts.size, 6)) }).from(things));
});

test("inserts, updates, upserts and deletes", () => {
  const row = {
    someName: `o'clock "x" \\ $1 é 🙂`,
    named: null,
    mood: "busy" as const,
    otherMood: "one" as const,
    labels: ["a", `b"c`, "d,e", "", "null"],
    sizes: [
      [1, 2],
      [3, 4],
    ],
    facts: { deep: [{ a: null }, "x"], n: 1 },
    madeAt: at,
  };
  same(db.insert(things).values(row));
  same(
    db
      .insert(things)
      .values([row, { ...row, id, facts: sql`'{}'::jsonb` as never, mood: null }, {}])
      .returning(),
  );
  same(db.insert(things).values(row).onConflictDoNothing({ target: things.id }));
  same(
    db
      .insert(things)
      .values(row)
      .onConflictDoNothing({ target: [things.id, things.someName], where: sql`true` }),
  );
  same(
    db
      .insert(things)
      .values(row)
      .onConflictDoUpdate({
        target: things.id,
        targetWhere: eq(things.open, true),
        set: { someName: sql`excluded.${sql.identifier("some_name")}`, labels: ["z"], madeAt: at, facts: null },
        setWhere: eq(things.mood, "calm"),
      })
      .returning({ id: things.id, again: sql`${things.someName}`.as("again") }),
  );
  same(db.insert(parts).select(db.select().from(parts).where(eq(parts.size, 1))));
  same(db.update(things).set({ facts: { a: 1 }, labels: [], open: sql`not ${things.open}`, madeAt: null }));
  same(
    db
      .update(things)
      .set({ someName: "y" })
      .from(parts)
      .leftJoin(alias(parts, "p2"), sql`true`)
      .where(and(eq(parts.thingId, things.id), sql`${things.madeAt} < ${at}`))
      .returning(),
  );
  same(db.delete(things).where(eq(things.id, id)).returning());
});

test("raw SQL: values, lists, enums, placeholders, inlined values, names, nothing at all", () => {
  same(sql`select ${1}, ${"a'b"}, ${null}, ${undefined}, ${true}, ${at}, ${{ a: 1 }}, ${10n}, ${[1, [2, 3], []]}`);
  expect(same(sql`select ${sql.raw("a")} ${[things.id, sql`x`, undefined, "v"]}`)).toBe(
    `select a ("other"."things"."id", x, , $1)`,
  );
  same(sql`${mood} ${otherMood} ${things} ${parts} ${things.mood} ${sql.identifier('a"b')}`);
  same(sql`select ${sql`${1} + ${sql`${2}`.inlineParams()} + ${3}`} ${"in"}`);
  same(sql`select ${1} ${sql`${"it's"} ${null} ${false} ${{ a: "it's" }} ${at}`.inlineParams()} ${2}`);
  same(sql`select ${eq(things.madeAt, at)} ${sql.param("busy", things.mood)}`.inlineParams());
  same(sql`select ${[1, "a", things.labels]}`.inlineParams());
  same(sql`select ${undefined}`.inlineParams());
  same(sql`select ${sql.placeholder("a")} ${sql.param(sql.placeholder("b"), things.madeAt)}`);
  same(sql`select ${sql.placeholder("a")} ${sql.param(sql.placeholder("b"), things.madeAt)}`.inlineParams());
  same(sql`${sql.param(1, { mapToDriverValue: (v: number) => sql`${v + 1} + ${[v]}` })} ${2}`);
  const unnamed = Object.assign(sql`y ${1}`.as("gone"), { fieldAlias: undefined });
  same(sql`${sql`x`.as("named")} ${unnamed} ${sql``}${sql.empty()}`);
  same(sql`${new now.sql.SQL([sql.raw("a"), sql.raw(5 as never), sql.raw(undefined as never)])}`);
  same(sql`${[Object.create(null)]}`);
  same(sql`${() => 1} ${{ getSQL: () => sql`${1}` }} ${{ getSQL: () => undefined }}`);
  same(sql`${{ getSQL: () => sql`${1}`, shouldOmitSQLParens: () => true }} ${class {}} ${new Map([[1, 2]])}`);
  same(sql.join([sql`a`, 1, things.id], sql`, `));
  same(sql`select 1`.append(sql` + ${2}`));
  same(planOnce(and(eq(things.id, id), isAnyOf(things.id, [id]))));
  same(sql`${db.select().from(parts).where(eq(parts.size, 1))}`);
  same(sql`${Object.assign([1, 2], { count: 2 })} ${new (class Rows extends Array {})()} ${Array.prototype} ${{}}`);
  // Parameters keep their identity: the driver gets the very value.
  const value = { a: 1 };
  expect(new PgDialect().sqlToQuery(sql`${value}`).params[0]).toBe(value);
});

test("relational queries", () => {
  const { query } = drizzle.mock({
    casing: "snake_case",
    schema: {
      things,
      parts,
      ofThings: relations(things, ({ many }) => ({ parts: many(parts) })),
      ofParts: relations(parts, ({ one }) => ({
        thing: one(things, { fields: [parts.thingId], references: [things.id] }),
      })),
    },
  });
  same(
    query.things.findMany({ with: { parts: { with: { thing: true }, limit: 2 } }, where: eq(things.id, id), limit: 3 }),
  );
  same(
    query.parts.findFirst({
      columns: { size: true },
      extras: { twice: sql`${parts.size} * ${2}`.as("twice") },
      with: { thing: { columns: { someName: true } } },
      where: (part, { eq }) => eq(part.id, sql.placeholder("part")),
      orderBy: (part, { desc }) => desc(part.size),
    }),
  );
});

test("every table of the schema: read, aliased, written, upserted, changed, deleted", () => {
  expect(tables.length).toBeGreaterThan(100);
  for (const table of tables) {
    const columns = Object.entries(getTableColumns(table)) as [string, PgColumn][];
    const [, key] = columns.find(([, c]) => c.primary) ?? (columns[0] as [string, PgColumn]);
    const other = alias(table, "t2");
    const everything = Object.fromEntries(columns.map(([name]) => [name, sql.placeholder(name)]));
    same(
      db
        .select()
        .from(table as PgTable)
        .leftJoin(other as PgTable, sql`${key} = ${getTableColumns(other)[columns[0]?.[0] as string]}`),
    );
    same(
      db
        .insert(table)
        .values([everything, {}] as never)
        .returning(),
    );
    same(
      db
        .insert(table)
        .values(everything as never)
        .onConflictDoUpdate({ target: key, set: everything as never }),
    );
    same(
      db
        .update(table)
        .set(everything as never)
        .where(sql`${key} = ${1}`),
    );
    same(db.delete(table).where(sql`${key} = ${1}`));
  }
});

test("a column's name: read again, after the cache is cleared, and for a second table of the same name", () => {
  for (const casing of [undefined, "snake_case", "camelCase"]) {
    const is = new now.casing.CasingCache(casing);
    const was = new old.casing.CasingCache(casing);
    const twin = pgTable("parts", { thingId: uuid(), extraOne: text() });
    const mine = alias(parts, "mine");
    const asked = [parts, twin, mine, things, parts, twin].flatMap((t) => Object.values(getTableColumns(t)));
    const names = (cache: Casing, columns: Column[]) => columns.map((c) => cache.getColumnCasing(c));
    expect(names(is, asked)).toEqual(names(was, asked));
    is.clearCache();
    was.clearCache();
    // Whichever table of a name is read first is the one whose columns are known.
    expect(names(is, [...asked].reverse())).toEqual(names(was, [...asked].reverse()));
    is.clearCache();
    expect(Object.keys((is as unknown as { cache: object }).cache)).toEqual([]);
  }
  // Every name kept is forgotten with the cache.
  const cache = new now.casing.CasingCache("snake_case");
  expect(cache.getColumnCasing(things.someName)).toBe("some_name");
  Object.assign(cache, { convert: (name: string) => name.toUpperCase() });
  expect(cache.getColumnCasing(things.someName)).toBe("some_name");
  cache.clearCache();
  expect(cache.getColumnCasing(things.someName)).toBe("SOMENAME");
});

test("what a value is: the same answer for every kind of value and class, asked twice", () => {
  const lib = published("drizzle-orm") as Record<string, unknown>;
  const pg = published("drizzle-orm/pg-core") as Record<string, unknown>;
  const { Column, Table, SQL, Param, Placeholder, StringChunk, Name, View, Subquery, WithSubquery } = lib;
  const types = [
    Column,
    Table,
    SQL,
    (SQL as { Aliased: unknown }).Aliased,
    Param,
    Placeholder,
    StringChunk,
    Name,
    View,
  ];
  types.push(Subquery, WithSubquery, pg.PgTable, pg.PgColumn, pg.PgJsonb, pg.PgUUID, pg.PgTimestamp, pg.PgSelectBase);
  const values = [
    null,
    undefined,
    0,
    "x",
    [],
    {},
    at,
    () => 1,
    mood,
    things,
    alias(things, "a"),
    parts.id,
    small,
    kept,
  ];
  values.push(alias(things, "a").id, sql`x`, sql`x`.as("y"), sql.placeholder("p"), sql.param(1), sql.identifier("n"));
  values.push(db.select().from(parts), db.select().from(parts).as("s"), db.$with("w").as(db.select().from(parts)), db);
  values.push(
    ...Object.values(things),
    Object.create(null),
    Object.create(Object.create(null)),
    new Map(),
    sql.raw("x"),
  );
  const ask = (is: Entities["is"], value: unknown, type: unknown) => {
    try {
      return is(value, type);
    } catch (error) {
      return String(error);
    }
  };
  for (const type of [...types, class Unknown {}, undefined]) {
    for (const value of [...values, ...values]) {
      expect(ask(now.entity.is, value, type)).toBe(ask(old.entity.is, value, type));
    }
  }
});

test("a row read back: joins with nothing on one side, nested fields, decoded values", () => {
  const map = (fields: Row, row: unknown[], nullable?: Record<string, boolean>) => {
    const is = now.utils.mapResultRow(now.utils.orderSelectedFields(fields), row, nullable);
    expect(is).toStrictEqual(old.utils.mapResultRow(old.utils.orderSelectedFields(fields), row, nullable));
    return is;
  };
  const size = { id: parts.id, thingId: parts.thingId, size: parts.size };
  const row = [id, "n", null, "calm", "one", "{a,b}", "{{1,2}}", '{"a":1}', true, "2026-01-02 03:04:05+00", "x"];
  expect(map(getTableColumns(things), row)).toMatchObject({ id, labels: ["a", "b"], sizes: [[1, 2]] });
  const both = { things, parts: size, n: sql<number>`1`.mapWith(Number), deep: { er: { n: parts.size } } };
  const none = [null, null, null];
  expect(map(both, [...row, ...none, "7", 3], { things: true, parts: false })).toMatchObject({ parts: null, n: 7 });
  map(both, [...row, id, null, null, "7", 3], { things: true, parts: false });
  map(both, [...row.map(() => null), id, null, 4, null, null], { things: false, parts: true });
  map({ both: { a: parts.id, b: things.id } }, [null, null], { parts: false, things: false });
  map({ x: sql`x`.as("x") }, ["raw"]);
});
