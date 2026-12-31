import { expect, test } from "bun:test";
import { type AccessInput, type AgentAccess, ApiError } from "../src";
import { levelIn } from "../src/lib/access-levels";
import { saveConnectionLevels } from "../src/lib/connection-levels";

const tree = (state: "granted" | "off"): AgentAccess => ({
  all: false,
  builtins: [],
  connectors: [{ connectionId: "gh", connector: "github", label: "GitHub", custom: false, state, scopes: [] }],
});

test("a server from before the one save gets each agent by itself, and one refused stops nobody else", async () => {
  const put: string[] = [];
  const refusal = new ApiError(403, "forbidden", "No");
  const api = {
    access: {
      setConnection: async () => {
        throw new ApiError(404, "not_found", "Not found");
      },
      get: async () => tree("off"),
      set: async (_org: string, agentId: string, input: AccessInput) => {
        if (agentId === "a3") throw refusal;
        put.push(agentId);
        return tree(input.connectors.gh ? "granted" : "off");
      },
    },
    scopes: { get: async () => [] },
  } as unknown as Parameters<typeof saveConnectionLevels>[0];
  const ids = Array.from({ length: 9 }, (_, i) => `a${i}`);
  const { saved, error } = await saveConnectionLevels(
    api,
    "org",
    "gh",
    ids.map((id) => ({ id, to: "write" as const })),
  );
  const others = ids.filter((id) => id !== "a3");
  expect(put.sort()).toEqual(others);
  expect(saved.map((s) => s.agentId).sort()).toEqual(others);
  expect(
    saved.map((s) => levelIn({ ...tree("off"), connectors: s.connection ? [s.connection] : [] }, "connector:gh")),
  ).toEqual(others.map(() => "write"));
  expect(error).toBe(refusal);
});
