import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { eq, schema } from "@agenteschat/db";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

// ADR 0278 §9: one address per site for everyone, kept by every cache on the way; the server asks a site only for a
// well-known one someone signed in looked at, or one people named.

let t: TestServer;
afterEach(() => t?.close());

const PNG = readFileSync(new URL("../../web/public/icon-512.png", import.meta.url));

/** 16×16 on see-through ground. */
const BLACK_DISC =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJklEQVR4nGNgGLbgPx5MkWaChhCjGa8howYMhjBgoFQzMYYMMgAAVf9slGGlqPEAAAAASUVORK5CYII=";

function fakeWeb() {
  const asked: string[] = [];
  const http = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    asked.push(url);
    if (url === "https://x.com/favicon.ico") return new Response(PNG, { headers: { "content-type": "image/png" } });
    return new Response("not here", { status: 404 });
  }) as typeof fetch;
  return { http, asked };
}

test("GET /api/site-icons/<domain>.webp: a picture for everyone, a day in every cache, an ETag; nothing else asks a site", async () => {
  const web = fakeWeb();
  t = await createTestServer({
    env: { ALLOW_SIGNUP: "true" },
    http: web.http,
    resolveHost: async () => ["93.184.216.34"],
  });
  const anyone = browser(t);
  const icon = (b: typeof anyone, domain: string, headers: Record<string, string> = {}, query = "") =>
    b(`/api/site-icons/${domain}.webp${query}`, { headers });

  // Not a site's registrable domain: no picture, and no site is asked.
  for (const odd of ["docs.x.com", "10.0.0.1", "localhost", "printer.local", "com.br", "x.com%2fa"]) {
    expect([odd, (await icon(anyone, odd)).status]).toEqual([odd, 404]);
  }
  // A site nobody named, looked at by anyone: none yet, and nothing kept that would hide it once it comes.
  const unnamed = await icon(anyone, "unheard-of-example.com");
  expect(unnamed.status).toBe(404);
  expect(unnamed.headers.get("cache-control")).toBe("no-store");
  // A well-known one, by someone signed out: still nothing asked.
  await icon(anyone, "x.com");
  await Bun.sleep(50);
  expect(web.asked).toEqual([]);

  const person = browser(t);
  await signUp(person, "owner@example.com");
  expect((await icon(person, "x.com")).status).toBe(404);
  let res = await icon(person, "x.com");
  for (let i = 0; i < 100 && res.status !== 200; i++) {
    await Bun.sleep(20);
    res = await icon(person, "x.com");
  }
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/webp");
  expect(res.headers.get("cache-control")).toBe(
    "public, max-age=86400, stale-while-revalidate=604800, stale-if-error=604800",
  );
  expect(res.headers.get("set-cookie")).toBeNull();
  const etag = res.headers.get("etag") ?? "";
  expect(etag).toMatch(/^".+"$/);
  expect((await res.arrayBuffer()).byteLength).toBeLessThan(8 * 1024);
  // The same for anyone, signed in or not, and a tag that didn't change costs nothing.
  expect((await icon(anyone, "x.com")).status).toBe(200);
  expect((await icon(anyone, "x.com", { "if-none-match": `W/${etag}` })).status).toBe(304);
  // Drawn for a surface: this icon has its own ground, so it is the same file; a surface nobody knows is ignored.
  for (const query of ["?on=dark", "?on=light", "?on=blue"])
    expect((await icon(anyone, "x.com", {}, query)).headers.get("etag")).toBe(etag);
  // Only x.com itself was ever asked, by its domain.
  expect(new Set(web.asked.map((u) => new URL(u).hostname))).toEqual(new Set(["x.com", "www.x.com"]));

  // A site someone named once, resting since: looked at by a signed-in reader (an agent's link to it), it is served
  // and stays resting, so its site never learns the link was read.
  const long = new Date(Date.now() - 40 * 24 * 3600_000);
  const image = Buffer.from(await (await icon(anyone, "x.com")).arrayBuffer()).toString("base64");
  await t.db
    .insert(schema.siteIcons)
    .values({ domain: "resting-example.com", image, checkedAt: long, wantedAt: long, dueAt: null });
  const asked = web.asked.length;
  expect((await icon(person, "resting-example.com")).status).toBe(200);
  await Bun.sleep(50);
  expect(web.asked).toHaveLength(asked);
  const [row] = await t.db.select().from(schema.siteIcons).where(eq(schema.siteIcons.domain, "resting-example.com"));
  expect([row?.dueAt, row?.wantedAt]).toEqual([null, long]);

  // A black mark on see-through ground: turned for a dark surface, its own tag with it.
  await t.db.insert(schema.siteIcons).values({
    domain: "black-example.com",
    image: BLACK_DISC,
    checkedAt: long,
    wantedAt: long,
    dueAt: null,
  });
  const tags = await Promise.all(
    ["", "?on=light", "?on=dark"].map(async (q) =>
      (await icon(anyone, "black-example.com", {}, q)).headers.get("etag"),
    ),
  );
  expect(tags[1]).toBe(tags[0] as string);
  expect(tags[2]).not.toBe(tags[0] as string);
});

test("a connected server's own icon: kept for good as its file, a day once drawn for a surface", async () => {
  t = await createTestServer();
  const person = browser(t);
  await signUp(person, "owner@example.com");
  const { orgId } = await seedOrg(person);
  const file = `${crypto.randomUUID()}/0123456789abcdef.png`;
  await t.adapters.platformBlobs.put(`orgs/${orgId}/connector-icons/${file}`, Buffer.from(BLACK_DISC, "base64"), {
    contentType: "image/png",
  });
  const kept = async (query: string) => {
    const res = await person(`/api/app/connector-icons/${orgId}/${file}${query}`);
    return [res.headers.get("content-type"), res.headers.get("cache-control")];
  };
  expect(await kept("")).toEqual(["image/png", "private, max-age=31536000, immutable"]);
  expect(await kept("?on=light")).toEqual(["image/png", "private, max-age=86400"]);
  expect(await kept("?on=dark&v=1")).toEqual(["image/webp", "private, max-age=86400"]);
});
