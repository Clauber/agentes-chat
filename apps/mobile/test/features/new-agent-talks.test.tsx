import { afterEach, describe, expect, test } from "bun:test";
import type { AgentProposalCard, ApiClient, Message, PackageCard, TeamProposalCard } from "@agenteschat/client";
import { PRIVATE_AUDIENCE } from "@agenteschat/client/lib/audience";
import type { AgentImport } from "../../src/features/agents/useAgentImport";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  meWithRole,
  ORG_ID,
  phone,
  press,
  seedState,
  show,
  until,
  words,
} from "../render";

const { endNewAgent, newAgentNow, startNewAgent } = await import("../../src/features/agents/new-agent-flow");
const { NewAgentCardScreen, NewAgentScreen } = await import("../../src/features/agents/NewAgentScreen");
const { AgentProposalView } = await import("../../src/features/agents/ProposalCard");
const { ImportPreview } = await import("../../src/features/agents/ImportAgents");
const { TeamCard } = await import("../../src/features/right-hand/TeamCard");
const { TeamTemplateScreen } = await import("../../src/features/right-hand/TeamTemplates");
const { AgentPackageCard } = await import("../../src/features/ai/AgentPackageCard");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");

const JOAO = "u-joao";
const EVERYONE = { ...PRIVATE_AUDIENCE, mode: "everyone" as const };
const TALKS = /^Who can talk, /;
const talks = () => controls().find((c) => TALKS.test(c));
const pickEveryone = async () => {
  await press(TALKS);
  await press("Everyone in the workspace");
};
/** The roles and the people to pick from, over the card. */
const openSome = async () => {
  await press(TALKS);
  await press("Only some people or roles");
  expect(phone.opened).toEqual([]);
};
const JOAO_ROW = /^João, joao@/;

afterEach(() => {
  const open = newAgentNow();
  if (open) endNewAgent(open.id);
});

const made = async (change: () => Promise<void>) => {
  startNewAgent({
    what: "Answers customers",
    suggested: "Lia",
    from: null,
    channelId: null,
    accountId: null,
    levels: {},
    mail: {},
    audience: PRIVATE_AUDIENCE,
  });
  const { state } = await show(<NewAgentCardScreen />);
  expect(talks()).toBe("Who can talk, Only you, for now");
  await change();
  await press("Create Lia");
  // Their conversation opens last, which must not land in the next one's screen.
  await until(() => expect(phone.opened.at(-1)).toStartWith("/chat/"));
  return asked(state, "agents.create").at(-1)?.[1];
};

test("a new agent starts mine alone, or answers who I pick on their card, and the server is told I chose", async () => {
  expect(await made(async () => {})).toMatchObject({ audience: PRIVATE_AUDIENCE, audienceChosen: true });
  expect(await made(pickEveryone)).toMatchObject({ audience: EVERYONE, audienceChosen: true });
  const some = await made(async () => {
    await openSome();
    await press(JOAO_ROW);
    // It counts at the touch, with nothing to confirm.
    expect(newAgentNow()?.audience.userIds).toEqual([JOAO]);
    await press("Admin");
    await press("Close");
    expect(talks()).toContain("João");
  });
  expect(some).toMatchObject({
    audience: { ...PRIVATE_AUDIENCE, mode: "people", roleIds: ["role-admin"], userIds: [JOAO] },
  });
  // With nobody left checked it is mine alone again.
  const none = await made(async () => {
    await openSome();
    await press(JOAO_ROW);
    await press(JOAO_ROW);
    await press("Close");
  });
  expect(none).toMatchObject({ audience: PRIVATE_AUDIENCE });
});

const proposal = (over: Partial<AgentProposalCard> = {}): AgentProposalCard => ({
  kind: "agent_proposal",
  forUserId: "u-walter",
  params: {
    draft: {
      name: "Grace",
      handle: "grace",
      role: "Support",
      instructions: "",
      appearance: null,
      channelIds: [],
      access: [],
      ai: { kind: "model" } as never,
    },
    why: "",
  },
  state: "pending",
  agentId: null,
  decidedByUserId: null,
  decidedAt: null,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  ...over,
});
const proposed = (card: AgentProposalCard, id: string) => (
  <AgentProposalView messageId={id} proposerId={ATLAS_ID} card={card} />
);

test("a proposal's card says who will talk to the agent and takes another pick; untouched, the card's own holds", async () => {
  const first = await show(proposed(proposal(), "m-1"));
  expect(talks()).toBe("Who can talk, Only you, for now");
  await press("Create Grace");
  expect(asked(first.state, "agents.createProposed").at(-1)?.[2]).not.toHaveProperty("audience.mode");

  const second = await show(proposed(proposal(), "m-2"));
  await pickEveryone();
  await press("Create Grace");
  expect(asked(second.state, "agents.createProposed").at(-1)?.[2]).toMatchObject({ audience: EVERYONE });
});

test("a proposal made for somebody else answers them too, by name", async () => {
  await show(proposed(proposal({ forUserId: JOAO }), "m-3"));
  expect(talks()).toContain("João");
});

/** `id`: a pick is kept by its message, so a card that must start untouched has its own. */
const message = (meta: object, id = "m-card"): Message => ({
  id,
  channelId: ENG_ID,
  threadId: null,
  author: { type: "agent", id: ATLAS_ID },
  body: "",
  agentRunId: null,
  mentionedAgentIds: [],
  meta: meta as NonNullable<Message["meta"]>,
  createdAt: new Date().toISOString(),
});
const plan: TeamProposalCard["params"] = {
  lead: "A team for the store",
  agents: [
    {
      name: "Iara",
      handle: "iara",
      role: "Support",
      line: "Answers customers.",
      instructions: "",
      appearance: null,
      channel: "eng",
      routines: [],
      firstTask: "",
    },
  ],
  newChannels: [],
  skills: [],
  weekly: null,
  approvals: "",
  invite: [],
};

test("a pick made on a proposal's card is still there in its review", async () => {
  const card = proposal();
  await show(proposed(card, "m-5"));
  await pickEveryone();
  await show(<NewAgentScreen proposalId="m-5" />, {
    server: (api) => {
      api.agents.proposal = async () => ({ ...card, messageId: "m-5", canDecide: true }) as never;
    },
  });
  expect(talks()).toBe("Who can talk, Everyone in the workspace");
});

test("a proposal that names who answers for the agent says them, never that it is only me", async () => {
  const card = proposal();
  card.params.draft.settings = [{ field: "owner", to: JOAO }];
  await show(proposed(card, "m-6"));
  expect(talks()).toBe("Who can talk, Only João");
  await openSome();
  // João answers for them already, and I am one to pick.
  expect(controls().some((c) => /^Walter\b/.test(c))).toBe(true);
  expect(controls().some((c) => JOAO_ROW.test(c))).toBe(false);
});

const teamProposal: TeamProposalCard = {
  kind: "team_proposal",
  forUserId: "u-walter",
  params: plan,
  state: "pending",
  decidedByUserId: null,
  decidedAt: null,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};

test("a team's card and a template's page take one pick for all of their agents", async () => {
  const team = await show(<TeamCard message={message({ actionCard: teamProposal })} />);
  await pickEveryone();
  await press("Create the team");
  expect(asked(team.state, "agents.createTeam").at(-1)?.[2]).toEqual(EVERYONE);

  const state = seedState();
  state.teamTemplates = [{ id: "store", name: "Store", sub: "", description: "For a store", team: plan }];
  await show(<TeamTemplateScreen id="store" />, { state });
  await press("Create the team");
  expect(asked(state, "agents.applyTeamTemplate").at(-1)?.[3]).toEqual(PRIVATE_AUDIENCE);
  await show(<TeamTemplateScreen id="store" />, { state });
  await pickEveryone();
  await press("Create the team");
  expect(asked(state, "agents.applyTeamTemplate").at(-1)?.[3]).toEqual(EVERYONE);
});

test("Later on a made team's first tasks is kept on the card: read again, they aren't there", async () => {
  const [iara] = plan.agents;
  const state = seedState();
  state.aiStatus = { any: true, agents: [] };
  const made: TeamProposalCard = {
    ...teamProposal,
    params: {
      ...plan,
      agents: iara ? [{ ...iara, name: "Ada", handle: "ada", firstTask: "Answer the last one" }] : [],
    },
    state: "created",
    decidedByUserId: "u-walter",
    decidedAt: new Date().toISOString(),
    created: { agentIds: [ADA_ID], channelIds: [], routineIds: [], skillIds: [], skipped: [], noAi: [] },
  };
  const card = message({ actionCard: made }, "m-later");
  state.messages.push(card);
  await show(<TeamCard message={card} />, { state });
  expect(words()).toContain("Answer the last one");
  await press("Later");
  expect(asked(state, "agents.putOffTeamTasks")).toEqual([[ORG_ID, "m-later"]]);
  expect(words()).not.toContain("Answer the last one");
  const kept = state.messages.find((m) => m.id === "m-later") as Message;
  await show(<TeamCard message={{ ...kept }} />, { state });
  expect(words()).not.toContain("Answer the last one");
});

/** The package's card on screen, and what its install sent. */
const showPackage = async (state = seedState(), id = "m-card") => {
  const card: PackageCard = {
    kind: "agent_package",
    forUserId: "u-walter",
    state: "pending",
    sourceMessageId: "m1",
    fileId: "f1",
    version: 1,
    digest: "c".repeat(64),
    name: "Studio",
    description: "",
    agents: [{ name: "Luma", handle: "luma", role: "Video", appearance: {}, skills: [] }],
    totals: { skills: 0, pages: 0, columns: 0, tasks: 0, routines: 0, scripts: 0 },
    schedules: [],
  };
  const decided: unknown[] = [];
  await show(
    <SheetHostProvider>
      <AgentPackageCard message={message({ actionCard: card }, id)} card={card} />
    </SheetHostProvider>,
    {
      state,
      server: (api) => {
        const decide = async (...[, , , , choices]: Parameters<NonNullable<ApiClient["agentPackages"]>["decide"]>) => {
          decided.push(choices);
          return { channelId: ENG_ID, card: { ...card, state: "installed" as const } };
        };
        Object.assign(api, { agentPackages: { ...api.agentPackages, decide } });
      },
    },
  );
  return decided;
};

test("a package's card installs its agents for who was picked there", async () => {
  const decided = await showPackage();
  expect(talks()).toBe("Who can talk, Only you, for now");
  await pickEveryone();
  await press("Install package");
  expect(decided).toEqual([{ audience: EVERYONE }]);
});

const importPreview = (action: "create" | "update") => (
  <ImportPreview
    orgId={ORG_ID}
    imp={
      {
        planned: {
          bundle: { source: { kind: "agenteschat", name: "Export" }, agents: [], todo: [] },
          items: [{ kind: "agent", key: "lia", label: "Lia", action }],
        },
        picks: [],
        blocked: new Map(),
        progress: null,
      } as unknown as AgentImport
    }
  />
);
const IMPORT_PRIVATE = "New agents answer only you until you share each one on their page.";

test("an import says its new agents start mine alone, not where none is new", async () => {
  await show(importPreview("create"));
  expect(words()).toContain(IMPORT_PRIVATE);
  await show(importPreview("update"));
  expect(words()).not.toContain(IMPORT_PRIVATE);
});

describe("on an older server, which opens new agents to everyone and takes no pick from a card", () => {
  const older = () => seedState({ authConfig: { askedMeansApproved: undefined } });

  test("no card, template or package says who will talk to its agents, and none sends it", async () => {
    const one = await show(proposed(proposal(), "m-old"), { state: older() });
    expect(talks()).toBeUndefined();
    await press("Create Grace");
    expect(asked(one.state, "agents.createProposed").at(-1)?.[2]).not.toHaveProperty("audience.mode");

    const card = message({ actionCard: teamProposal }, "m-old-team");
    const team = await show(<TeamCard message={card} />, { state: older() });
    expect(talks()).toBeUndefined();
    await press("Create the team");
    expect(asked(team.state, "agents.createTeam").at(-1)?.[2]).toBeUndefined();

    const state = older();
    state.teamTemplates = [{ id: "store", name: "Store", sub: "", description: "For a store", team: plan }];
    await show(<TeamTemplateScreen id="store" />, { state });
    expect(talks()).toBeUndefined();
    await press("Create the team");
    expect(asked(state, "agents.applyTeamTemplate").at(-1)?.[3]).toBeUndefined();

    const decided = await showPackage(older(), "m-old-package");
    expect(talks()).toBeUndefined();
    await press("Install package");
    expect(decided).toEqual([{}]);
  });

  test("an import doesn't say its new agents start mine alone", async () => {
    await show(importPreview("create"), { state: older() });
    expect(words()).not.toContain(IMPORT_PRIVATE);
  });

  test("whom a proposal says holds: read among its lines, asked in its review only when it says nobody", async () => {
    const review = async (card: AgentProposalCard, id: string) =>
      show(<NewAgentScreen proposalId={id} />, {
        state: older(),
        server: (api) => {
          api.agents.proposal = async () => ({ ...card, messageId: id, canDecide: true }) as never;
        },
      });
    await review(proposal(), "m-7");
    expect(talks()).toBe("Who can talk, Only you, for now");

    const card = proposal();
    card.params.draft.settings = [{ field: "audience", to: EVERYONE }];
    await review(card, "m-8");
    expect(controls()).toContain("Create Grace");
    expect(talks()).toBeUndefined();
    await show(proposed(card, "m-8"), { state: older() });
    expect(talks()).toBeUndefined();
    await press(/What Grace gets$/);
    expect(words()).toContain("Who can talk: Everyone");
  });

  test("a new agent's own form still asks", async () => {
    startNewAgent({
      what: "Answers customers",
      suggested: "Lia",
      from: null,
      channelId: null,
      accountId: null,
      levels: {},
      mail: {},
      audience: PRIVATE_AUDIENCE,
    });
    await show(<NewAgentCardScreen />, { state: older() });
    expect(talks()).toBe("Who can talk, Only you, for now");
  });
});

test("an import says which department each new agent goes to", async () => {
  const state = seedState();
  state.agentGroups = [{ id: "g1", name: "Sales", agentIds: [], color: "teal", icon: "star" }];
  await show(
    <ImportPreview
      orgId={ORG_ID}
      imp={
        {
          planned: {
            bundle: { source: { kind: "agenteschat", name: "Export" }, agents: [], todo: [] },
            items: [
              { kind: "agent", key: "lia", label: "Lia", action: "create", department: "Sales" },
              { kind: "agent", key: "max", label: "Max", action: "update" },
            ],
          },
          picks: [],
          blocked: new Map(),
          progress: null,
        } as unknown as AgentImport
      }
    />,
    { state },
  );
  expect(controls().slice(0, 2)).toEqual(["Department: Sales, Lia, @lia", "Max, @max, Will update"]);
});

test("a new agent goes to the department picked on their card, asked only of who may put it there and once there is one", async () => {
  const card = async (state = seedState()) => {
    startNewAgent({
      what: "Answers customers",
      suggested: "Lia",
      from: null,
      channelId: null,
      accountId: null,
      levels: {},
      mail: {},
      audience: PRIVATE_AUDIENCE,
    });
    await show(<NewAgentCardScreen />, { state });
    return state;
  };
  const asks = () => controls().find((c) => c.startsWith("Department, "));
  await card();
  expect(asks()).toBeUndefined();
  const withSales = () => {
    const state = seedState();
    state.agentGroups = [{ id: "g1", name: "Sales", agentIds: [] }];
    return state;
  };
  const state = await card(withSales());
  expect(asks()).toBe("Department, No department");
  await press(/^Department, /);
  await press("Sales");
  expect(asks()).toBe("Department, Sales");
  await press("Create Lia");
  expect(state.agentGroups?.[0]?.agentIds).toEqual([state.agents.at(-1)?.id ?? ""]);
  const member = withSales();
  meWithRole(member, ["post", "create_agents"]);
  await card(member);
  expect(talks()).toBeDefined();
  expect(asks()).toBeUndefined();
});

test("someone alone in a personal workspace isn't asked", async () => {
  const state = seedState();
  state.members = state.members.filter((m) => m.userId === "u-walter");
  const org = state.me?.organizations[0];
  if (org) Object.assign(org, { mode: "personal" });
  await show(proposed(proposal(), "m-4"), { state });
  expect(talks()).toBeUndefined();
  expect(controls()).toContain("Create Grace");
});
