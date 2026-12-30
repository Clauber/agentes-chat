import { CODING_MODES, type CodingMode } from "@agenteschat/providers/coding";
import type { CustomServer } from "../api/types";
import { isT3Server } from "./coding-store";

export { CODING_MODES, type CodingMode };

/**
 * A coding app's connection and how much the app does on its own in the sessions agents start through it (ADR 0320,
 * addendum of 2026-12-26). Null: not a coding app's connection, or an older server that doesn't say, so no row shows.
 */
export function codingModeOf(server: CustomServer | null | undefined): CodingMode | null {
  return server && isT3Server(server) && server.codingMode ? server.codingMode : null;
}
