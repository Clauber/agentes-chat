import { and, type Executor, eq, or, schema, sql } from "@agenteschat/db";

const { outbox } = schema;

/** The job a held card (`offer-cards.ts`) waits in: due when its time comes with no reply to stand under. */
export const OFFER_CARD_JOB = "offer_card.post";

/** After an ending with no reply: time for the line that says how it ended, which takes the cards with it. */
const ENDED_MS = 2000;

/**
 * `under`: whose reply a card waits for. The run that offers it, or, from an agent another one asked, the consultation
 * (`agent_consultations.id`): the run that passes that answer on takes it, and it may not exist yet.
 */
export const heldKey = (under = "") => `${OFFER_CARD_JOB}:${under && `${under}:`}`;

/** Held cards by their key's start (all of them with no `under`): a range of `outbox_open_dedupe2_idx`. */
export const heldOf = (...under: [] | [string, ...string[]]) =>
  and(
    eq(outbox.kind, OFFER_CARD_JOB),
    or(...(under.length ? under : [undefined]).map((id) => sql`starts_with(${outbox.dedupeKey}, ${heldKey(id)})`)),
    sql`${outbox.status} in ('pending', 'processing')`,
  );

/** The metas of the cards a run offered that nobody sees yet, whatever reply they wait for: they count among its cards. */
export async function heldOffers(db: Executor, runId: string): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(and(heldOf(), sql`${outbox.payload}->'author'->>'runId' = ${runId}`));
  return rows.map((r) => r.payload.meta as Record<string, unknown>);
}

/** No reply is coming for these held cards to go under: their time is now. */
export const wakeOffers = (db: Executor, under: string) =>
  db
    .update(outbox)
    .set({ nextAttemptAt: new Date(Date.now() + ENDED_MS) })
    .where(and(heldOf(under), eq(outbox.status, "pending")));
