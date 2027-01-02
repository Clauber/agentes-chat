import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { agentRuns } from "./runtime";
import { organizations } from "./tenancy";

/**
 * The connection of an agent that thinks outside agentes.chat (`agents.external`, ADR 0357): its own token
 * and the session that holds it now. One connector serves an agent at a time: a new session takes the next `epoch`,
 * and calls that carry an older one are refused, so a connector thought dead can't answer beside its replacement.
 */
export const externalAgents = pgTable(
  "external_agents",
  {
    agentId: uuid().primaryKey(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** sha256 of its token (`agx_…`, shown once). Null: disconnected, its connector can't call. */
    tokenHash: text().unique(),
    /** The token's last four characters, to tell which one is in use. */
    tokenHint: text(),
    tokenCreatedAt: timestamp({ withTimezone: true }),
    epoch: integer().notNull().default(0),
    /** What the connector said it is when its session began, for people to read. */
    client: text(),
    lastSeenAt: timestamp({ withTimezone: true }),
    /** Who made the token in use: it stops working when they leave the workspace. */
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.orgId),
    foreignKey({ columns: [t.orgId, t.agentId], foreignColumns: [agents.orgId, agents.id] }).onDelete("cascade"),
  ],
);

/**
 * A run handed to an external agent's connector (ADR 0357). `offered` → `claimed` (leased to a session, `attempt`
 * counts the claims) → `replied` (its message is posted and its run done, in one transaction) → `acked` (the connector
 * knows). `closed`: it ended with no reply (stopped, refused, failed). A claim whose lease ran out, or whose session
 * was replaced, is handed out again; a `replied` one only to be acknowledged, never to be worked on again.
 */
export const externalAgentTurns = pgTable(
  "external_agent_turns",
  {
    runId: uuid()
      .primaryKey()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    agentId: uuid().notNull(),
    status: text().$type<"offered" | "claimed" | "replied" | "acked" | "closed">().notNull().default("offered"),
    attempt: integer().notNull().default(0),
    epoch: integer(),
    leaseUntil: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    repliedAt: timestamp({ withTimezone: true }),
    ackedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({ columns: [t.orgId, t.agentId], foreignColumns: [agents.orgId, agents.id] }).onDelete("cascade"),
    index("external_agent_turns_open_idx")
      .on(t.agentId, t.createdAt)
      .where(sql`${t.status} in ('offered', 'claimed', 'replied')`),
    check("external_agent_turns_status", sql`${t.status} in ('offered', 'claimed', 'replied', 'acked', 'closed')`),
  ],
);
