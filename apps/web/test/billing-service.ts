/**
 * The billing service as the browser reads it (`offer.json`, ADR 0079), in place of the network: its answer names
 * `plan`, or nothing comes (`null`). Returns what puts the real one back.
 */
export function fakeBillingService(plan?: unknown): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    plan === null
      ? new Response("", { status: 502 })
      : Response.json({ offer: null, ...(plan ? { plan } : {}) })) as unknown as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}
