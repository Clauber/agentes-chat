import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type postgres from "postgres";

const MARK = "/* plan once */";

/**
 * Marks a read (or, in a query builder's, its `where` or `from`) to be planned once a connection instead of at every
 * call. Drizzle sends each statement unnamed, so Postgres plans it anew each time. With `messages` in partitions and who
 * may read what inside the statement, that takes many times longer than running it.
 *
 * Only for a read that
 * - has one text, or a handful: each is kept by every connection that ran it, some with a few MiB of plan. A list of ids
 *   goes in as one array (`isAnyOf`), never as `in ($1, $2, …)`;
 * - runs as well on a plan for any values as on one for these, in the largest workspace too. A range on a value of the
 *   call's (`created_at > $3`) often doesn't: such a plan can't know how many rows it holds, and takes a few.
 */
export const planOnce = (read: SQL | undefined): SQL => sql`${sql.raw(MARK)} ${read}`;

/**
 * `inArray` with the list as one parameter, so the text is the same for any number of them. No values: no rows.
 *
 * `check`: what else a row must meet (its workspace), which Postgres then never finds rows by. A plan for any values takes
 * each workspace for an average one: it would read a large one's whole index to cross it with the list.
 */
export const isAnyOf = (
  column: SQLWrapper,
  values: readonly (string | number)[],
  { check, type = "uuid" }: { check?: SQL; type?: "uuid" | "integer" } = {},
) => {
  const listed = sql`${column} = any(${`{${values.join(",")}}`}::${sql.raw(type)}[])`;
  return check ? sql`(${listed} and case when ${check} then true end)` : listed;
};

/**
 * Sends the reads `planOnce` marks as named statements, which postgres.js keeps for each connection. `?prepare=false` in
 * the URL turns it off. Those inside a transaction go as before: they run on its own handle.
 *
 * postgres.js writes more statements behind a named one on its connection, where an unnamed one with parameters has the
 * connection to itself. They would wait for a slow one with other connections free, and its retry of a plan Postgres
 * refuses (a column's type changed) loses track of them, so that connection never answers again. An `onexecute` (not in
 * its types) that answers false keeps the connection to one statement.
 */
export function keepMarkedPlans(client: postgres.Sql) {
  const unsafe = client.unsafe.bind(client);
  client.unsafe = ((text, args, options) =>
    unsafe(
      text,
      args,
      text.includes(MARK) ? ({ onexecute: () => false, ...options, prepare: true } as typeof options) : options,
    )) as typeof client.unsafe;
}
