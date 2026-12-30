import { expect, test } from "bun:test";
import type { ApiClient, ImportInput } from "@agenteschat/client";
import { hermesConfig } from "@agenteschat/client/lib/app-clients";
import { styleOf } from "../native";
import {
  asked,
  controls,
  type FakeState,
  ORG_ID,
  on,
  phone,
  press,
  pressable,
  seedState,
  show,
  type,
  words,
} from "../render";

const { NewAgentImportPreviewScreen, NewAgentImportScreen } = await import("../../src/features/agents/NewAgentScreen");
const { useAgentImport } = await import("../../src/features/agents/useAgentImport");

test("an AI app's steps: what goes into it shows whole, can be selected, and is copied from under its step", async () => {
  let server = "";
  await show(<NewAgentImportScreen />, {
    server: (api) => {
      const { list } = api.apps;
      api.apps.list = async (...args) => {
        const apps = await list(...args);
        server = apps.serverUrl;
        return apps;
      };
    },
  });
  const copyAll = async () => {
    const buttons = [...document.querySelectorAll<HTMLElement>('[role="button"]')];
    for (const b of buttons) if (b.textContent === "Copy") await press(b);
  };
  await press(/^Hermes/);
  await copyAll();
  expect(phone.copied).toEqual([
    hermesConfig(server),
    "hermes mcp login agentes",
    "/reload-mcp",
    expect.stringContaining(`(${server})`),
  ]);
  // Where the clipboard fails, the words themselves are what a person takes.
  const selectable = [...document.querySelectorAll("[data-selectable]")].map((e) => e.textContent ?? "");
  expect(phone.copied).toEqual(selectable);

  // An app that asks for this server's address gets it alone.
  await press(/^Another app/);
  await copyAll();
  expect(phone.copied).toContain(server);
});

/** The picker and the preview it pushes, one under the other. */
const Flow = () => (
  <>
    <NewAgentImportScreen />
    {useAgentImport(ORG_ID).planned ? <NewAgentImportPreviewScreen /> : null}
  </>
);

test("who could use each agent is kept unless turned off, and stays as it was once the import was sent", async () => {
  const pasted = (...access: unknown[]) =>
    JSON.stringify({
      format: "agenteschat.bundle",
      version: 1,
      agents: access.map((a, i) => ({
        key: `bot${i}`,
        handle: `bot${i}`,
        name: `Bot ${i}`,
        role: "Sales",
        instructions: "Answer the leads.",
        ...(a === undefined ? {} : { access: a }),
      })),
      leftOut: [
        { kind: "role", label: "Finance (Bot 1)", agent: "bot1" },
        { kind: "owner", label: "Nina (Bot 2)", agent: "bot2" },
      ],
    });
  const read = async (text: string, server?: (api: ApiClient) => void) => {
    const { state } = await show(<Flow />, server ? { server } : {});
    await type(/^Or paste/, text);
    await press("Read");
    return state;
  };
  const rows = () => controls().filter((c) => / @bot\d/.test(c));
  const applies = (state: FakeState) =>
    asked(state, "imports.apply").map((a) => a?.[1] as { dryRun: boolean; keepAccess?: boolean });
  const KEEP = /^Keep who could use each agent/;

  const state = await read(pasted("everyone", ["joao@acme.com.br", "nina@example.com"], "private", null));
  expect(rows()).toEqual([
    "Who can talk: Everyone here, Bot 0, Sales · @bot0",
    "Who can talk: You and 1 person. João. Not here yet: nina@example.com, Bot 1, Sales · @bot1",
    "Who can talk: Only you, Bot 2, Sales · @bot2",
    "Who can talk: Only you, Bot 3, Sales · @bot3",
  ]);
  // The names open under the words, and the agent stays picked.
  expect(words()).not.toContain("João");
  await press("About Who can talk");
  expect(words()).toMatch(/João\s*Not here yet: nina@example\.com/);
  await press("About Who can talk");
  expect(controls()).toContain("Import 4 items");
  // The first by name, every one behind the line.
  expect(controls().find((c) => KEEP.test(c))).toBe(
    "Keep who could use each agent, Not here yet: nina@example.com, Doesn't come: Nina (Bot 2) as owner and 1 more, Doesn't come: Nina (Bot 2) as owner and Finance (Bot 1)",
  );
  await press(KEEP);
  expect(controls()).toContain("Keep who could use each agent");
  expect(rows().every((r) => r.startsWith("Who can talk: Only you, "))).toBe(true);
  await press(/^Import/);
  expect(applies(state).map((i) => [i.dryRun, i.keepAccess ?? false])).toEqual([
    [true, true],
    [false, false],
  ]);

  // The agents are made and the answer never arrives: the switch stays as it was sent.
  const lost = await read(pasted("everyone"), (api) => {
    const { apply } = api.imports;
    api.imports.apply = async (orgId, input) => {
      const plan = await apply(orgId, input);
      if (!input.dryRun) throw new TypeError("Network request failed");
      return plan;
    };
  });
  expect(pressable(KEEP)).toBeTruthy();
  await press(/^Import/);
  expect(applies(lost).at(-1)).toMatchObject({ dryRun: false, keepAccess: true });
  expect(pressable(KEEP)).toBeNull();
  expect(rows()).toEqual(["Who can talk: Everyone here, Bot 0, Sales · @bot0"]);

  // A file that doesn't say, or a server that doesn't know: no switch, today's one line.
  for (const [text, server] of [
    [pasted(null), undefined],
    [
      pasted("everyone"),
      (api: ApiClient) => {
        const { apply } = api.imports;
        api.imports.apply = async (orgId, { keepAccess: _, ...input }) => apply(orgId, input);
      },
    ],
  ] as const) {
    await read(text, server);
    expect(rows()).toEqual(["Bot 0, Sales · @bot0"]);
    expect(controls().some((c) => KEEP.test(c))).toBe(false);
    expect(words()).toContain("New agents answer only you until you share each one on their page.");
  }
});

test("an agent more people use here than the file says starts unticked and says why; ticking it tells the server", async () => {
  const LEFT_OUT = "The file leaves out people who use them now.";
  const WHY = `${LEFT_OUT} Check the agent and those people get what the file brings too.`;
  // The workspace's own right hand is `lodi`: only our own export brings it.
  const agents = [
    { key: "lodi", builtin: "right_hand", name: "Lodi", access: "private" },
    { key: "tess", name: "Tess", access: "private" },
    { key: "otis", name: "Otis", access: "everyone" },
    { key: "mira", name: "Mira", access: "private" },
  ].map((a) => ({ ...a, handle: a.key, role: "Sales", instructions: "Answer the leads." }));
  const file = (of = agents) =>
    JSON.stringify({
      format: "agenteschat.bundle",
      version: 1,
      source: { app: "agenteschat", ref: "org-before", name: "Before" },
      agents: of,
      notes: of.map((a) => ({ key: a.key, agent: a.key, kind: "fact", content: `Remember ${a.name}` })),
    });
  const read = async (text: string, server?: (api: ApiClient) => void) => {
    const seed = seedState();
    seed.importedAgents = {
      lodi: { mode: "everyone", people: [], missing: [] },
      tess: { mode: "people", people: ["João"], missing: [] },
      otis: { mode: "people", people: ["João"], missing: [] },
    };
    const { state } = await show(<Flow />, { state: seed, ...(server ? { server } : {}) });
    await type(/^Or paste/, text);
    await press("Read");
    return state;
  };
  const ticks = () =>
    ["lodi", "tess", "otis", "mira"].map((h) => pressable(new RegExp(`@${h}`))?.getAttribute("aria-selected"));
  const rows = () => controls().filter((c) => / @(lodi|tess|otis|mira)/.test(c));
  const sent = (state: FakeState) => {
    const input = asked(state, "imports.apply").at(-1)?.[1] as ImportInput | undefined;
    return { pick: input?.pick, acceptWider: input?.acceptWider };
  };

  const left = await read(file());
  expect(ticks()).toEqual(["false", "false", "true", "true"]);
  expect(rows()).toEqual([
    `Who can talk: Everyone here, Lodi, Sales · @lodi, ${WHY}`,
    `Who can talk: You and 1 person. João, Tess, Sales · @tess, ${WHY}`,
    "Who can talk: You and 1 person. João, Otis, Sales · @otis, Will update",
    "Who can talk: Only you, Mira, Sales · @mira",
  ]);
  // The switch of all the memories brings those of the agents that come, never of a marked one.
  await press(/^4 memories/);
  await press(/^4 memories/);
  expect(ticks()).toEqual(["false", "false", "true", "true"]);
  await press(/^Import/);
  expect(sent(left)).toEqual({ pick: ["agent:otis", "agent:mira", "note:otis", "note:mira"], acceptWider: undefined });

  // Turned off, that switch stays off for one ticked after it, and turned on it brings theirs again.
  const none = await read(file());
  await press(/^4 memories/);
  await press(/@tess/);
  expect(pressable(/^4 memories/)?.getAttribute("aria-checked")).toBe("false");
  await press(/^Import/);
  expect(sent(none)).toEqual({ pick: ["agent:tess", "agent:otis", "agent:mira"], acceptWider: ["agent:tess"] });
  const again = await read(file());
  await press(/^4 memories/);
  await press(/^4 memories/);
  await press(/@tess/);
  await press(/^Import/);
  expect(sent(again).pick).toContain("note:tess");

  // A tap on the names is reading them, not a yes.
  await read(file(agents.slice(1, 2)));
  await press("About Who can talk");
  await press(on().getByText("João"));
  expect(ticks()[1]).toBe("false");

  // Only the ones ticked are named, with what is theirs.
  const ticked = await read(file());
  await press(/@lodi/);
  expect(ticks()).toEqual(["true", "false", "true", "true"]);
  await press(/^Import/);
  expect(sent(ticked)).toEqual({
    pick: ["agent:lodi", "agent:otis", "agent:mira", "note:lodi", "note:otis", "note:mira"],
    acceptWider: ["agent:lodi"],
  });

  // With nothing new to keep, an update still says who uses it.
  await read(file(agents.slice(1, 3)));
  expect(rows()).toHaveLength(2);
  expect(rows().every((r) => r.startsWith("Who can talk: You and 1 person. João, "))).toBe(true);

  // A server that says neither: every row as before, ticked.
  await read(file(), (api) => {
    const { apply } = api.imports;
    api.imports.apply = async (orgId, input) => {
      const plan = await apply(orgId, input);
      return { items: plan.items.map(({ access: _, wider: __, ...item }) => item) };
    };
  });
  expect(ticks()).toEqual(["true", "true", "true", "true"]);
  expect(rows()).toEqual([
    "Lodi, Sales · @lodi, Will update",
    "Tess, Sales · @tess, Will update",
    "Otis, Sales · @otis, Will update",
    "Mira, Sales · @mira",
  ]);
  // Opened to more people since the preview: who stayed out and why, with no promise that another import brings them.
  await press(/^Import/);
  expect(words()).toContain("6 of 8 arrived");
  expect(words()).toContain(`Lodi and 1 more · ${LEFT_OUT}`);
  expect(words()).not.toContain("Importing again");
});

test("an agent's audience and department have their icon on the first line, however many the words take", async () => {
  const state = seedState();
  state.agentGroups = [{ id: "g1", name: "Sales", agentIds: [] }];
  await show(<Flow />, { state, fontScale: 2 });
  await type(
    /^Or paste/,
    JSON.stringify({
      format: "agenteschat.bundle",
      version: 1,
      agents: [
        { key: "bot", handle: "bot", name: "Bot", instructions: "Answer.", department: "Sales", access: "everyone" },
        // This one is made by the import: it shows the mark it starts with.
        { key: "ops", handle: "ops", name: "Ops", instructions: "Answer.", department: "Logistics", access: "private" },
      ],
    }),
  );
  await press("Read");
  for (const said of ["Everyone here", "Sales", "Logistics"]) {
    const line = on().getAllByText(said).at(-1)?.parentElement as Element;
    const icon = line.firstElementChild as Element;
    expect(styleOf(line).alignItems).toBe("flex-start");
    // As tall as a line at this size, not as the icon.
    expect(styleOf(icon).height).toBeGreaterThan(30);
  }
});
