import { afterEach, expect, test } from "bun:test";
import { createMemoryPubSub } from "@agenteschat/adapters";
import { enqueue, sharingAsked, withSharingAsked } from "@agenteschat/engine";
import { createLogger } from "../src/logger";
import { startWorkers } from "../src/workers";
import { createTestServer, type TestServer } from "./harness";

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

test("a job woken by a phone's request isn't held as that phone's: it may be anybody's (ADR 0346)", async () => {
  const server = await createTestServer();
  t = server;
  const seen: boolean[] = [];
  const workers = startWorkers({
    db: server.db,
    handlers: { "test.job": async () => void seen.push(sharingAsked()) },
    pubsub: createMemoryPubSub(),
    builtInDatabase: true,
    log: createLogger("error"),
  });
  try {
    await Bun.sleep(300);
    await enqueue(server.db, { orgId: null, kind: "test.job", payload: {} });
    withSharingAsked(true, () => workers.wakeAll());
    for (let n = 0; n < 100 && seen.length === 0; n++) await Bun.sleep(20);
    expect(seen).toEqual([false]);
  } finally {
    workers.stop();
    await Bun.sleep(200);
  }
});
