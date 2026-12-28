import { SQL, type SQLWrapper, sql } from "drizzle-orm";
import * as drizzleUtils from "drizzle-orm/utils";
import { type Executor, rowsOf } from "./client";
import { planOnce } from "./plan-once";

/** A Drizzle select not awaited yet. */
type SelectQuery = SQLWrapper & PromiseLike<unknown[]>;
/** A select, or raw SQL typed with its row (`sql<{ id: string }>`). */
type Read = SelectQuery | SQL;
type RowsOfRead<R> = R extends SQL<infer T> ? T[] : R extends PromiseLike<infer T> ? T : never;

/** What a select keeps to decode its rows: Drizzle's own fields and functions, which its types leave out. */
interface SelectParts {
  config: { fields: Record<string, unknown> };
  joinsNotNullableMap: Record<string, boolean>;
}
const { mapResultRow, orderSelectedFields } = drizzleUtils as unknown as {
  orderSelectedFields: (fields: Record<string, unknown>) => { path: string[]; field: unknown }[];
  mapResultRow: (fields: unknown[], row: unknown[], joinsNotNullableMap: Record<string, boolean>) => unknown;
};

/**
 * Several reads that don't wait for each other, in one statement: one round trip on one of the pool's connections,
 * where a `Promise.all` of them takes a connection each. A select's rows come back as awaiting it gives them; raw SQL's
 * come as their JSON, so a timestamp is a string and a number past 2^53 loses digits.
 *
 * `planOnce`: the statement is planned once a connection. Every one of the reads must be fit for that, and one
 * with nothing to look up goes in with an empty list: left out, it would make one more text.
 *
 * All of them fail when one does. No `bytea` column: JSON has its hex text.
 */
export async function readTogether<R extends Record<string, Read>>(
  db: Executor,
  reads: R,
  options: { planOnce?: boolean } = {},
): Promise<{ [K in keyof R]: RowsOfRead<R[K]> }> {
  const asked = Object.entries(reads).map(([name, read]) => {
    if (read instanceof SQL) {
      return { name, rows: sql`(select coalesce(json_agg(r), '[]') from (${read}) r)`, decode: (row: unknown) => row };
    }
    const { config, joinsNotNullableMap } = read as unknown as SelectParts;
    const fields = orderSelectedFields(config.fields);
    // By position: a join may select two columns of one name.
    const columns = fields.map((_, i) => sql.raw(`c${i}`));
    const list = sql.join(columns, sql.raw(", "));
    return {
      name,
      rows: sql`(select coalesce(json_agg(json_build_array(${list})), '[]') from (${read.getSQL()}) r(${list}))`,
      decode: (row: unknown) => mapResultRow(fields, row as unknown[], joinsNotNullableMap),
    };
  });
  const columns = asked.map((a, i) => sql`${a.rows} as ${sql.raw(`q${i}`)}`);
  const statement = sql`select ${sql.join(columns, sql.raw(", "))}`;
  const [found] = rowsOf<Record<string, unknown[] | string>>(
    await db.execute(options.planOnce ? planOnce(statement) : statement),
  );
  const out: Record<string, unknown[]> = {};
  for (const [i, { name, decode }] of asked.entries()) {
    const rows = found?.[`q${i}`] ?? [];
    out[name] = (typeof rows === "string" ? (JSON.parse(rows) as unknown[]) : rows).map(decode);
  }
  return out as Awaited<ReturnType<typeof readTogether<R>>>;
}
