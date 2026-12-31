/**
 * Missions are retired (ADR 0029, addendum of 2026-12-29; the server's own `MISSIONS_RETIRED` refuses a new one): the
 * apps list none, count none and offer none. One that is open is read, answered, concluded and canceled in its thread.
 * In a file of its own, since the sidebar's count asks it before the first screen, and `missions.ts` can wait.
 */
export const MISSIONS_RETIRED: boolean = true;
