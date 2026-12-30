import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { BROWSER_DEVICE_PATH } from "@agenteschat/adapters/browser-device";
import { deviceApi, exchange } from "../src/link";

const server = "https://app.example.com";
const token = `acbd_${"T".repeat(43)}`;
const code = `acbp_${"P".repeat(32)}`;

const watchFetch = () => spyOn(globalThis, "fetch");
let transport: ReturnType<typeof watchFetch>;
beforeEach(() => {
  transport = watchFetch();
});
afterEach(() => {
  transport.mockRestore();
});

test("exchange and authenticated calls omit ambient cookies, reject redirects and keep secrets out of URLs", async () => {
  const session = new AbortController();
  const api = deviceApi({ server, token }, session.signal);
  transport.mockResolvedValueOnce(Response.json({ token, browser: { id: "one" } }));
  expect((await exchange(server, code, "Browser")).token).toBe(token);
  transport.mockResolvedValueOnce(Response.json({ id: "one" }));
  await api.status();
  transport.mockResolvedValueOnce(Response.json({ offer: null }));
  // An older server answers with one offer and says nothing of plans.
  expect(await api.poll(new Map())).toEqual({ offers: [], ended: [], more: [] });
  transport.mockResolvedValueOnce(Response.json({ domains: null }));
  await api.begin("request");
  transport.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await api.answer("request", { ok: false, text: "Declined" });
  transport.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await api.pause(true);
  session.abort();
  transport.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await api.disconnect();
  const endpoints = [
    "POST pair",
    "GET status",
    "POST poll",
    "POST begin",
    "POST answer",
    "POST pause",
    "DELETE disconnect",
  ];
  expect(transport.mock.calls).toHaveLength(endpoints.length);
  for (const [i, [url, options]] of transport.mock.calls.entries()) {
    const [method, path] = endpoints[i]?.split(" ") ?? [];
    expect(url).toBe(`${server}${BROWSER_DEVICE_PATH}/${path}`);
    expect(options).toMatchObject({
      method,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    expect(new Headers(options?.headers).get("authorization")).toBe(i === 0 ? null : `Bearer ${token}`);
    if (path === "disconnect") expect(options?.signal?.aborted).toBe(false);
  }
});

test("a failed exchange never installs a malformed token, and only an authenticated 401 signals revocation", async () => {
  transport.mockResolvedValueOnce(Response.json({ token: "short", browser: { id: "one" } }));
  await expect(exchange(server, code, "My browser")).rejects.toThrow("invalid");
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(exchange(server, code, "My browser")).rejects.toThrow("invalid");
  const api = deviceApi({ server, token }, new AbortController().signal);
  for (const [status, issue] of [
    [400, "invalid"],
    [401, "revoked"],
    [403, "access"],
    [409, "expired"],
    [429, "slow"],
    [503, "offline"],
  ] as const) {
    transport.mockResolvedValueOnce(new Response(null, { status }));
    await expect(api.status()).rejects.toThrow(issue);
  }
});

test("a large file on a slow line gets there, and a small request nobody answers is given up soon", async () => {
  // A second passes in a millisecond.
  const native = AbortSignal.timeout.bind(AbortSignal);
  const clock = spyOn(AbortSignal, "timeout").mockImplementation((ms) => native(Math.ceil(ms / 1000)));
  transport.mockImplementation(((_: string, { signal }: RequestInit) => {
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    signal?.addEventListener("abort", () => reject(signal.reason));
    setTimeout(() => resolve(Response.json({ id: "file", title: "trip.mov" })), 120);
    return promise;
  }) as unknown as typeof fetch);
  const api = deviceApi({ server, token }, new AbortController().signal);
  const file = { name: "trip.mov", contentType: "video/quicktime", data: "A".repeat(6_990_508) };
  expect(await api.file("nina", file)).toMatchObject({ id: "file" });
  await expect(api.read("nina")).rejects.toThrow();
  clock.mockRestore();
});
