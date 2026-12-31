import { type ApiError, keys, type Me } from "@agenteschat/client";
import type { QueryClient } from "@tanstack/react-query";
import { placeKey } from "@/lib/server";

/**
 * "Permitir o envio para a IA?" (ADR 0346): asked before the first thing the person sends from the phone to where
 * agents are. One sheet for the whole app (`AiSharingHost`), however many sends wait on it.
 */
export interface SharingAsk {
  /** Something written waits for the yes: its button also sends it. */
  sends: boolean;
  /** True only once the server has the yes. */
  done: (allowed: boolean) => void;
}

/** A no answers what else was on its way at that moment: a queue going out never opens the sheet once per message. */
const NO_LASTS_MS = 5_000;

interface Host {
  show: (ask: SharingAsk) => void;
  /** The app is in front, where the person can answer. */
  inFront: () => boolean;
}

let host: Host | null = null;
let asking: Promise<boolean> | null = null;
let refusedAt = 0;

/** The app's sheet for it, once mounted. Returns its unmount. */
export function hostSharing(next: Host): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
    asking = null;
    refusedAt = 0;
  };
}

/** Opens the sheet, or joins the one already up. False when the person said no, or nothing can ask now. */
export function askSharing(sends: boolean): Promise<boolean> {
  if (asking) return asking;
  const at = host;
  if (!at) return Promise.resolve(false);
  const ask = new Promise<boolean>((done) => at.show({ sends, done })).then((allowed) => {
    if (asking === ask) asking = null;
    refusedAt = allowed ? 0 : Date.now();
    return allowed;
  });
  asking = ask;
  return ask;
}

/** Whether what the person sends to agents waits for their yes, as the app knows it now. */
export function sharingAsks(qc: QueryClient): boolean {
  const choice = qc.getQueryData<Me>(keys.me)?.user.aiSharing;
  return choice !== undefined && choice !== true;
}

/**
 * What every request of `place` does when the server holds it for the person's yes: asks here, and true sends it again
 * (`TransportOptions.onRefused`). Whatever way of sending the app forgot to ask before ends up here. Nothing is asked
 * with the app out of sight, nor for a place the app isn't on: that send stays refused, and says so where it was.
 */
export function settleSharing(place: string): (error: ApiError) => Promise<boolean> {
  return async (error) => {
    if (error.code !== "ai.sharing" || place !== placeKey() || !host?.inFront()) return false;
    if (!asking && Date.now() - refusedAt < NO_LASTS_MS) return false;
    return askSharing(false);
  };
}
