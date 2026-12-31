import { afterEach, expect, test } from "bun:test";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

/** The widget on a phone's Home Screen reads its person's agents with a key of its own (ADR 0307). */

let t: TestServer;
afterEach(async () => {
  const current = t;
  t = undefined as unknown as TestServer;
  await current?.close();
});

const TEAM = "/api/app/home-widget/team?w=364&h=170&tz=America/Sao_Paulo";
const withKey = (key: string, path = TEAM) =>
  t.app.request(path, { headers: { authorization: `Bearer ${key}`, "accept-language": "pt-BR" } });

test("the widget's key reads the team until its session ends, and opens nothing else", async () => {
  t = await createTestServer();
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  await seedOrg(owner);
  const { key } = (await (await owner("/api/app/home-widget/key", { method: "POST", json: {} })).json()) as {
    key: string;
  };

  const res = await withKey(key);
  expect(res.status).toBe(200);
  const team = (await res.json()) as { moments: { title: string; scene: string }[]; scenes: Record<string, unknown> };
  expect(team.moments[0]?.title).toBe("Tudo quieto");
  expect(team.scenes).toHaveProperty(team.moments[0]?.scene ?? "");

  for (const path of ["/api/app/me", "/api/app/watch"]) expect((await withKey(key, path)).status).toBe(401);
  // One changed letter of the session or of its proof is no key.
  const [session = "", proof = ""] = key.split(".");
  for (const forged of [`${session}x.${proof}`, `${session}.${proof.slice(1)}A`, "", "ahw_."])
    expect((await withKey(forged)).status).toBe(401);

  expect((await owner("/api/auth/sign-out", { json: {} })).status).toBe(200);
  expect((await withKey(key)).status).toBe(401);
});
