import { describe, expect, test } from "bun:test";
import { BRAKES_DEFAULTS } from "@agenteschat/client";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { ADA_ID, ATLAS_ID, asked, controls, meWithRole, ORG_ID, phone, press, seedState, show, words } from "../render";

const { AgentEditorsScreen } = await import("../../src/features/agents/AgentEditorsScreen");
const { AgentEditScreen } = await import("../../src/features/agents/AgentEditScreen");
const { AgentMoreScreen } = await import("../../src/features/agents/AgentMoreScreen");
const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { AgentViewScreen } = await import("../../src/features/agents/views/AgentViewScreen");
const { AgentsScreen } = await import("../../src/features/agents/AgentsScreen");

type State = ReturnType<typeof seedState>;

const offers = (start: string) => controls().some((name) => name.startsWith(start));

/** The seeded workspace with my role's permissions, and Atlas as the server sends it to me. */
function withAtlas(permissions: string[], atlas: Partial<State["agents"][number]> = {}): State {
  const state = seedState();
  meWithRole(state, permissions);
  Object.assign(state.agents.find((a) => a.id === ATLAS_ID) ?? {}, { ownerUserId: "u-joao", ...atlas });
  return state;
}

/** João's own: it answers him alone. */
const PRIVATE = { audience: { mode: "owner" as const, userIds: [] } };

describe("a teammate's private agent", () => {
  test("whoever edits agents finds it in the list, locked, and its page tells its facts and not how it works", async () => {
    const state = withAtlas([], { ...PRIVATE, factsOnly: true });
    state.approvals = [];
    await show(<AgentsScreen />, { state });
    expect(words()).toContain("Private · Ops");
    await show(<AgentProfileScreen id={ATLAS_ID} />, { state });
    expect(words()).toContain("Private");
    expect(words()).toContain(
      "Atlas's instructions, memory, tools, conversations, routines and files are only for João",
    );
    expect(offers("Who can talk, Only João")).toBe(true);
    expect(offers("Memory")).toBe(false);
    expect(offers("Apps")).toBe(false);
    expect(offers("Ask João")).toBe(true);
  });

  test("alone in the list, it is a team: nothing says there are no agents yet", async () => {
    const state = withAtlas([], { ...PRIVATE, factsOnly: true });
    state.approvals = [];
    state.agents = state.agents.filter((a) => a.id === ATLAS_ID);
    const none = "Your team of agents lives here";
    await show(<AgentsScreen />, { state });
    expect(offers("Atlas")).toBe(true);
    expect(words()).not.toContain(none);
    state.agents = [];
    await show(<AgentsScreen />, { state });
    expect(words()).toContain(none);
  });

  test("anyone else: it is in no list, and its link finds nothing, not even its name", async () => {
    const state = withAtlas([], PRIVATE);
    await show(<AgentsScreen />, { state });
    expect(offers("Ada")).toBe(true);
    expect(words()).not.toContain("Atlas");
    await show(<AgentProfileScreen id={ATLAS_ID} />, { state });
    expect(words()).toContain("This agent doesn't exist or was archived.");
    expect(words()).not.toContain("Atlas");
  });

  test("who doesn't see how it works isn't told who edits it", async () => {
    await show(<AgentEditorsScreen agentId={ATLAS_ID} />, { state: withAtlas([], PRIVATE) });
    expect(words()).toContain("Only the people Atlas answers");
    expect(words()).not.toContain("Only whoever looks after the agent");
    await show(<AgentEditorsScreen agentId={ATLAS_ID} />, { state: withAtlas([]) });
    expect(words()).toContain("Only whoever looks after the agent");
    expect(words()).not.toContain("Only the people Atlas answers");
  });

  test("one unlisted to me is not offered among the agents another may call, and one already chosen keeps its name", async () => {
    const offered = async (listed: boolean) => {
      const state = listed ? withAtlas([]) : withAtlas([], PRIVATE);
      const ada = state.agents.find((a) => a.id === ADA_ID);
      Object.assign(ada ?? {}, {
        canManage: true,
        brakes: { ...BRAKES_DEFAULTS, callAgents: "some", callAgentIds: [ATLAS_ID] },
      });
      await show(<AgentMoreScreen agentId={ADA_ID} />, { state });
      // Its row names who it may call.
      expect(controls().filter((name) => name.startsWith("Atlas"))).toEqual(["Atlas"]);
      await press("Only these");
      return offers("Atlas");
    };
    expect(await offered(true)).toBe(true);
    expect(await offered(false)).toBe(false);
  });

  test("who an agent may call is saved as each one is touched", async () => {
    const state = withAtlas([]);
    Object.assign(state.agents.find((a) => a.id === ADA_ID) ?? {}, { canManage: true, brakes: BRAKES_DEFAULTS });
    await show(<AgentMoreScreen agentId={ADA_ID} />, { state });
    await press("Only these");
    await press(/^Atlas/);
    expect(asked(state, "agents.update").map((args) => args.at(-1))).toEqual([
      { brakes: { callAgents: "some", callAgentIds: [ATLAS_ID] } },
    ]);
  });
});

describe("an archived agent", () => {
  const archived = (canManage: boolean): State => {
    const state = seedState();
    state.former = [{ id: "a-olga", name: "Olga", role: "Ops", appearance: null, deleted: false, canManage }];
    return state;
  };

  test("comes back from Agents, after a choice and not by the tap alone", async () => {
    const state = archived(true);
    await show(<AgentsScreen />, { state });
    await press("Show agents");
    await press("Archived · 1");
    await press(/^Olga/);
    expect(asked(state, "agents.unarchive")).toEqual([]);
    await press("Restore");
    expect(asked(state, "agents.unarchive")).toEqual([[ORG_ID, "a-olga"]]);
    expect(words()).not.toContain("Archived");
  });

  test("with nobody else on the team they start folded, with how many", async () => {
    const state = archived(true);
    state.agents = [];
    await show(<AgentsScreen />, { state });
    expect(words()).not.toContain("Olga");
    await press(/^Archived · 1/);
    expect(words()).toContain("Olga");
  });

  test("shows only to who manages it", async () => {
    await show(<AgentsScreen />, { state: archived(false) });
    expect(offers("Ada")).toBe(true);
    await press("Show agents");
    expect(offers("Select")).toBe(true);
    expect(words()).not.toContain("Archived");
  });
});

describe("what an agent does on its own, who it reports to, where it merges and deleting it", () => {
  const LATER = ["Ask before costly work", "Reports to", "Delete Ada"];
  const REPOS = "acme/shop";
  const workspace = (mode: "personal" | "team"): State => {
    const state = seedState();
    const org = state.me?.organizations[0];
    if (org) org.mode = mode;
    state.agentMergeRepos = { [ADA_ID]: [REPOS], [ATLAS_ID]: [REPOS] };
    return state;
  };

  test.each([
    ["personal", false],
    ["team", true],
  ] as const)("a %s workspace: where it merges is on its profile %p, the rest under Advanced", async (mode, here) => {
    await show(<AgentEditScreen id={ADA_ID} />, { state: workspace(mode) });
    expect(LATER.filter(offers)).toEqual([]);
    await press("Advanced");
    expect(phone.opened).toEqual([`/agent-more/${ADA_ID}`]);
    await show(<AgentViewScreen id={ATLAS_ID} view="access" />, { state: workspace(mode) });
    expect(words().includes(REPOS)).toBe(here);
    expect(offers("Advanced")).toBe(!here);
    if (!here) {
      await press("Advanced");
      expect(phone.opened).toEqual([`/agent-more/${ATLAS_ID}`]);
    }
  });

  test("only who manages an agent is offered to delete it, and nobody the right hand", async () => {
    const editor = (canManage: boolean): State => {
      const state = workspace("team");
      meWithRole(state, []);
      Object.assign(state.agents.find((a) => a.id === ADA_ID) ?? {}, { canEdit: true, canManage });
      return state;
    };
    await show(<AgentMoreScreen agentId={ADA_ID} />, { state: editor(true) });
    expect(offers("Delete")).toBe(true);
    await show(<AgentMoreScreen agentId={ADA_ID} />, { state: editor(false) });
    expect(controls()).not.toEqual([]);
    expect(offers("Delete")).toBe(false);
    await show(<AgentMoreScreen agentId={LODI_ID} />, {
      state: withRightHand(workspace("team"), { canManage: true }),
    });
    expect(words()).not.toBe("");
    expect(offers("Delete")).toBe(false);
  });

  test("Advanced has them all", async () => {
    await show(<AgentMoreScreen agentId={ADA_ID} />, { state: workspace("personal") });
    expect(LATER.filter(offers)).toEqual(LATER);
    expect(words()).toContain(REPOS);
  });
});
