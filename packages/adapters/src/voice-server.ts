import { withoutTrailingSlashes } from "./product-analytics";
import { createVoiceService, type VoiceService, type VoiceServiceConfig, VoiceServiceError } from "./voice-service";

/**
 * Calls on a self-hosted server through agentes.chat's voice service (ADR 0298): the service of `VOICE_SERVICE_URL`,
 * spoken to with the server's own id and proof in place of a token, and with that id in place of a workspace's.
 */

/**
 * The protocol this server speaks with the service, told with every request and with a link's opening; the service
 * serves a range of them. Not the app's version: raised by one only with a change of the links' frames, or of what is
 * asked or answered, that an older or newer service couldn't take.
 */
export const SERVICE_PROTOCOL = 1;

/** What the server shows the service, and whether the service ever turned calls on for it. */
export type ServerProof = { id: string; secret: string; granted: boolean };

/** While the service never said yes. `ownAiOrgs`: its agents never think on the server's model for calls. */
const OFF: VoiceServiceConfig = { calls: "off", orgs: [], ownAiOrgs: "all" };
const ASK_TIMEOUT_MS = 5000;
/** After a switch that couldn't be read, nobody asks for it again until then. */
const CONFIG_RETRY_MS = 15_000;

/** Whether the range the service says it serves (`{oldest, newest}`) starts past this server's. Anything else says nothing. */
function outdatedFor(range: unknown): boolean {
  const { oldest, newest } = (range ?? {}) as { oldest?: unknown; newest?: unknown };
  return Number.isInteger(oldest) && Number.isInteger(newest) && SERVICE_PROTOCOL < (oldest as number);
}

export type ServerVoiceService = VoiceService & {
  /** Asks the service, once and whatever it said before, whether this server has calls. */
  ask(): Promise<VoiceServiceConfig>;
};

export function createServerVoiceService(options: {
  url: string;
  /** This server's version, told with the question alone. */
  version: string;
  /** Read at each request; null: the server has no id. Without `granted` nothing but the question is sent. */
  proof: () => Promise<ServerProof | null>;
  /**
   * The service has, or may still have, something for this server about this call: make sure of the call's link. Told
   * after each success of what opens the call or brings someone into it, and after its end however that was answered,
   * since the last words may still wait there.
   */
  onCall?: (callId: string) => void;
  fetch?: typeof fetch;
  onFailure?: Parameters<typeof createVoiceService>[0]["onFailure"];
}): ServerVoiceService {
  const base = withoutTrailingSlashes(options.url);
  const http = options.fetch ?? fetch;
  const version = options.version.replace(/[^0-9A-Za-z.+-]/g, "").slice(0, 40);
  const send = (url: string, { id, secret }: ServerProof, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${id}.${secret}`);
    headers.set("x-agentes-protocol", String(SERVICE_PROTOCOL));
    if (headers.has("x-agentes-org")) headers.set("x-agentes-org", id);
    // Followed, a redirect would take what is said in a call to an address nobody chose, in the clear or in this network.
    return http(url, { ...init, headers, redirect: "error" });
  };
  const granted = async () => {
    const proof = await options.proof();
    if (!proof?.granted) throw new VoiceServiceError("the voice service has no calls for this server", 0);
    return proof;
  };
  const ask = async () => {
    const proof = await options.proof();
    if (!proof) throw new VoiceServiceError("this server has no id for the voice service", 0);
    const res = await send(`${base}/v1/config`, proof, {
      headers: version ? { "x-agentes-version": version } : {},
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
    if (!res.ok) throw new VoiceServiceError(`voice service GET /v1/config: ${res.status}`, res.status);
    const { protocol, ...answer } = (await res.json()) as VoiceServiceConfig & { protocol?: unknown };
    return { ...answer, outdated: answer.calls !== "on" && outdatedFor(protocol) };
  };
  let failedAt = 0;
  const service = createVoiceService({
    url: base,
    // Each request's proof takes its place.
    token: "unused",
    fetch: (async (url: string, init?: RequestInit) => send(url, await granted(), init)) as typeof fetch,
    onFailure: options.onFailure,
  }) as VoiceService;
  const thenLink = async <T>(callId: string, asked: Promise<T>): Promise<T> => {
    const answer = await asked;
    options.onCall?.(callId);
    return answer;
  };

  return {
    ...service,
    ask,
    async config() {
      // Every reader comes back until one has an answer: a service that refuses would be asked by all of them.
      const started = Date.now();
      if (started - failedAt < CONFIG_RETRY_MS) throw new VoiceServiceError("the voice service was away just now", 0);
      if (!(await options.proof())?.granted) return OFF;
      try {
        return { ...(await ask()), rejoins: true };
      } catch (error) {
        failedAt = Date.now();
        const status = error instanceof VoiceServiceError ? error.status : 0;
        const ms = failedAt - started;
        options.onFailure?.({ method: "GET", path: "/v1/config", status, ms, error: (error as Error).message });
        throw error;
      }
    },
    // The service refuses a call whose body names another than the header.
    createCall: async (input) => thenLink(input.callId, service.createCall({ ...input, orgId: (await granted()).id })),
    token: (orgId, callId, input) => thenLink(callId, service.token(orgId, callId, input)),
    media: (orgId, callId, input) => thenLink(callId, service.media(orgId, callId, input)),
    addAgent: (orgId, callId, input) => thenLink(callId, service.addAgent(orgId, callId, input)),
    endCall: (orgId, callId) => service.endCall(orgId, callId).finally(() => options.onCall?.(callId)),
  };
}
