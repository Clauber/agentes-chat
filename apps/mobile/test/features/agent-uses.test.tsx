import { describe, expect, test } from "bun:test";
import { type ApiClient, ApiError, type MailAccount } from "@agenteschat/client";
import { defaultPolicy } from "@agenteschat/client/lib/mail";
import { createFakeApi } from "../../../web/test/fake-api";
import {
  ADA_ID,
  asked,
  controls,
  type FakeState,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  settle,
  show,
  until,
  words,
} from "../render";

const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");

const page = <AgentProfileScreen id={ADA_ID} />;

/** A workspace with these apps connected, by name: Ada uses `uses` whole, `mine` are my own she uses, `free` not yet. */
async function connected(apps: { uses?: string[]; mine?: string[]; free?: string[] }, state = seedState()) {
  state.connections = [];
  const api = createFakeApi(state);
  const connect = (label: string, personal: boolean, initialAgentIds: string[]) =>
    api.customConnectors.connect(ORG_ID, {
      serverUrl: `https://${label.toLowerCase()}.example.com/mcp`,
      label,
      apiKey: "made-up",
      returnTo: "/",
      personal,
      initialAgentIds,
    });
  for (const label of apps.uses ?? []) await connect(label, false, [ADA_ID]);
  for (const label of apps.free ?? []) await connect(label, false, []);
  // A person's own goes to the agents they answer for.
  const ada = state.agents.find((a) => a.id === ADA_ID);
  // What asks in an app is its sheet's to test (`agent-app-sheet.test.tsx`).
  if (ada) ada.approvalsLevel = "never";
  if (apps.mine && ada) ada.ownerUserId = state.me?.user.id ?? null;
  for (const label of apps.mine ?? []) await connect(label, true, [ADA_ID]);
  return { state, access: api.access, customConnectors: api.customConnectors };
}

type Workspace = Awaited<ReturnType<typeof connected>>;

const draw = ({ state, access, customConnectors }: Workspace, server?: (api: ApiClient) => void) =>
  show(page, {
    state,
    server: (api) => {
      Object.assign(api, { access, customConnectors });
      server?.(api);
    },
  });

/** What stands between "Can use" and "Thinks with", in order. */
const section = () => {
  const all = controls();
  const from = all.findIndex((name) => name.startsWith("What they do")) + 1;
  return all.slice(
    from,
    all.findIndex((name) => name.startsWith("Thinks with")),
  );
};
/** Another level for an app, in the sheet its row opens. */
const pick = async (app: RegExp, level: string) => {
  await press(app);
  await press(/^Level, |^Access, /);
  await press(level);
  await press("Close");
  await settle();
};
const saves = (state: FakeState) => asked(state, "access.set");
const BUILTIN = "Built-in tools, 2 of 5";

/** A server that saves only when `let go`. */
const held = (access: ApiClient["access"]) => {
  const waiting: (() => void)[] = [];
  const set: ApiClient["access"]["set"] = async (...args) => {
    await new Promise<void>((go) => waiting.push(go));
    return access.set(...args);
  };
  return { access: { ...access, set }, letGo: () => waiting.shift()?.() };
};

describe("what an agent may use, on its page", () => {
  test("two levels picked one right after the other show at once and are both saved", async () => {
    const made = await connected({ uses: ["Stock", "Shop"] });
    const { access, letGo } = held(made.access);
    await draw({ ...made, access });
    expect(section()).toEqual(["Stock, Read and write", "Shop, Read and write", BUILTIN, "Add an app"]);
    await pick(/^Stock/, "Read");
    await pick(/^Shop/, "No access");
    const picked = ["Stock, Read", BUILTIN, "Add an app"];
    expect([section(), saves(made.state).length]).toEqual([picked, 0]);
    for (const saved of [1, 2]) {
      letGo();
      await until(() => expect(saves(made.state)).toHaveLength(saved));
      await settle();
      expect(section()).toEqual(picked);
    }
  });

  test("an app given from the shelf stands on the page at once, and Undo takes it back", async () => {
    const made = await connected({ uses: ["Stock"], free: ["Freight", "Ads"] });
    await draw(made);
    await press("Add an app");
    expect(controls()).toEqual(["Close", "Freight", "Ads", "App store"]);
    await press("Freight");
    await settle();
    expect(section()).toEqual(["Stock, Read and write", "Freight, Read", BUILTIN, "Add an app"]);
    expect(words()).toContain("Ada now only reads Freight.");
    await press("Undo");
    await settle();
    expect(section()).toEqual(["Stock, Read and write", BUILTIN, "Add an app"]);
  });

  test("a save the server refuses puts the level back and says so", async () => {
    const made = await connected({ uses: ["Stock"] });
    await draw(made, (api) => {
      api.access = {
        ...made.access,
        set: async () => {
          throw new ApiError(403, "forbidden", "No");
        },
      };
    });
    await pick(/^Stock/, "Read");
    expect(section()[0]).toBe("Stock, Read and write");
    expect(words()).toContain("You don't have permission for this.");
  });

  test("with every app given, one more starts at the store", async () => {
    await draw(await connected({ uses: ["Stock"] }));
    await press("Add an app");
    expect(phone.opened).toEqual(["/connectors/store"]);
  });

  test("past five the rest are on its own screen, but one given here stays in sight", async () => {
    const names = ["One", "Two", "Three", "Four", "Five", "Six"];
    const made = await connected({ uses: names, free: ["Seven"] });
    await draw(made);
    const five = names.slice(0, 5).map((name) => `${name}, Read and write`);
    expect(section()).toEqual(["See all", ...five, BUILTIN, "Add an app"]);
    await press("Add an app");
    await press("Seven");
    await settle();
    expect(section()).toEqual(["See all", ...five, "Seven, Read", BUILTIN, "Add an app"]);
    await press("See all");
    expect(phone.opened).toEqual([{ pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "access" } }]);
  });

  test("who may not change it reads it, with nothing to add", async () => {
    // Connecting apps to the workspace is another right.
    const state = seedState();
    meWithRole(state, ["post", "dm_agents", "manage_connectors"]);
    await draw(await connected({ uses: ["Stock"], free: ["Freight"] }, state));
    expect(section()).toEqual(["Stock, Read and write", BUILTIN]);
    await press(/^Stock/);
    expect(controls()).toEqual(["Close", "Access, Read and write (off)"]);
  });

  test("my own app an agent uses says it is mine, and in its sheet that it works only when I ask", async () => {
    await draw(await connected({ uses: ["Stock"], mine: ["Notes"] }));
    expect(section()).toEqual(["Stock, Read and write", "Notes, Personal, Read and write", BUILTIN, "Add an app"]);
    await press(/^Notes/);
    expect(words()).toContain("Works only when you ask.");
  });

  test("a mailbox stands beside the apps once she has it, not before", async () => {
    const box = (id: string): MailAccount => ({
      id,
      provider: "imap",
      via: "imap",
      address: `${id}@example.com`,
      label: id,
      status: "active",
      offActions: [],
      askActions: [],
      aliases: [],
      defaultFrom: null,
      lastError: null,
      preset: null,
      createdAt: "2026-10-01T12:00:00.000Z",
      ownerUserId: null,
      agents: [],
    });
    const made = await connected({ uses: ["Stock"] });
    await draw(made, (api) => {
      Object.assign(api.mail, {
        accounts: async () => [box("orders"), box("office")],
        agent: async () => [{ accountId: "orders", level: "read", canDelete: false, policy: defaultPolicy() }],
      });
    });
    expect(section().filter((name) => name !== "Remove access")).toEqual([
      "Stock, Read and write",
      expect.stringMatching(/^orders@example\.com/),
      BUILTIN,
      "Add an app",
    ]);
  });

  test("one that didn't load says so and is asked again; one the server refuses isn't there", async () => {
    const made = await connected({ uses: ["Stock"] });
    let fails: ApiError | null = new ApiError(500, "internal", "Down");
    const failing = (api: ApiClient) => {
      api.access = {
        ...made.access,
        get: async (...args) => {
          if (fails) throw fails;
          return made.access.get(...args);
        },
      };
    };
    await draw(made, failing);
    expect(words()).toContain("Can use");
    fails = null;
    await press("Try again");
    await settle();
    expect(section()[0]).toBe("Stock, Read and write");
    fails = new ApiError(403, "forbidden", "No");
    await draw(made, failing);
    expect(words()).not.toContain("Can use");
  });
});
