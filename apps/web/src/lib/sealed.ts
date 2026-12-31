/**
 * Marks as private what a confidential message says (ADR 0190), wherever it shows outside its thread: an agent asked
 * about the page is told none of it (ADR 0341 §5). `from`: the message's meta, a preview's, or what else says so.
 */
export const sealed = (from: { confidential?: unknown } | null | undefined) =>
  from?.confidential === true ? { "data-private": "" } : undefined;
