import { createHash, randomBytes } from "node:crypto";
import type { KeyWrapper, ServerProof, VoiceServiceConfig } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, schema } from "@agenteschat/db";
import { forgetVoiceConfig } from "./calls/calls";
import { openStoredSecret, sealSecret } from "./crypto";
import { telemetryState } from "./telemetry";

const { instanceTelemetry } = schema;

/**
 * This server's id at agentes.chat's voice service, and whether it has calls there (ADR 0298). The secret is made when
 * the owner first looks at the id, and kept sealed in the installation's row; the id is a hash of it, so nothing is
 * registered and seeing the id alone proves nothing. Nothing is asked of the service until the owner copies the id.
 */

/** Binds the sealed secret to its column, so it can't be swapped for another sealed value. */
const SECRET_AAD = "instance_telemetry:server";

/** The first 16 bytes of the secret's SHA-256, as a UUID of version 8 (RFC 9562: made its own way). */
export function serverIdOf(secret: string): string {
  const bytes = createHash("sha256").update(Buffer.from(secret, "base64url")).digest().subarray(0, 16);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x80, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export interface ServerIdentity {
  /** The server's id, made if it has none: only for its owner, who looks at it. */
  id(): Promise<string>;
  /** What a request to the service shows; null: no id was made, or the stored secret no longer opens. */
  proof(): Promise<ServerProof | null>;
}

/** `wrappers()` gives the current key wrappers, the first one sealing: modules may replace them after boot. */
export function createServerIdentity(db: Database, wrappers: () => KeyWrapper[]): ServerIdentity {
  // The secret as last opened: a call makes many requests, and a key wrapper may be a service over the network.
  let opened: { sealed: string; secret: string } | null = null;
  const open = async (sealed: string | null): Promise<string | null> => {
    if (!sealed) return null;
    if (opened?.sealed === sealed) return opened.secret;
    const secret = await openStoredSecret(wrappers(), sealed, SECRET_AAD);
    if (secret !== null) opened = { sealed, secret };
    return secret;
  };
  return {
    async id() {
      // Several requests may race to make it: each replaces only what it read, and all read back what stands.
      for (let attempt = 0; attempt < 4; attempt++) {
        const { serverSecret: stored } = await telemetryState(db);
        const secret = await open(stored);
        if (secret) return serverIdOf(secret);
        const [sealer] = wrappers();
        if (!sealer) throw new Error("no key wrapper to seal this server's secret");
        const fresh = JSON.stringify(await sealSecret(sealer, randomBytes(32).toString("base64url"), SECRET_AAD));
        await db
          .update(instanceTelemetry)
          // Another id: what was copied and what was granted were the old one's.
          .set({ serverSecret: fresh, callsGranted: false, callsAskedAt: null })
          .where(
            and(
              eq(instanceTelemetry.id, 1),
              stored ? eq(instanceTelemetry.serverSecret, stored) : isNull(instanceTelemetry.serverSecret),
            ),
          );
      }
      throw new Error("couldn't store this server's id");
    },
    async proof() {
      const [row] = await db
        .select({ sealed: instanceTelemetry.serverSecret, granted: instanceTelemetry.callsGranted })
        .from(instanceTelemetry)
        .where(eq(instanceTelemetry.id, 1));
      const secret = await open(row?.sealed ?? null);
      return row && secret ? { id: serverIdOf(secret), secret, granted: row.granted } : null;
    },
  };
}

const MINUTE_MS = 60_000;
/** After a copy the server asks each minute for so many, then in one of every `SLOW_ASK`, and stops `ASK_FOR_MS` after it. */
const FAST_ASKS = 60;
const SLOW_ASK = 15;
const ASK_FOR_MS = 7 * 24 * 60 * MINUTE_MS;
/** Whoever wants to ask sooner after a question than this gets that one's answer: presses in a row are one question. */
const ASK_GAP_MS = 10_000;

/**
 * `waiting`: the id was copied in the last 7 days and the service hasn't said yes. `outdated`: calls are on for this
 * server there, and off here until it is updated, as the switch was last read.
 */
export interface ServerIdView {
  id: string;
  waiting: boolean;
  outdated: boolean;
}

export interface ServerCalls {
  /** Asks nothing before a yes; after it, reads the switch as every other reader does. */
  view(): Promise<ServerIdView>;
  /** The owner copied the id: the 7 days start again, and the first question goes at once. Nothing with calls on. */
  copied(): Promise<ServerIdView>;
  /** Asks now, while `waiting`. */
  check(): Promise<ServerIdView>;
  /** Each minute's turn: asks when one is due. A failed question waits for the next turn. */
  askWhenDue(): Promise<void>;
}

export function createServerCalls(deps: {
  db: Database;
  identity: Pick<ServerIdentity, "id">;
  ask: () => Promise<VoiceServiceConfig>;
  /** The switch as last read, off without a question until the service said yes. */
  config: () => Promise<VoiceServiceConfig>;
  log?: { warn(message: string, data?: Record<string, unknown>): void };
  now?: () => Date;
}): ServerCalls {
  const { db } = deps;
  const now = () => (deps.now?.() ?? new Date()).getTime();
  let last: { at: number; answered: Promise<void> } | null = null;

  /** How long ago the id was copied, while there is still something to ask; null: nothing to ask. */
  const waitingFor = async () => {
    const [row] = await db
      .select({ granted: instanceTelemetry.callsGranted, copiedAt: instanceTelemetry.callsAskedAt })
      .from(instanceTelemetry)
      .where(eq(instanceTelemetry.id, 1));
    if (!row?.copiedAt || row.granted) return null;
    const ms = now() - row.copiedAt.getTime();
    return ms < ASK_FOR_MS ? ms : null;
  };
  const question = async () => {
    try {
      const { calls, outdated } = await deps.ask();
      // Outdated is a yes too: updated, the server finds its calls without another copy, however late that is.
      if (calls !== "on" && !outdated) return;
      await db.update(instanceTelemetry).set({ callsGranted: true }).where(eq(instanceTelemetry.id, 1));
      forgetVoiceConfig();
    } catch (error) {
      deps.log?.warn("couldn't ask whether this server has calls", { error: String(error) });
    }
  };
  const ask = () => {
    if (!last || now() - last.at >= ASK_GAP_MS) last = { at: now(), answered: question() };
    return last.answered;
  };
  const view = async () => ({
    id: await deps.identity.id(),
    waiting: (await waitingFor()) !== null,
    outdated: (await deps.config()).outdated === true,
  });
  const check = async () => {
    if ((await waitingFor()) !== null) await ask();
    return view();
  };
  return {
    view,
    check,
    async copied() {
      await deps.identity.id();
      await db
        .update(instanceTelemetry)
        .set({ callsAskedAt: new Date(now()) })
        .where(eq(instanceTelemetry.id, 1));
      return check();
    },
    async askWhenDue() {
      const ms = await waitingFor();
      if (ms === null) return;
      // Counted from the copy, not from the last question: a restart and several processes keep one rhythm.
      const minute = Math.round(ms / MINUTE_MS);
      if (minute >= FAST_ASKS && minute % SLOW_ASK !== 0) return;
      // The open page may have asked for this minute.
      if (!last || now() - last.at >= MINUTE_MS / 2) await ask();
    },
  };
}
