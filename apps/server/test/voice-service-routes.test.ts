import { expect, test } from "bun:test";
import { createFakeVoiceService } from "@agenteschat/adapters";
import { createVoiceApp } from "../src/voice-service/app";

const token = "s".repeat(32);
const orgId = "11111111-1111-4111-8111-111111111111";
const callId = "22222222-2222-4222-8222-222222222222";

test("only health answers without a token, and a caller cannot create a room for another workspace", async () => {
  const service = createFakeVoiceService();
  const app = createVoiceApp(service, token);
  expect((await app.request("/v1/health")).status).toBe(200);
  expect((await app.request("/v1/config")).status).toBe(401);
  const request = (org: string) =>
    app.request("/v1/calls", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "x-agentes-org": org, "content-type": "application/json" },
      body: JSON.stringify({ callId, orgId, kind: "dm", title: "Test call" }),
    });
  expect((await request(callId)).status).toBe(403);
  expect(service.rooms.size).toBe(0);
  expect((await request(orgId)).status).toBe(200);
  expect(service.rooms.has(callId)).toBe(true);
});
