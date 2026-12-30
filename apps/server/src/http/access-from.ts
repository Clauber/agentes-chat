import { isIP } from "node:net";
import { systemOfUserAgent } from "@agenteschat/client/lib/machines";
import { browserOf } from "@agenteschat/client/lib/problem-report";
import type { AccessFrom } from "@agenteschat/engine";
import { isInternal, requestIp } from "./client-ip";

/** The phone app's own requests: React Native names only its platform's network library. */
const PHONE_AGENT = /CFNetwork|okhttp/i;
/** The desktop app's own requests, outside its window: they say `mobile`, the only client that needs no `Origin`. */
const DESKTOP_AGENT = /^ureq\//;

/** What a User-Agent (and the apps' own `X-Agentes-Client`) says made a request; never the whole string. */
export function programOf(userAgent: string, client?: string | null): Pick<AccessFrom, "client" | "program" | "os"> {
  if (DESKTOP_AGENT.test(userAgent)) return { client: "desktop", program: null, os: null };
  if (client === "mobile" || (!client && PHONE_AGENT.test(userAgent))) {
    const os = /CFNetwork/i.test(userAgent) ? "iOS" : /okhttp/i.test(userAgent) ? "Android" : null;
    return { client: "phone", program: null, os: systemOfUserAgent(userAgent) ?? os };
  }
  const os = systemOfUserAgent(userAgent);
  if (client === "desktop") return { client: "desktop", program: null, os };
  return { client: "web", program: browserOf(userAgent)?.name ?? null, os };
}

/**
 * Where a request came from and with what, for the access records (ADR 0353): the address every rate limit counts
 * (`requestIp`), and the country Cloudflare in front says it is in, never one of an address with no place on the internet.
 * Not behind Cloudflare that header is the client's own word, so the records keep it only with `COUNTRY_FROM_CLOUDFLARE`.
 */
export function accessFrom(headers: Headers, trustedProxies: readonly string[] | undefined): AccessFrom {
  const address = requestIp(headers, trustedProxies);
  const country = headers.get("cf-ipcountry") ?? "";
  const placed = isIP(address) !== 0 && !isInternal(address) && /^[A-Z]{2}$/.test(country) && country !== "XX";
  return {
    ...programOf(headers.get("user-agent") ?? "", headers.get("x-agentes-client")),
    address: address === "unknown" ? null : address,
    country: placed ? country : null,
  };
}
