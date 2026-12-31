import { afterEach, beforeEach, expect, test } from "bun:test";
import { and, eq, queryTrace, schema } from "@agenteschat/db";
import {
  ACCESS_REWRITE_MS,
  ACCESS_ROWS_A_DAY,
  keepAccessRecords,
  noteAccess,
  openAccessAddress,
  pruneAccessRecords,
  pruneOperatorEvents,
  writeAccess,
} from "@agenteschat/engine";
import { programOf } from "../src/http/access-from";
import { createLogger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import { personUpgrade } from "../src/realtime/ws";
import { mcp } from "./ai-apps";
import { type Browser, browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

const PASSWORD = "correct horse battery";
const TOKEN = "operator-token-for-tests-0123456789abcdef";
const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0";
const from = (userAgent: string, address = "203.0.113.7", more: Record<string, string> = {}) => ({
  "user-agent": userAgent,
  "x-forwarded-for": address,
  ...more,
});

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  keepAccessRecords(180, t.config.AGENTES_SECRET, true);
});
afterEach(async () => {
  keepAccessRecords(0, "");
  await t.close();
});

const rows = () => t.db.select().from(schema.accessRecords).orderBy(schema.accessRecords.firstAt);
const signIn = (b: Browser, headers: Record<string, string>, password = PASSWORD) =>
  b("/api/auth/sign-in/email", { json: { email: "ana@example.com", password }, headers });
/** Ana, signed up on Chrome, with a workspace and a request of hers written. */
async function ana() {
  const b = browser(t);
  const res = await b("/api/auth/sign-up/email", {
    json: { email: "ana@example.com", password: PASSWORD, name: "Ana" },
    headers: from(CHROME),
  });
  expect(res.status).toBe(200);
  const { orgId } = await seedOrg(b);
  expect((await b("/api/app/me", { headers: from(CHROME) })).status).toBe(200);
  await writeAccess(t.db, Date.now(), true);
  const [user] = await t.db.select().from(schema.users).where(eq(schema.users.email, "ana@example.com"));
  return { b, orgId, id: user?.id as string };
}
const recent = async (b: Browser) => {
  const res = await b("/api/app/me/sign-ins", { headers: from(CHROME) });
  expect(res.status).toBe(200);
  return (await res.json()) as { recent: Record<string, unknown>[]; refused: number };
};
const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 100 && !(await check()); i++) await Bun.sleep(10);
};

test("a signed-in request adds no query of its own, and its address is on record a minute later, never in the clear", async () => {
  const { b, id } = await ana();
  const count = async (headers: Record<string, string>) => {
    const store = { count: 0 } as Parameters<typeof queryTrace.run>[0];
    await queryTrace.run(store, () => b("/api/app/me", { headers }));
    return store.count;
  };
  const known = await count(from(CHROME));
  // An address never seen: the row is written by the minute's statement, not by the request.
  expect(await count(from(CHROME, "198.51.100.9"))).toBe(known);
  keepAccessRecords(0, "");
  expect(await count(from(CHROME, "198.51.100.10"))).toBe(known);
  keepAccessRecords(180, t.config.AGENTES_SECRET);
  await b("/api/app/me", { headers: from(CHROME, "198.51.100.11") });

  const before = (await rows()).length;
  await writeAccess(t.db);
  const after = await rows();
  expect(after.length).toBe(before + 1);
  expect(after.at(-1)).toMatchObject({ userId: id, way: "used", client: "web", program: "chrome", os: "windows" });
  expect(JSON.stringify(after)).not.toContain("198.51.100.11");
});

test("one row a day per address and program, with its first and last use, written again only when it moved", async () => {
  const { id } = await ana();
  await t.db.delete(schema.accessRecords);
  const noon = Date.parse("2026-12-10T12:00:00Z");
  const use = { address: "203.0.113.7", client: "web", program: "chrome", os: "windows", country: "BR" } as const;
  noteAccess(id, use, noon);
  expect(await writeAccess(t.db, noon)).toBe(1);
  noteAccess(id, use, noon + 60_000);
  expect(await writeAccess(t.db, noon + 60_000)).toBe(0);
  expect(await writeAccess(t.db, noon + ACCESS_REWRITE_MS)).toBe(1);
  expect(await writeAccess(t.db, noon + 3 * ACCESS_REWRITE_MS)).toBe(0);
  noteAccess(id, use, noon + 86_400_000);
  await writeAccess(t.db, noon + 86_400_000);
  const days = await rows();
  expect(days.map((r) => [r.day, r.firstAt.toISOString(), r.lastAt.toISOString()])).toEqual([
    ["2026-12-10", "2026-12-10T12:00:00.000Z", "2026-12-10T12:01:00.000Z"],
    ["2026-12-11", "2026-12-11T12:00:00.000Z", "2026-12-11T12:00:00.000Z"],
  ]);

  // The daily prune, by whole days.
  expect(await pruneAccessRecords(t.db, 180, Date.parse("2026-12-20T00:00:00Z"))).toBe(0);
  expect(await pruneAccessRecords(t.db, 180, Date.parse("2027-06-09T00:00:00Z"))).toBe(1);
  expect((await rows()).map((r) => r.day)).toEqual(["2026-12-11"]);
});

test("a client that changes its address with every request stops adding rows", async () => {
  const { id } = await ana();
  await t.db.delete(schema.accessRecords);
  for (let i = 0; i < ACCESS_ROWS_A_DAY + 40; i++)
    noteAccess(id, { address: `2001:db8::${i.toString(16)}`, client: "web", program: null, os: null, country: null });
  await writeAccess(t.db);
  expect((await rows()).length).toBe(ACCESS_ROWS_A_DAY);
});

test("a use that goes on is written again on the busiest day, whatever rows the day holds", async () => {
  const { id } = await ana();
  await t.db.delete(schema.accessRecords);
  const noon = Date.parse("2026-12-10T12:00:00Z");
  const all = (at: number) => {
    for (let i = 0; i < 300; i++)
      noteAccess(id, { address: `2001:db8::${i}`, client: "web", program: null, os: null, country: null }, at);
    return writeAccess(t.db, at);
  };
  expect(await all(noon)).toBe(300);
  expect(await all(noon + 3600_000)).toBe(300);
  expect(new Set((await rows()).map((r) => r.lastAt.getTime()))).toEqual(new Set([noon + 3600_000]));
});

test("no name an app gives itself, nor a value Postgres refuses, costs anybody else their records", async () => {
  const { id } = await ana();
  await t.db.delete(schema.accessRecords);
  const app = (program: string) => ({ address: null, client: "app" as const, program, os: null, country: null });
  noteAccess(id, app(`a${"😀".repeat(63)}`));
  noteAccess(id, app(`a${"😀".repeat(90)}b`));
  noteAccess(id, app(`a${"😀".repeat(90)}c`));
  // No column takes it: what a value this module never thought of does to the statement.
  noteAccess(id, { ...app("odd"), client: null as never });
  noteAccess("bia", { ...app("Claude Code"), address: "203.0.113.7" });
  expect(await writeAccess(t.db)).toBe(3);
  const kept = await rows();
  expect(kept.map((r) => [...r.program].length).sort((a, b) => a - b)).toEqual([11, 64, 80]);
  expect(kept.map((r) => r.userId)).toContain("bia");
  // Refused for good: it isn't tried every minute.
  expect(await writeAccess(t.db)).toBe(0);
});

test("a live connection and Better Auth's own routes are on record too", async () => {
  const { b, orgId } = await ana();
  await t.db.delete(schema.accessRecords);
  const headers = (address: string) =>
    new Headers({ ...from(CHROME, address), cookie: b.cookie(), origin: t.config.PUBLIC_URL });
  const req = new Request(`${t.config.PUBLIC_URL}/api/ws?orgId=${orgId}`, { headers: headers("198.51.100.88") });
  const origins = new Set([new URL(t.config.PUBLIC_URL).origin]);
  expect(await personUpgrade({ auth: t.auth, db: t.db }, origins, req, orgId)).not.toBeInstanceOf(Response);
  expect((await b("/api/auth/get-session", { headers: from(CHROME, "198.51.100.89") })).status).toBe(200);
  await writeAccess(t.db, Date.now(), true);
  const seen = (await rows()).map((r) => openAccessAddress(t.config.AGENTES_SECRET, r.userId, r.address));
  expect(seen.sort()).toEqual(["198.51.100.88", "198.51.100.89"]);
});

test("a call with a token that acts for a person is on record under the token's name", async () => {
  const { b, orgId } = await ana();
  const made = await b(`/api/app/organizations/${orgId}/tokens`, {
    json: { name: "Build script", access: "read", expiresInDays: 90 },
  });
  const { secret } = (await made.json()) as { secret: string };
  await t.db.delete(schema.accessRecords);
  await mcp(t, secret, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  await writeAccess(t.db);
  expect((await rows()).filter((r) => r.client === "app")).toMatchObject([{ program: "Build script", way: "used" }]);
});

test("the desktop app's own requests are the desktop's, though they say mobile", () => {
  expect(programOf("ureq/2.12.1", "mobile")).toEqual({ client: "desktop", program: null, os: null });
  expect(programOf("agentes/1 CFNetwork/3826 Darwin/25.0.0", "mobile").client).toBe("phone");
});

test("the person sees how each sign-in happened and how many tries were refused, and nobody else's", async () => {
  const { b } = await ana();
  expect((await signIn(browser(t), from(FIREFOX, "198.51.100.9", { "cf-ipcountry": "PT" }))).status).toBe(200);
  for (let i = 0; i < 3; i++) expect((await signIn(browser(t), from(FIREFOX), "not it at all")).status).toBe(401);
  await until(async () => (await rows()).some((r) => r.way === "failed" && r.times === 3));

  const mine = await recent(b);
  expect(mine.refused).toBe(3);
  expect(mine.recent).toMatchObject([
    {
      client: "web",
      program: "firefox",
      os: "linux",
      address: "198.51.100.9",
      country: "PT",
      countryName: "Portugal",
      way: "password",
    },
    {
      client: "web",
      program: "chrome",
      os: "windows",
      address: "203.0.113.7",
      country: null,
      countryName: null,
      way: "password",
    },
  ]);
  expect(Object.keys(mine.recent[0] ?? {})).not.toContain("userId");

  const leo = browser(t);
  await signUp(leo, "leo@example.com");
  expect(await recent(leo)).toMatchObject({ refused: 0, recent: [{ way: "password", program: null }] });
});

test("a country is kept only from the proxy this server trusts for it, and only for a public address", async () => {
  const { b, id } = await ana();
  await t.db.delete(schema.accessRecords);
  const signInFrom = (address: string) =>
    signIn(browser(t), from(FIREFOX, address, { "cf-ipcountry": "PT" })).then((res) => expect(res.status).toBe(200));
  const countries = async () => (await recent(b)).recent.map((r) => [r.address, r.countryName]);
  await signInFrom("192.168.1.20");
  await signInFrom("198.51.100.9");
  // Without `COUNTRY_FROM_CLOUDFLARE`, whoever signs in could have written the header.
  keepAccessRecords(180, t.config.AGENTES_SECRET);
  await signInFrom("198.51.100.10");
  await until(async () => (await rows()).length === 3);
  await t.db.update(schema.users).set({ locale: "pt-BR" }).where(eq(schema.users.id, id));
  expect((await countries()).filter(([address]) => address !== "203.0.113.7")).toEqual([
    ["198.51.100.10", null],
    ["198.51.100.9", "Portugal"],
    ["192.168.1.20", null],
  ]);
});

test("a phone handed a sign-in shows once, when it was, and each device knows its own", async () => {
  const { b } = await ana();
  // The browser's session is from before the records.
  await t.db.delete(schema.accessRecords);
  await t.db.update(schema.sessions).set({ createdAt: new Date(Date.now() - 40 * 86_400_000) });
  const { token } = (await (await b("/api/app/phone-sign-in", { json: {} })).json()) as { token: string };
  const app = { ...from("agentes/1 CFNetwork/3826 Darwin/25.0.0"), "x-agentes-client": "mobile" };
  const phone = browser(t);
  const redeemed = await phone("/api/auth/sign-in/one-time-token", {
    json: { token },
    origin: null,
    headers: { ...app, "expo-origin": "agenteschat://" },
  });
  expect(redeemed.status).toBe(200);
  const lines = async (who: Browser, headers: Record<string, string>) => {
    const res = await who("/api/app/me/sign-ins", { headers, ...(who === phone ? { origin: null } : {}) });
    const { recent: list } = (await res.json()) as {
      recent: { client: string; way: string | null; current: boolean }[];
    };
    return list.map((r) => [r.client, r.way ?? "before", r.current]);
  };
  expect(await lines(phone, app)).toEqual([
    ["phone", "device", true],
    ["web", "before", false],
  ]);
  expect(await lines(b, from(CHROME))).toEqual([
    ["phone", "device", false],
    ["web", "before", true],
  ]);
});

test("a session from before the records still shows, its way unknown", async () => {
  const { b } = await ana();
  await t.db.delete(schema.accessRecords);
  const { recent: list } = await recent(b);
  expect(list).toMatchObject([{ program: "chrome", os: "windows", way: null }]);
});

test("a sign-in from a program new to the account is told once a day, in the inbox and by email", async () => {
  const { orgId } = await ana();
  const told = async () => ({
    rows: await t.db.select().from(schema.notifications).where(eq(schema.notifications.kind, "new_sign_in")),
    mails: await t.db
      .select({ payload: schema.outbox.payload })
      .from(schema.outbox)
      .where(and(eq(schema.outbox.kind, "email.send")))
      .then((jobs) =>
        jobs
          .map((j) => j.payload as { template: Record<string, unknown>; to: string[] })
          .filter((p) => p.template.kind === "new_sign_in"),
      ),
  });
  // The same browser and system, on another network: nothing to say.
  await signIn(browser(t), from(CHROME.replace("142", "143"), "198.51.100.20"));
  expect(await told()).toEqual({ rows: [], mails: [] });

  await signIn(browser(t), from(FIREFOX, "198.51.100.9"));
  const first = await told();
  expect(first.rows).toHaveLength(1);
  expect(first.rows[0]).toMatchObject({ orgId, latest: { browser: "firefox", os: "linux", ip: "198.51.100.9" } });
  expect(first.mails).toHaveLength(1);
  expect(first.mails[0]).toMatchObject({
    to: ["ana@example.com"],
    template: { program: "firefox", os: "linux", address: "198.51.100.9" },
  });
  expect(String(first.mails[0]?.template.url)).toEndWith(`/org/${orgId}/settings/account?account=sign-ins`);

  // Known from now on, and a second new program the same day stays in the list alone.
  await signIn(browser(t), from(FIREFOX, "198.51.100.9"));
  await signIn(browser(t), from("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/142.0 Edg/142.0"));
  const later = await told();
  expect([later.rows.length, later.mails.length]).toEqual([1, 1]);
});

test("signing out the other devices ends their sessions and their pushes, and keeps this one's", async () => {
  const { b, id } = await ana();
  const other = browser(t);
  await signIn(other, from(FIREFOX));
  const register = async (who: Browser, n: string) => {
    const device = { token: n.repeat(64), platform: "ios", locale: "en", appId: "chat.agentes.app" };
    expect((await who("/api/app/push/devices", { json: device })).status).toBe(204);
    const activity = { installId: n, widgetsDir: "file:///widgets" };
    expect((await who("/api/app/push/live-activity", { json: activity })).status).toBe(204);
  };
  await register(b, "a");
  await register(other, "b");
  // One from before phones said their session: whose it is can't be told.
  const old = { userId: id, token: "c".repeat(64), platform: "ios" as const, locale: "en" };
  await t.db.insert(schema.pushDevices).values(old);

  expect((await b("/api/app/me/sessions", { method: "DELETE" })).status).toBe(204);
  expect((await other("/api/app/me")).status).toBe(401);
  expect((await b("/api/app/me")).status).toBe(200);
  expect((await t.db.select().from(schema.pushDevices)).map((d) => d.token)).toEqual(["a".repeat(64)]);
  expect((await t.db.select().from(schema.liveActivityDevices)).map((d) => d.installId)).toEqual(["a"]);
});

test("records outlive the account; an operator reads one account and a period, and the read is in the events first", async () => {
  const { id } = await ana();
  await t.db.delete(schema.organizationMembers).where(eq(schema.organizationMembers.userId, id));
  await t.db
    .delete(schema.users)
    .where(eq(schema.users.id, id))
    .catch(() => undefined);
  const READ = "operator-read-token-for-tests-0123456789";
  const app = createOperatorApp(
    { db: t.db, config: t.config, version: "test", log: createLogger("error") },
    TOKEN,
    READ,
  );
  const ask = (query: Record<string, string>, token = TOKEN) =>
    app.request(`/api/operator/v1/review/users/${id}/access-records?${new URLSearchParams(query)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
  const period = {
    from: new Date(Date.now() - 3600_000).toISOString(),
    to: new Date(Date.now() + 3600_000).toISOString(),
  };
  const why = { reason: "Court order 12", operator: "ops@example.com" };
  expect((await ask(period)).status).toBe(400);
  expect((await ask({ ...period, ...why }, READ)).status).toBe(403);
  const viewed = () =>
    t.db.select().from(schema.operatorEvents).where(eq(schema.operatorEvents.type, "access_records.viewed"));
  expect(await viewed()).toHaveLength(0);

  const res = await ask({ ...period, ...why });
  expect(res.status).toBe(200);
  const { records } = (await res.json()) as { records: { address: string; way: string }[] };
  expect(records.map((r) => r.way)).toContain("used");
  expect(records.every((r) => r.address === "203.0.113.7" || r.address === null)).toBe(true);
  expect(await viewed()).toMatchObject([{ userId: id, data: why }]);
  // Who read them stays while they do, past the 90 days of any other event.
  await t.db.update(schema.operatorEvents).set({ createdAt: new Date(Date.now() - 100 * 86_400_000) });
  await pruneOperatorEvents(t.db, undefined, 180);
  expect(await viewed()).toHaveLength(1);
  expect(await t.db.select().from(schema.operatorEvents)).toHaveLength(1);
  const past = { from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" };
  expect(await (await ask({ ...past, ...why })).json()).toEqual({ records: [], truncated: false });
});

test("with 0 days nothing is kept or told", async () => {
  const { b } = await ana();
  await t.db.delete(schema.accessRecords);
  keepAccessRecords(0, "");
  await signIn(browser(t), from(FIREFOX));
  await signIn(browser(t), from(FIREFOX), "not it at all");
  await b("/api/app/me", { headers: from(CHROME) });
  await writeAccess(t.db, Date.now(), true);
  await Bun.sleep(50);
  expect(await rows()).toEqual([]);
});
