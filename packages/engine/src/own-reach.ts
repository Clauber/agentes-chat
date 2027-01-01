import { AsyncLocalStorage } from "node:async_hooks";
import { type SQL, sql } from "@agenteschat/db";
import type { Membership } from "./organizations";
import { maySql } from "./permissions";

/**
 * What an agent reads for a person is what that person takes part in, administrator or not (ADR 0151, addendum of
 * 2026-12-28). An administrator opens any private channel, limited page, task or file in the app; their right hand and
 * every other agent answer them as a member of their channels would be answered, so an answer never carries what only
 * other people have.
 *
 * The rules that say who reads something (`task-access.ts`, `wikiPageVisibleSql`, `requireChannelAccess`…) ask
 * `adminReads`/`adminReadsSql` instead of the `administrator` key. An agent's tool calls and the text of its turn run
 * inside `withOwnReach`, where those say no: one place, so a new tool can't forget it.
 *
 * Two questions keep the app's answer even in there, through `inTheApp`: who would read what the agent writes (an
 * administrator may open that channel, so what goes there must be theirs to read too), and what a change does to other
 * people (who hears of it, whose notification goes).
 *
 * One exception: what an administrator asked their right hand for by name (`asked-for.ts`). Its ids come with that one
 * tool call (`opened`), and for those rows alone the checks give the app's answer, which asks the administrator's right
 * again at each read.
 */
const ownReach = new AsyncLocalStorage<{ opened: readonly string[] } | undefined>();

/** The rows this one call opens; none outside `withOwnReach`, where the app's rule reads everything it may anyway. */
export const openedRows = (): readonly string[] => ownReach.getStore()?.opened ?? [];

/** Reads for people by what they take part in, never as administrators, but for `opened`. One inside another keeps it. */
export const withOwnReach = <T>(work: () => T, opened = openedRows()): T => ownReach.run({ opened }, work);

/** Reads for people as the app does, inside an agent's turn too. */
export const inTheApp = <T>(work: () => T): T => ownReach.run(undefined, work);

/** Whether reads go by what people take part in now. */
export const ownReachOnly = () => ownReach.getStore() !== undefined;

/** An administrator, where being one opens what they aren't in. `id`: the row read, which a call may open. */
export const adminReads = (membership: Pick<Membership, "permissions">, id?: string) =>
  (!ownReachOnly() || (id !== undefined && openedRows().includes(id))) && membership.permissions.has("administrator");

/** `adminReads` as a condition. The statement is put together where it is asked, so the answer is that moment's. */
export const adminReadsSql = (orgId: unknown, userId: unknown, id?: SQL): SQL => {
  const admin = maySql(orgId, userId, "administrator");
  if (!ownReachOnly()) return admin;
  const opened = openedRows();
  return id && opened.length > 0 ? sql`(${id} = any(${`{${opened.join(",")}}`}::uuid[]) and ${admin})` : sql`false`;
};
