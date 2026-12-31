import { ConflictError } from "./errors";

/**
 * Missions are retired (ADR 0029, addendum of 2026-12-29): nobody opens or starts a new one, and one that is open no
 * longer goes on by itself. Everything else about a mission that exists still works: reading it, answering what it
 * asks, writing in its thread, pausing, concluding and canceling it.
 */
export const MISSIONS_RETIRED: boolean = true;

/** Refuses what opens or starts a mission, at the server's doors. */
export function requireMissionsOffered() {
  if (MISSIONS_RETIRED)
    throw new ConflictError("Missions are no longer available: ask the agent in a conversation", "mission.retired");
}
