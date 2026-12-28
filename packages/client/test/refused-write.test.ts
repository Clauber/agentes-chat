import { expect, test } from "bun:test";
import type { ApiError } from "../src/api/http";
import { createHttpApi } from "../src/api/http-client";

/** A server that holds a message back until the person's yes (ADR 0346). */
function heldServer() {
  const server = { allowed: false, sent: [] as string[] };
  const fetch = async (path: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({});
    if (!server.allowed) return Response.json({ error: { code: "ai.sharing", message: "Not yet" } }, { status: 403 });
    server.sent.push(`${path} ${init.body instanceof FormData ? "form" : init.body}`);
    return Response.json({ id: "m1" });
  };
  return { server, fetch };
}

test("a message held back goes once the person allows it, as it was written", async () => {
  const { server, fetch } = heldServer();
  let asked = 0;
  const api = createHttpApi({
    fetch,
    onRefused: async (error) => {
      asked += 1;
      server.allowed = true;
      return error.code === "ai.sharing";
    },
  });
  await api.chat.post("o1", "c1", { body: "olá", clientId: "k1" });
  expect(asked).toBe(1);
  expect(server.sent).toHaveLength(1);
  expect(server.sent[0]).toContain("olá");
});

test("without the yes it stays refused, asked once and never sent", async () => {
  const { server, fetch } = heldServer();
  let asked = 0;
  const api = createHttpApi({
    fetch,
    onRefused: async () => {
      asked += 1;
      return false;
    },
  });
  const error = await api.chat.post("o1", "c1", { body: "olá", clientId: "k1" }).catch((e: ApiError) => e);
  expect((error as ApiError).code).toBe("ai.sharing");
  expect(asked).toBe(1);
  expect(server.sent).toEqual([]);
});
