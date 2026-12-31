/**
 * The billing service as the browser reads it (`offer.json`, ADR 0079), in place of the network: its answer names
 * `plan`, once it is there when it is a promise, or nothing comes (`null`); `more`: the rest of what it says (`waiting`, or its list's `plans`). Returns what
 * puts the real one back.
 */
export function fakeBillingService(plan?: unknown, more?: object): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    const said = await plan;
    return said === null
      ? new Response("", { status: 502 })
      : Response.json({ offer: null, ...(said ? { plan: said } : {}), ...more });
  }) as unknown as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}
