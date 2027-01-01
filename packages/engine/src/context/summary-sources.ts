/** The source ids a summary keeps, the newest. */
export const SUMMARY_SOURCES_KEPT = 200;

/** How long before it was written a week's summary may read from: its seven days, and one for the night it is written. */
export const PERIOD_SUMMARY_READS_DAYS = 8;

/**
 * Whether an item may have been made from more messages than its `sourceIds` name: a period's summary, a thread's at
 * its cap, an entity's profile, which names those of its newest note. What must hold for all it was made from can't be
 * told by those ids alone.
 */
export const mayCoverMore = (item: { kind: string; sourceIds: string[] }) =>
  item.kind === "period_summary" ||
  item.kind === "entity_profile" ||
  (item.kind === "thread_summary" && item.sourceIds.length >= SUMMARY_SOURCES_KEPT);
