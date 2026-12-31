import { expect, test } from "bun:test";
import { freePort } from "./free-port";

test("another server given port 0 never gets the port freePort hands out", () => {
  const port = freePort();
  let taken = false;
  for (let i = 0; i < 40_000 && !taken; i++) {
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    taken = server.port === port;
    void server.stop(true);
  }
  expect(taken).toBe(false);
});
