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
 */
const ownReach = new AsyncLocalStorage<boolean>();

/** Reads for people by what they take part in, never as administrators. */
export const withOwnReach = <T>(work: () => T): T => ownReach.run(true, work);

/** Reads for people as the app does, inside an agent's turn too. */
export const inTheApp = <T>(work: () => T): T => ownReach.run(false, work);

/** Whether reads go by what people take part in now. */
export const ownReachOnly = () => ownReach.getStore() === true;

/** An administrator, where being one opens what they aren't in. */
export const adminReads = (membership: Pick<Membership, "permissions">) =>
  !ownReachOnly() && membership.permissions.has("administrator");

/** `adminReads` as a condition. The statement is put together where it is asked, so the answer is that moment's. */
export const adminReadsSql = (orgId: unknown, userId: unknown): SQL =>
  ownReachOnly() ? sql`false` : maySql(orgId, userId, "administrator");
