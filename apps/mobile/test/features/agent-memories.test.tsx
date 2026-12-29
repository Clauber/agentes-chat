import { expect, test } from "bun:test";
import { type ApiClient, ApiError, keys, type Memory } from "@agenteschat/client";
import { ADA_ID, ATLAS_ID, controls, meWithRole, phone, press, seedState, settle, show, tell, words } from "../render";

const { MemoryPage } = await import("../../src/features/memory/MemoryPage");
const { MemoryScreen } = await import("../../src/features/memory/MemoryScreen");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");
const { MemoryView } = await import("../../src/features/agents/views/MemoryView");

const NAMES = ["Alpha", "Beta", "Gamma"];
/** Ada, who knows these three facts. */
const withMemories = (more: Partial<Memory>[] = []) => {
  const state = seedState();
  const seed = state.memories.find((m) => m.agentId === ADA_ID) as Memory;
  const fact = (text: string): Memory => ({
    ...seed,
    id: text.toLowerCase(),
    text,
    summary: null,
    kind: "fact",
    archived: false,
  });
  state.memories = [...NAMES.map(fact), ...more.map((over) => ({ ...fact(over.text ?? ""), ...over }))];
  return state;
};
const rows = () => controls().flatMap((name) => NAMES.find((n) => name === n || name.startsWith(`${n},`)) ?? []);

test("many memories are archived at once, with Undo, and the ones that didn't change stay picked", async () => {
  const state = withMemories();
  let refuse = true;
  await show(<MemoryScreen agent={ADA_ID} />, {
    state,
    server: (api) => {
      const { setArchived } = api.memory;
      api.memory.setArchived = async (org, id, archived) => {
        if (id === "beta" && refuse) throw new Error("no");
        return setArchived(org, id, archived);
      };
    },
  });
  await press("More options");
  expect(controls()).not.toContain("Archived");
  await press("Select");
  await press(/^Alpha/);
  await press(/^Beta/);
  expect(words()).toContain("2 selected");
  await press("Archive");
  await settle();
  expect(words()).toContain("1 memory archived.");
  expect(words()).toContain("1 memory didn't change.");
  expect(rows()).toEqual(["Beta", "Gamma"]);
  expect(words()).toContain("1 selected");

  await press("Undo");
  await settle();
  expect(rows()).toEqual(NAMES);
  refuse = false;
  await press("Archive");
  await settle();
  expect(rows()).toEqual(["Alpha", "Gamma"]);

  // From the archived ones, all of them come back, and the page is the agent's memory again.
  await press("More options");
  await press("Archived");
  expect(rows()).toEqual(["Beta"]);
  await press("More options");
  await press("Select");
  await press(/^Beta/);
  await press("Restore");
  await settle();
  expect(state.memories.filter((m) => m.archived)).toEqual([]);
  expect(rows().toSorted()).toEqual(NAMES);
});

test("all of them are picked at once, but for a rule that isn't mine to take back", async () => {
  const state = withMemories([
    { id: "mine", text: "Answer in English", kind: "rule", removable: true },
    { id: "theirs", text: "Never on Fridays", kind: "rule", removable: false },
  ]);
  await show(<MemoryScreen agent={ADA_ID} />, { state });
  await press("More options");
  await press("Select");
  await press("Select all");
  expect(words()).toContain("4 selected");
  expect(controls()).not.toContain("Select all");
  await press("Archive");
  await settle();
  expect(state.memories.filter((m) => !m.archived).map((m) => m.id)).toEqual(["theirs"]);
});

test("an archived memory opens and is restored from its own page", async () => {
  const state = withMemories([{ id: "old", text: "Ships on Mondays", archived: true }]);
  await show(<MemoryScreen agent={ADA_ID} />, { state });
  expect(words()).not.toContain("Ships on Mondays");
  await press("More options");
  await press("Archived");
  await press(/^Ships on Mondays/);
  expect(phone.opened).toEqual([`/memory/old?agent=${ADA_ID}`]);

  await show(<MemoryPage id="old" agent={ADA_ID} />, { state });
  expect(controls()).not.toContain("Correct it");
  await press("Restore");
  await settle();
  expect(state.memories.find((m) => m.id === "old")?.archived).toBe(false);
});

test("who can't change what it knows only reads it", async () => {
  const state = withMemories();
  meWithRole(state, []);
  for (const agent of state.agents) agent.ownerUserId = "u-joao";
  await show(<MemoryScreen agent={ADA_ID} />, { state });
  expect(rows()).toEqual(NAMES);
  await press("More options");
  expect(controls()).not.toContain("Select");
});

test("an agent's own page leads to all it knows", async () => {
  await show(
    <SheetHostProvider>
      <MemoryView id={ADA_ID} />
    </SheetHostProvider>,
    { state: withMemories() },
  );
  await press("What Ada knows");
  expect(phone.opened).toEqual([`/memory?agent=${ADA_ID}`]);
});

test("an agent's own list that didn't load says so, over what is known of them", async () => {
  let refuse = true;
  const state = withMemories([{ id: "old", text: "Ships on Mondays", archived: true }]);
  await show(<MemoryScreen agent={ADA_ID} />, {
    state,
    server: (api) => {
      const { list } = api.memory;
      api.memory.list = async (...args) => {
        if (refuse) throw new Error("no");
        return list(...args);
      };
    },
  });
  expect(rows()).toEqual(NAMES);
  refuse = false;
  await press(/^Couldn.t load this/);
  await settle();
  await press("More options");
  expect(controls().some((name) => name.startsWith("Archived"))).toBe(true);
});

/** A server whose list of everyone's holds only the newest: none of Ada's. */
const pastTheNewest = (api: ApiClient) => {
  api.memory.listAll = async () => [];
};

test("a memory past the newest of everyone's opens from its agent's page and from their list", async () => {
  const state = withMemories();
  await show(
    <SheetHostProvider>
      <MemoryView id={ADA_ID} />
    </SheetHostProvider>,
    { state, server: pastTheNewest },
  );
  await press(/^Alpha/);
  expect(phone.opened).toEqual([`/memory/alpha?agent=${ADA_ID}`]);
  await show(<MemoryScreen agent={ADA_ID} />, { state, server: pastTheNewest });
  await press(/^Alpha/);
  expect(phone.opened).toEqual([`/memory/alpha?agent=${ADA_ID}`]);
  await show(<MemoryPage id="alpha" agent={ADA_ID} />, { state, server: pastTheNewest });
  expect(words()).toContain("Alpha");
});

test("a memory shows as soon as either list has it, and is gone only once both came without it", async () => {
  const never = () => new Promise<never>(() => {});
  const page = (id: string, server: (api: ApiClient) => void) =>
    show(<MemoryPage id={id} agent={ADA_ID} />, { state: withMemories(), server });
  for (const slow of ["list", "listAll"] as const) {
    const waits = (api: ApiClient) => {
      api.memory[slow] = never;
    };
    await page("alpha", waits);
    expect(words()).toContain("Alpha");
    await page("nowhere", waits);
    expect(words()).not.toContain("This memory no longer exists.");
  }
  await page("nowhere", () => {});
  expect(words()).toContain("This memory no longer exists.");
  // The agent's own list is not for everyone to read: what this person can read doesn't have it.
  await page("nowhere", (api) => {
    api.memory.list = async () => {
      throw new ApiError(403, "forbidden", "Not allowed");
    };
  });
  expect(words()).toContain("This memory no longer exists.");
});

const NOTHING = /Your agents learn as they work|No memories from this agent/;

test("an agent whose list is loading or didn't load isn't said to know nothing", async () => {
  const state = withMemories();
  let answer: () => Promise<Memory[]> = () => new Promise(() => {});
  await show(<MemoryScreen agent={ADA_ID} />, {
    state,
    server: (api) => {
      pastTheNewest(api);
      api.memory.list = () => answer();
    },
  });
  expect(words()).not.toMatch(NOTHING);

  let asks = 0;
  answer = async () => {
    asks++;
    if (asks === 1) throw new Error("no");
    return state.memories;
  };
  await show(<MemoryScreen agent={ADA_ID} />, {
    state,
    server: (api) => {
      pastTheNewest(api);
      api.memory.list = () => answer();
    },
  });
  expect(words()).not.toMatch(NOTHING);
  await press("Try again");
  expect(asks).toBe(2);
  expect(rows()).toEqual(NAMES);
});

test("Undo pressed once another agent's list is open reads the first agent's again", async () => {
  const state = withMemories();
  const other = { ...(state.memories[0] as Memory), id: "atlas-1", agentId: ATLAS_ID, text: "Delta" };
  state.memories.push(other);
  const { client, org } = await show(<MemoryScreen agent={ADA_ID} />, { state });
  await press("More options");
  await press("Select");
  await press(/^Alpha/);
  await press("Archive");
  await settle();
  await press("Ada");
  await press("Atlas");
  const stale = (agent: string) => client.getQueryState(keys.memory(org, agent))?.isInvalidated;
  expect(stale(ADA_ID)).toBe(false);
  await press("Undo");
  await settle();
  expect(state.memories.find((m) => m.id === "alpha")?.archived).toBe(false);
  expect(stale(ADA_ID)).toBe(true);
});

test("what was picked to restore is let go when somebody else restores the last one", async () => {
  const state = withMemories([{ id: "old", text: "Ships on Mondays", archived: true }]);
  const { client, org } = await show(<MemoryScreen agent={ADA_ID} />, { state });
  await press("More options");
  await press("Archived");
  await press("More options");
  await press("Select");
  await press(/^Ships on Mondays/);
  for (const m of state.memories) m.archived = false;
  await tell(() => void client.invalidateQueries({ queryKey: keys.memory(org, ADA_ID) }));
  expect(words()).toContain("Ships on Mondays");
  expect(controls()).not.toContain("Archive");
  expect(controls()).not.toContain("Stop selecting");
});

test("whoever gave a rule changes it from its page, and nobody else who doesn't answer for the agent", async () => {
  const state = withMemories([
    { id: "mine", text: "Answer in English", kind: "rule", removable: true },
    { id: "theirs", text: "Never on Fridays", kind: "rule", removable: false },
  ]);
  meWithRole(state, []);
  for (const agent of state.agents) agent.ownerUserId = "u-joao";
  await show(<MemoryPage id="mine" agent={ADA_ID} />, { state });
  expect(controls()).toContain("Correct it");
  await show(<MemoryPage id="theirs" agent={ADA_ID} />, { state });
  expect(words()).toContain("Never on Fridays");
  expect(controls()).not.toContain("Correct it");
});

test("while they are being archived nothing more is picked", async () => {
  await show(<MemoryScreen agent={ADA_ID} />, {
    state: withMemories(),
    server: (api) => {
      api.memory.setArchived = () => new Promise(() => {});
    },
  });
  await press("More options");
  await press("Select");
  await press(/^Alpha/);
  await press("Archive");
  expect(controls()).toContain("Select all (off)");
  expect(controls()).toContain("Stop selecting (off)");
});
