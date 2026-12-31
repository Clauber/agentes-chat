import { randomBytes } from "node:crypto";
import { createServerVoiceService, type KeyWrapper } from "@agenteschat/adapters";
import type { Config } from "@agenteschat/config";
import { type Database, eq, gt, or, schema } from "@agenteschat/db";
import {
  type CallsEngine,
  createServerCalls,
  createServerIdentity,
  isAgentesCloud,
  voiceConfig,
} from "@agenteschat/engine";
import type { Logger } from "./logger";
import { releaseOf } from "./version";
import { createVoiceBridgeApp } from "./voice-bridge/app";
import { createServerLinks, type ServerLinks } from "./voice-bridge/link";

/** How long after a call's end the voice service keeps what was said and hasn't reached its server. */
const WORDS_WAIT_MS = 10 * 60_000;

/**
 * Calls through agentes.chat's voice service (`CALLS_SERVICE_URL`, ADR 0298) on a self-hosted server with none of its
 * own; null anywhere else. The adapter is there from the start and says off until the service has said yes, so calls
 * come on without a restart.
 */
export function serverCallsOf(
  config: Config,
  deps: {
    db: Database;
    keyWrappers: () => KeyWrapper[];
    log: Logger;
    fetch?: typeof fetch;
    now?: () => Date;
    /** Another address for the calls' links than the service's, as tests need. */
    linksAt?: string;
  },
) {
  if (!config.CALLS_SERVICE_URL || config.VOICE_SERVICE_URL || isAgentesCloud(config.PUBLIC_URL)) return null;
  const { db, log } = deps;
  const url = config.CALLS_SERVICE_URL;
  const version = releaseOf(config);
  const identity = createServerIdentity(db, deps.keyWrappers);
  let links: ServerLinks | null = null;
  const voice = createServerVoiceService({
    url,
    version,
    proof: identity.proof,
    onCall: (callId) => links?.open(callId),
    fetch: deps.fetch,
    onFailure: (failure) => log.warn("voice service didn't answer", failure),
  });
  return {
    voice,
    calls: createServerCalls({
      db,
      identity,
      ask: voice.ask,
      config: () => voiceConfig({ voice }),
      log,
      now: deps.now,
    }),
    /**
     * Answers the service over the calls' links from here on. The calls a server that just started finds live, or
     * ended with words that may still wait there, get theirs at once.
     */
    async answer(engine: CallsEngine): Promise<ServerLinks> {
      const token = randomBytes(32).toString("base64url");
      const bridge = createVoiceBridgeApp(engine, token, version, log);
      const made = createServerLinks({ url: deps.linksAt ?? url, proof: identity.proof, bridge, token, log });
      links = made;
      const { calls } = schema;
      const open = await db
        .select({ id: calls.id })
        .from(calls)
        .where(or(eq(calls.state, "live"), gt(calls.endedAt, new Date(Date.now() - WORDS_WAIT_MS))))
        .catch((error: unknown) => {
          log.warn("couldn't read the calls to open links for", { error: String(error) });
          return [];
        });
      for (const { id } of open) made.open(id);
      return made;
    },
  };
}
