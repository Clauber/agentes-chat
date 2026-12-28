import { describe, expect, test } from "bun:test";
import {
  type Agent,
  type AgentDatabase,
  type AgentGroup,
  type AgentSkill,
  ApiError,
  type Artifact,
  type ArtifactFilters,
  type DatabaseConnection,
  keys,
  type Routine,
  type RoutineRun,
} from "@agenteschat/client";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { featureKeysEn } from "../../src/features/i18n/keys.en";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  settle,
  show,
  type,
  until,
  words,
} from "../render";

const {
  agentAccessGate,
  agentEmailMode,
  agentFilesFilters,
  agentRoutinesSplit,
  agentSkillsSplit,
  filterAgentRoutines,
  isRefused,
} = await import("../../src/features/agents/sections");
const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { AgentEditScreen } = await import("../../src/features/agents/AgentEditScreen");
const { AgentMoreScreen } = await import("../../src/features/agents/AgentMoreScreen");
const { AgentViewScreen } = await import("../../src/features/agents/views/AgentViewScreen");
const { RoutineForm } = await import("../../src/features/routines/RoutineForm");

function makeRun(overrides: Partial<RoutineRun> = {}): RoutineRun {
  return {
    id: "run-1",
    at: "2026-12-27T09:00:00.000Z",
    status: "reported",
    code: null,
    summary: "All green",
    brain: "model",
    link: null,
    approvalId: null,
    finishedAt: "2026-12-27T09:01:00.000Z",
    ...overrides,
  };
}

function makeRoutine(overrides: Partial<Routine> = {}): Routine {
  return {
    id: "rt-1",
    agentId: ADA_ID,
    name: "Morning digest",
    prompt: "Summarize build health",
    active: true,
    state: "active",
    trigger: { type: "schedule", cron: "0 9 * * 1-5", timezone: "UTC" },
    target: { type: "channel", channelId: ENG_ID, threadId: null },
    report: "always",
    nextRunAt: "2026-12-28T09:00:00.000Z",
    lastRun: makeRun(),
    recentRuns: [makeRun()],
    canManage: true,
    canSeeDetails: true,
    createdBy: { type: "person", id: "u-joao" },
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-27T09:00:00.000Z",
    ...overrides,
  } as Routine;
}

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: "sk-1",
    slug: "release-checklist",
    name: "Release checklist",
    description: "Check release criteria",
    enabled: true,
    agentWeekUses: 4,
    agentLastUsedAt: "2026-12-27T08:00:00.000Z",
    ...overrides,
  } as AgentSkill;
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "art-1",
    orgId: ORG_ID,
    kind: "document",
    title: "Ada Release Notes",
    version: 1,
    channelId: ENG_ID,
    folderId: null,
    createdBy: { type: "agent", id: ADA_ID },
    updatedBy: { type: "agent", id: ADA_ID },
    audience: { kind: "channel", channelId: ENG_ID, private: false },
    updatedAt: "2026-12-27T12:00:00.000Z",
    createdAt: "2026-12-27T12:00:00.000Z",
    ...overrides,
  } as Artifact;
}

const ada = (state: FakeState) => state.agents.find((a) => a.id === ADA_ID) as Agent;

describe("sections pure logic", () => {
  test("agentAccessGate distinguishes missing, former, hidden, denied, and allowed", () => {
    const base = ada(seedState());
    expect(agentAccessGate(undefined)).toEqual({ kind: "missing" });
    expect(agentAccessGate({ ...base, former: "archived" })).toEqual({ kind: "former", name: base.name });
    expect(agentAccessGate({ ...base, seesDetails: false, audience: { mode: "owner", userIds: [] } })).toEqual({
      kind: "hidden",
    });
    expect(agentAccessGate({ ...base, seesDetails: false })).toEqual({
      kind: "denied",
      agent: { ...base, seesDetails: false },
    });
    expect(agentAccessGate(base)).toEqual({ kind: "allowed", agent: base });
  });

  test("agentEmailMode hides unconfigured or non-on email for members, allows copy when on, manage for editors", () => {
    expect(agentEmailMode({ email: undefined, canEdit: true })).toBe("hidden");
    expect(agentEmailMode({ email: { address: "a@example.com", state: "off" }, canEdit: false })).toBe("hidden");
    expect(agentEmailMode({ email: { address: "a@example.com", state: "on" }, canEdit: false })).toBe("copy");
    expect(agentEmailMode({ email: { address: "a@example.com", state: "off" }, canEdit: true })).toBe("manage");
  });

  test("agentRoutinesSplit filters strictly by agentId, splits active/paused/done, and finds earliest nextRun", () => {
    const list: Routine[] = [
      makeRoutine({ id: "r-late", agentId: ADA_ID, nextRunAt: "2026-12-29T10:00:00.000Z" }),
      makeRoutine({ id: "r-early", agentId: ADA_ID, nextRunAt: "2026-12-28T08:00:00.000Z" }),
      makeRoutine({ id: "r-paused", agentId: ADA_ID, active: false, state: "paused", nextRunAt: null }),
      makeRoutine({
        id: "r-done",
        agentId: ADA_ID,
        active: false,
        state: "paused",
        trigger: { type: "once", at: "2026-12-20T09:00:00.000Z", timezone: "UTC", description: "Once" },
        lastRun: makeRun({
          id: "run-done",
          at: "2026-12-20T09:00:00.000Z",
          summary: "Done",
          finishedAt: "2026-12-20T09:01:00.000Z",
        }),
        nextRunAt: null,
      }),
      makeRoutine({ id: "r-other", agentId: ATLAS_ID, nextRunAt: "2026-12-27T01:00:00.000Z" }),
    ];
    const split = agentRoutinesSplit(list, ADA_ID);
    expect(split.active.map((r) => r.id)).toEqual(["r-late", "r-early"]);
    expect(split.paused.map((r) => r.id)).toEqual(["r-paused"]);
    expect(split.done.map((r) => r.id)).toEqual(["r-done"]);
    expect(split.total).toBe(4);
    expect(split.nextRun).toEqual({ at: "2026-12-28T08:00:00.000Z", zone: "UTC" });

    const pausedOnly = filterAgentRoutines(split, "paused", "", () => "");
    expect(pausedOnly.live).toEqual([]);
    expect(pausedOnly.paused.map((r) => r.id)).toEqual(["r-paused"]);
  });

  test("agentSkillsSplit separates enabled (usage desc, then name) and available (by name)", () => {
    const skills = [
      makeSkill({ id: "1", name: "Beta", enabled: true, agentWeekUses: 1 }),
      makeSkill({ id: "2", name: "Alpha", enabled: true, agentWeekUses: 5 }),
      makeSkill({ id: "3", name: "Zeta", enabled: false }),
      makeSkill({ id: "4", name: "Delta", enabled: false }),
    ];
    const split = agentSkillsSplit(skills);
    expect(split.enabled.map((s) => s.id)).toEqual(["2", "1"]);
    expect(split.available.map((s) => s.id)).toEqual(["4", "3"]);
    expect(split.enabledCount).toBe(2);
    expect(split.totalCount).toBe(4);
  });

  test("agentFilesFilters scopes strictly to author agent + changed and merges drive filters", () => {
    expect(agentFilesFilters(ADA_ID, "notes", "documents")).toEqual({
      author: { type: "agent", id: ADA_ID },
      changed: true,
      q: "notes",
      kinds: ["document", "file"],
    });
    expect(isRefused(new ApiError(403, "forbidden", "No"))).toBe(true);
    expect(isRefused(new ApiError(500, "internal", "Err"))).toBe(false);
  });
});

describe("Profile and Edit entry points and email visibility", () => {
  test("AgentProfileScreen reaches What they do, Routines, Skills, Files, Channels, Access, and hides unconfigured Email", async () => {
    const state = seedState();
    await show(<AgentProfileScreen id={ADA_ID} />, {
      state,
      server: (api) => {
        api.routines.list = async () => [makeRoutine()];
        api.skills.forAgent = async () => [makeSkill()];
        api.agents.channels = async () => [{ id: ENG_ID, name: "eng", autoReply: true }];
      },
    });
    const btns = controls();
    expect(btns.some((b) => b.startsWith("What they do"))).toBe(true);
    expect(btns.some((b) => b.startsWith("Routines"))).toBe(true);
    expect(btns.some((b) => b.startsWith("Skills"))).toBe(true);
    expect(btns.some((b) => b.startsWith("Files"))).toBe(true);
    expect(btns.some((b) => b.startsWith("Channels"))).toBe(true);
    expect(btns.some((b) => b.startsWith("Email"))).toBe(false);

    await press(/^Routines/);
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "routines" } });
    await press(/^Skills/);
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "skills" } });
    await press(/^Files/);
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "files" } });
    await press(/^Channels/);
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "channels" } });
  });

  test("AgentEditScreen reaches Routines, Skills, Files, Access, Thinks with, Channels, Computer and gates Email", async () => {
    const state = seedState();
    ada(state).email = { address: "ada@agents.example.com", state: "on" };
    await show(<AgentEditScreen id={ADA_ID} />, {
      state,
      server: (api) => {
        api.agents.channels = async () => [{ id: ENG_ID, name: "eng", autoReply: true }];
      },
    });
    const btns = controls();
    for (const prefix of ["Routines", "Skills", "Files", "Apps", "Thinks with", "Channels", "Computer", "Email"]) {
      expect(btns.some((b) => b.startsWith(prefix))).toBe(true);
    }
    expect(words()).toContain("ada@agents.example.com");

    await press(/^Routines/);
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "routines" } });

    const memberState = seedState();
    meWithRole(memberState, ["post", "dm_agents"]);
    ada(memberState).canEdit = false;
    ada(memberState).canManage = false;
    ada(memberState).email = { address: "ada@agents.example.com", state: "off" };
    await show(<AgentEditScreen id={ADA_ID} />, { state: memberState });
    expect(controls().some((b) => b.startsWith("Email"))).toBe(false);
  });
});

describe("AgentRoutinesView and RoutineForm agent pre-selection", () => {
  test("filters strictly to Ada, shows active/paused/done, supports pause, resume, open detail, and New routine with agent", async () => {
    const state = seedState();
    const calls: unknown[] = [];
    const routines: Routine[] = [
      makeRoutine({ id: "rt-active", name: "Ada morning", agentId: ADA_ID, active: true }),
      makeRoutine({
        id: "rt-paused",
        name: "Ada weekly",
        agentId: ADA_ID,
        active: false,
        state: "paused",
        nextRunAt: null,
      }),
      makeRoutine({
        id: "rt-done",
        name: "Ada one-off",
        agentId: ADA_ID,
        active: false,
        state: "paused",
        trigger: { type: "once", at: "2026-12-20T09:00:00.000Z", timezone: "UTC", description: "Once" },
        lastRun: makeRun({
          id: "run-done",
          at: "2026-12-20T09:00:00.000Z",
          summary: "Done",
          finishedAt: "2026-12-20T09:01:00.000Z",
        }),
        nextRunAt: null,
      }),
      makeRoutine({ id: "rt-atlas", name: "Atlas only", agentId: ATLAS_ID, active: true }),
    ];
    await show(<AgentViewScreen id={ADA_ID} view="routines" />, {
      state,
      server: (api) => {
        api.routines.list = async () => routines;
        api.routines.setActive = async (_org, id, active) => {
          calls.push({ id, active });
          return { ...routines[0], id, active } as Routine;
        };
      },
    });
    expect(words()).toContain("Ada morning");
    expect(words()).toContain("Ada weekly");
    expect(words()).not.toContain("Atlas only");

    await press("Pause");
    expect(calls).toContainEqual({ id: "rt-active", active: false });
    await press("Resume");
    expect(calls).toContainEqual({ id: "rt-paused", active: true });

    await press(/^Ada morning/);
    expect(phone.opened.at(-1)).toBe("/routines/rt-active");

    await press("New routine");
    expect(phone.opened.at(-1)).toEqual({ pathname: "/routines/new", params: { agent: ADA_ID } });
  });

  test("member without routine manage right sees routines read-only with no New routine or pause/resume buttons", async () => {
    const state = seedState();
    meWithRole(state, ["post", "dm_agents"]);
    ada(state).canEdit = false;
    ada(state).canManage = false;
    await show(<AgentViewScreen id={ADA_ID} view="routines" />, {
      state,
      server: (api) => {
        api.routines.list = async () => [makeRoutine({ id: "rt-1", name: "Ada morning", canManage: false })];
      },
    });
    expect(words()).toContain("Ada morning");
    expect(pressable("New routine")).toBeNull();
    expect(pressable("Pause")).toBeNull();
    expect(words()).toContain("Only admins change settings.");
  });

  test("RoutineForm pre-selects forAgent when eligible and never silently substitutes another agent when unavailable", async () => {
    await show(<RoutineForm editId={null} forAgent={ATLAS_ID} />, { state: seedState() });
    expect(controls()).toContain("Who does it, Atlas");

    await show(<RoutineForm editId={null} forAgent="agent-unavailable" />, { state: seedState() });
    expect(controls()).not.toContain("Who does it, Ada");
    expect(controls()).not.toContain("Who does it, Atlas");
  });
});

describe("Instructions on Profile and Edit", () => {
  test("editor reads instructions on Profile and edits/saves through AgentEditScreen with readback", async () => {
    const state = seedState();
    ada(state).instructions = "Original synthetic playbook";
    await show(<AgentProfileScreen id={ADA_ID} />, { state });
    expect(words()).toContain("Original synthetic playbook");

    await show(<AgentEditScreen id={ADA_ID} />, { state });
    await type("Instructions", "Updated synthetic playbook");
    await press("Save");
    await until(() => expect(asked(state, "agents.update").length).toBeGreaterThan(0));
    expect(ada(state).instructions).toBe("Updated synthetic playbook");

    await show(<AgentProfileScreen id={ADA_ID} />, { state });
    expect(words()).toContain("Updated synthetic playbook");
  });

  test("member without edit right reads instructions read-only on Edit with adminsOnly footer", async () => {
    const state = seedState();
    meWithRole(state, ["post", "dm_agents"]);
    ada(state).canEdit = false;
    ada(state).canManage = false;
    ada(state).instructions = "Member visible instructions";
    await show(<AgentEditScreen id={ADA_ID} />, { state });
    expect(words()).toContain("Member visible instructions");
    expect(words()).toContain(featureKeysEn.agentEdit.adminsOnly);
    expect(pressable("Save")).toBeNull();
  });
});

describe("AgentSkillsView", () => {
  test("editor toggles skills on and off and toggles learns on its own", async () => {
    const state = seedState();
    const assigned: unknown[] = [];
    let learns = true;
    await show(<AgentViewScreen id={ADA_ID} view="skills" />, {
      state,
      server: (api) => {
        api.skills.forAgent = async () => [
          makeSkill({ id: "sk-on", name: "Release check", enabled: true }),
          makeSkill({ id: "sk-off", name: "Incident triage", enabled: false }),
        ];
        api.skills.learns = async () => learns;
        api.skills.setLearns = async (_org, _agent, next) => {
          learns = next;
        };
        api.skills.setForAgent = async (_org, agentId, skills) => {
          assigned.push({ agentId, skills });
          return [];
        };
      },
    });
    expect(words()).toContain("Release check");
    expect(words()).toContain("Incident triage");

    await press(/^Incident triage/);
    expect(assigned).toContainEqual({ agentId: ADA_ID, skills: [{ skillId: "sk-off", enabled: true }] });

    await press(/^Learns on their own/);
    await until(() => expect(learns).toBe(false));
  });

  test("member without edit right sees enabled skills read-only and read-only notice", async () => {
    const state = seedState();
    meWithRole(state, ["post", "dm_agents"]);
    ada(state).canEdit = false;
    ada(state).canManage = false;
    await show(<AgentViewScreen id={ADA_ID} view="skills" />, {
      state,
      server: (api) => {
        api.skills.forAgent = async () => [
          makeSkill({ id: "sk-on", name: "Release check", enabled: true }),
          makeSkill({ id: "sk-off", name: "Hidden available", enabled: false }),
        ];
        api.skills.learns = async () => true;
      },
    });
    expect(words()).toContain("Release check");
    expect(words()).not.toContain("Hidden available");
    expect(words()).toContain(featureKeysEn.agentEdit.adminsOnly);
  });
});

describe("AgentFilesView", () => {
  test("passes author agent + changed filters, excludes other agent files, filters by type, and opens files", async () => {
    const state = seedState();
    const seenFilters: ArtifactFilters[] = [];
    const adaDoc = makeArtifact({ id: "art-doc", title: "Ada Spec", kind: "document" });
    const adaSheet = makeArtifact({ id: "art-sheet", title: "Ada Sheet", kind: "spreadsheet" });
    const atlasDoc = makeArtifact({
      id: "art-atlas",
      title: "Atlas Secret",
      kind: "document",
      createdBy: { type: "agent", id: ATLAS_ID },
    });
    await show(<AgentViewScreen id={ADA_ID} view="files" />, {
      state,
      server: (api) => {
        api.artifacts.page = async (_org, filters = {}) => {
          seenFilters.push(filters);
          const all = [adaDoc, adaSheet, atlasDoc].filter(
            (a) =>
              !filters.author || (a.createdBy.type === filters.author.type && a.createdBy.id === filters.author.id),
          );
          const filtered = filters.kinds ? all.filter((a) => filters.kinds?.includes(a.kind)) : all;
          return { artifacts: filtered, nextCursor: null, counts: { document: 1, spreadsheet: 1 } };
        };
      },
    });
    expect(seenFilters[0]).toMatchObject({ author: { type: "agent", id: ADA_ID }, changed: true });
    expect(words()).toContain("Ada Spec");
    expect(words()).toContain("Ada Sheet");
    expect(words()).not.toContain("Atlas Secret");

    await press("Docs");
    await until(() => expect(words()).not.toContain("Ada Sheet"));
    expect(words()).toContain("Ada Spec");
  });
});

describe("Access and Settings extras (Channels, Owner, Group, Computer, Databases, Archive, Audience)", () => {
  test("Channels screen shows visible team channels read-only, refreshes on agentChannels invalidation, excludes DM slugs, and retries on 500", async () => {
    const state = seedState();
    state.dms.push({
      channelId: "dm-1",
      with: { type: "agent", id: ADA_ID, name: "Ada" },
      lastMessage: null,
      unreadCount: 0,
    } as never);
    let memberships = [
      { id: ENG_ID, name: "eng", autoReply: true },
      { id: "dm-1", name: "dm-ada", autoReply: true },
    ];
    let fail = true;

    const { client } = await show(<AgentViewScreen id={ADA_ID} view="channels" />, {
      state,
      server: (api) => {
        api.agents.channels = async () => {
          if (fail) throw new ApiError(500, "internal", "Boom");
          return memberships;
        };
      },
    });
    expect(pressable("Try again")).not.toBeNull();
    fail = false;
    await press("Try again");
    await until(() => expect(words()).toContain("eng"));
    expect(words()).not.toContain("dm-ada");

    await press(/^eng/);
    expect(phone.opened.at(-1)).toBe(`/chat/${ENG_ID}`);

    memberships = [];
    await act(async () => {
      await client.invalidateQueries({ queryKey: keys.agentChannels(ORG_ID, ADA_ID) });
    });
    await until(() => expect(words()).not.toContain("eng"));

    await show(<AgentEditScreen id={ADA_ID} />, {
      state,
      server: (api) => {
        api.agents.channels = async () => [
          { id: ENG_ID, name: "eng", autoReply: true },
          { id: "dm-1", name: "dm-ada", autoReply: true },
        ];
      },
    });
    expect(words()).toContain("#eng");
    expect(words()).not.toContain("dm-ada");
  });

  test("Owner picker on Profile and Edit lets admin change owner via agents.update, read-only for member", async () => {
    const state = seedState();
    ada(state).ownerUserId = null;
    await show(<AgentProfileScreen id={ADA_ID} />, { state });
    await press(/^Owner/);
    await press(/^João/);
    await until(() => expect(asked(state, "agents.update").length).toBeGreaterThan(0));

    const memberState = seedState();
    meWithRole(memberState, ["post", "dm_agents"]);
    ada(memberState).canManage = false;
    ada(memberState).canEdit = false;
    ada(memberState).ownerUserId = "u-joao";
    await show(<AgentProfileScreen id={ADA_ID} />, { state: memberState });
    expect(pressable(/^Owner/)).toBeNull();
  });

  test("Department row shows on Edit only when workspace has agentGroups and saves via agentGroups.move", async () => {
    const state = seedState();
    const groups: AgentGroup[] = [{ id: "grp-ops", name: "Operations", agentIds: [] } as AgentGroup];
    const moves: unknown[] = [];
    await show(<AgentEditScreen id={ADA_ID} />, {
      state,
      server: (api) => {
        api.agentGroups.list = async () => groups;
        api.agentGroups.move = async (_org, agentId, input) => {
          moves.push({ agentId, groupId: input.groupId });
          return groups.map((g) => (g.id === input.groupId ? { ...g, agentIds: [agentId] } : g));
        };
      },
    });
    expect(controls().some((c) => c.startsWith("Department"))).toBe(true);
    await press(/^Department/);
    await press(/^Operations/);
    await until(() => expect(moves).toContainEqual({ agentId: ADA_ID, groupId: "grp-ops" }));
  });

  test("Databases rows show read-only access levels in Access, wait while loading, retry on 500, and never write policies", async () => {
    const state = seedState();
    const conns = [{ id: "db-1", label: "Analytics DB", engine: "postgres" }] as unknown as DatabaseConnection[];
    let fail = true;
    const grants: AgentDatabase[] = [{ connectionId: "db-1", level: "read" } as AgentDatabase];
    let writes = 0;

    await show(<AgentViewScreen id={ADA_ID} view="access" />, {
      state,
      server: (api) => {
        api.databases.list = async () => conns;
        api.databases.agent = async () => {
          if (fail) throw new ApiError(500, "internal", "Err");
          return grants;
        };
        api.databases.setAgent = async () => {
          writes += 1;
          return { ok: true } as never;
        };
      },
    });
    expect(pressable("Try again")).not.toBeNull();
    fail = false;
    await press("Try again");
    await until(() => expect(words()).toContain("Analytics DB"));
    expect(words()).toContain("Read");
    expect(pressable(/^Analytics DB/)).toBeNull();
    expect(writes).toBe(0);
  });

  test("Right-hand profile reaches Routines, Skills, Files, and Access", async () => {
    const state = withRightHand(seedState());
    await show(<AgentProfileScreen id={LODI_ID} />, { state });
    for (const prefix of ["Routines", "Skills", "Files", "Apps"]) {
      expect(controls().some((c) => c.startsWith(prefix))).toBe(true);
    }
    await press(/^Apps/);
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-view/[id]", params: { id: LODI_ID, v: "access" } });
  });

  test("Archive row shows in AgentMoreScreen for admins only and stays hidden for members and right-hand", async () => {
    const state = seedState();
    await show(<AgentMoreScreen agentId={ADA_ID} />, { state });
    expect(controls().some((c) => c.startsWith("Archive"))).toBe(true);

    const memberState = seedState();
    meWithRole(memberState, []);
    ada(memberState).canManage = false;
    await show(<AgentMoreScreen agentId={ADA_ID} />, { state: memberState });
    expect(controls().some((c) => c.startsWith("Archive"))).toBe(false);

    const rhState = withRightHand(seedState(), { canManage: true });
    await show(<AgentMoreScreen agentId={LODI_ID} />, { state: rhState });
    expect(controls().some((c) => c.startsWith("Archive"))).toBe(false);
  });
});

describe("Denied, loading, error, empty states, and large text across pushed views", () => {
  test("denied (!seesDetails) blocks AgentViewScreen and AgentEditScreen with no Retry and makes zero unauthorized queries on Profile", async () => {
    const state = seedState();
    meWithRole(state, ["post", "dm_agents"]);
    Object.assign(ada(state), {
      ownerUserId: "u-other",
      audience: { mode: "people", userIds: ["u-rita"] },
      seesDetails: false,
      canEdit: false,
      canManage: false,
    });

    let routineCalls = 0;
    let skillCalls = 0;
    const server = (api: Parameters<NonNullable<Parameters<typeof show>[1]>["server"] & object>[0]) => {
      api.routines.list = async () => {
        routineCalls += 1;
        return [];
      };
      api.skills.forAgent = async () => {
        skillCalls += 1;
        return [];
      };
    };

    await show(<AgentProfileScreen id={ADA_ID} />, { state, server });
    await settle();
    expect(routineCalls).toBe(0);
    expect(skillCalls).toBe(0);

    for (const view of ["routines", "skills", "files", "channels", "access"] as const) {
      await show(<AgentViewScreen id={ADA_ID} view={view} />, { state, server });
      expect(pressable("Try again")).toBeNull();
      expect(words()).toMatch(/details|hidden|owner|access/i);
    }

    await show(<AgentEditScreen id={ADA_ID} />, { state, server });
    expect(pressable("Try again")).toBeNull();
    expect(pressable("Save")).toBeNull();
    expect(words()).toMatch(/details|hidden|owner|access|answers/i);
  });

  test("403 refusal clears previously cached summary subtitles on parent Profile rows", async () => {
    const state = seedState();
    let refuse = false;
    const { client } = await show(<AgentProfileScreen id={ADA_ID} />, {
      state,
      server: (api) => {
        api.routines.list = async () => {
          if (refuse) throw new ApiError(403, "forbidden", "Denied");
          return [makeRoutine()];
        };
        api.skills.forAgent = async () => {
          if (refuse) throw new ApiError(403, "forbidden", "Denied");
          return [makeSkill()];
        };
      },
    });
    expect(words()).toContain("1 on");
    refuse = true;
    await act(async () => {
      await client.invalidateQueries();
    });
    await until(() => expect(words()).not.toContain("1 on"));
  });

  test("403 API refusal shows denied state with NO Retry; 500 error shows LoadFailed with working Retry", async () => {
    const state = seedState();
    await show(<AgentViewScreen id={ADA_ID} view="routines" />, {
      state,
      server: (api) => {
        api.routines.list = async () => {
          throw new ApiError(403, "forbidden", "Denied");
        };
      },
    });
    expect(pressable("Try again")).toBeNull();

    let fail = true;
    await show(<AgentViewScreen id={ADA_ID} view="routines" />, {
      state,
      server: (api) => {
        api.routines.list = async () => {
          if (fail) throw new ApiError(500, "internal", "Err");
          return [makeRoutine({ name: "Recovered routine" })];
        };
      },
    });
    expect(pressable("Try again")).not.toBeNull();
    fail = false;
    await press("Try again");
    await until(() => expect(words()).toContain("Recovered routine"));
  });

  test("empty states render cleanly for routines, skills, files, and channels", async () => {
    const state = seedState();
    const emptyServer = (api: Parameters<NonNullable<Parameters<typeof show>[1]>["server"] & object>[0]) => {
      api.routines.list = async () => [];
      api.skills.forAgent = async () => [];
      api.skills.learns = async () => true;
      api.artifacts.page = async () => ({ artifacts: [], nextCursor: null, counts: {} });
      api.agents.channels = async () => [];
    };
    await show(<AgentViewScreen id={ADA_ID} view="routines" />, { state, server: emptyServer });
    expect(words()).toContain("Hand repetitive work to your agents");

    await show(<AgentViewScreen id={ADA_ID} view="skills" />, { state, server: emptyServer });
    expect(words()).toContain("Ada");

    await show(<AgentViewScreen id={ADA_ID} view="files" />, { state, server: emptyServer });
    expect(words()).toContain("Ada");

    await show(<AgentViewScreen id={ADA_ID} view="channels" />, { state, server: emptyServer });
    expect(words()).toContain("@ada");
  });

  test("loading state renders cleanly while server queries are pending", async () => {
    const state = seedState();
    const pending = new Promise<never>(() => {});
    for (const view of ["routines", "skills", "files", "channels"] as const) {
      await show(<AgentViewScreen id={ADA_ID} view={view} />, {
        state,
        server: (api) => {
          api.routines.list = () => pending;
          api.skills.forAgent = () => pending;
          api.artifacts.page = () => pending;
          api.agents.channels = () => pending;
        },
      });
      expect(words()).toContain("Ada");
    }
  });

  test("large text (fontScale 2) shows agent identity on every pushed section view", async () => {
    const state = seedState();
    for (const view of ["routines", "skills", "files", "channels"] as const) {
      await show(<AgentViewScreen id={ADA_ID} view={view} />, {
        state,
        fontScale: 2,
        server: (api) => {
          api.routines.list = async () => [makeRoutine()];
          api.skills.forAgent = async () => [makeSkill()];
          api.artifacts.page = async () => ({ artifacts: [makeArtifact()], nextCursor: null, counts: { document: 1 } });
          api.agents.channels = async () => [{ id: ENG_ID, name: "eng", autoReply: true }];
        },
      });
      expect(words()).toContain("Ada");
      expect(words()).toContain("@ada");
    }
  });

  test("right-hand channels route blocks without querying and right-hand seesDetails:false is denied by AgentGate", async () => {
    const state = withRightHand(seedState());
    let channelCalls = 0;
    const server = (api: Parameters<NonNullable<Parameters<typeof show>[1]>["server"] & object>[0]) => {
      api.agents.channels = async () => {
        channelCalls += 1;
        return [{ id: ENG_ID, name: "eng", autoReply: true }];
      };
    };
    await show(<AgentViewScreen id={LODI_ID} view="channels" />, { state, server });
    await settle();
    expect(channelCalls).toBe(0);
    expect(words()).not.toContain("#eng");

    const deniedState = withRightHand(seedState());
    let revoke = false;
    const { client } = await show(<AgentProfileScreen id={LODI_ID} />, {
      state: deniedState,
      server: (api) => {
        const origList = api.agents.list.bind(api.agents);
        api.agents.list = async (...args) =>
          (await origList(...args)).map((a) => (a.id === LODI_ID && revoke ? { ...a, seesDetails: false } : a));
        api.routines.list = async () => [makeRoutine({ agentId: LODI_ID })];
        api.skills.forAgent = async () => [makeSkill()];
      },
    });
    expect(words()).toContain("1 on");
    revoke = true;
    await act(async () => {
      await client.invalidateQueries();
    });
    await until(() => expect(words()).not.toContain("1 on"));
    expect(controls().some((b) => b.startsWith("Routines"))).toBe(false);

    await show(<AgentViewScreen id={LODI_ID} view="routines" />, {
      state: deniedState,
      server: (api) => {
        const origList = api.agents.list.bind(api.agents);
        api.agents.list = async (...args) =>
          (await origList(...args)).map((a) => (a.id === LODI_ID ? { ...a, seesDetails: false } : a));
      },
    });
    expect(pressable("New routine")).toBeNull();
    expect(words()).toMatch(/details|hidden|owner|access/i);
  });

  test("archiving from AgentMoreScreen keeps the sheet host mounted and dismisses to /agents after optimistic removal", async () => {
    const state = seedState();
    await show(<AgentMoreScreen agentId={ADA_ID} />, {
      state,
      server: (api) => {
        api.agents.archiveImpact = async () => ({
          routines: { count: 0, names: [] },
          widgets: { count: 0, boards: [] },
          tasks: { count: 0, items: [] },
          channels: { count: 0, leads: [], answers: [] },
          approvals: { count: 0 },
          surfaces: [],
          successors: [],
          suggested: null,
        });
        api.agents.archive = async () => ({ routinesKept: 0, routines: 0, tasks: 0, channels: 0 });
      },
    });
    await press(/^Archive Ada/);
    await until(() => expect(pressable("Archive")).not.toBeNull());
    await press("Archive");
    await until(() => expect(phone.opened.at(-1)).toBe("/agents"));
  });

  test("routines 403 refetch hides New routine toolbar action even when cached routines exist", async () => {
    const state = seedState();
    let refuse = false;
    const { client } = await show(<AgentViewScreen id={ADA_ID} view="routines" />, {
      state,
      server: (api) => {
        api.routines.list = async () => {
          if (refuse) throw new ApiError(403, "forbidden", "Denied");
          return [makeRoutine({ name: "Ada morning" })];
        };
      },
    });
    expect(pressable("New routine")).not.toBeNull();
    refuse = true;
    await act(async () => {
      await client.invalidateQueries();
    });
    await until(() => expect(pressable("New routine")).toBeNull());
    expect(words()).not.toContain("Ada morning");
  });

  test("Learns on their own waits while pending and offers Retry on 500 without guessing On", async () => {
    const state = seedState();
    let learnsCalls = 0;
    const setLearnsCalls: boolean[] = [];
    let fail = true;
    await show(<AgentViewScreen id={ADA_ID} view="skills" />, {
      state,
      server: (api) => {
        api.skills.forAgent = async () => [makeSkill()];
        api.skills.learns = async () => {
          learnsCalls += 1;
          if (fail) throw new ApiError(500, "internal", "Err");
          return false;
        };
        api.skills.setLearns = async (_org, _agent, on) => {
          setLearnsCalls.push(on);
        };
      },
    });
    expect(learnsCalls).toBeGreaterThan(0);
    expect(pressable(/^Learns on their own/)).toBeNull();
    expect(pressable("Try again")).not.toBeNull();
    fail = false;
    await press("Try again");
    await until(() => expect(pressable(/^Learns on their own/)).not.toBeNull());
    await press(/^Learns on their own/);
    expect(setLearnsCalls).toEqual([true]);
  });

  test("Databases handles 500 Retry without bypassing list dependency and clears cache on 403", async () => {
    const state = seedState();
    let mode: "ok" | "fail" | "forbid" = "ok";
    let grantCalls = 0;
    const { client } = await show(<AgentViewScreen id={ADA_ID} view="access" />, {
      state,
      server: (api) => {
        api.databases.list = async () => {
          if (mode === "fail") throw new ApiError(500, "internal", "DB list down");
          if (mode === "forbid") throw new ApiError(403, "forbidden", "No DB list");
          return [{ id: "db-1", label: "Analytics DB" } as unknown as DatabaseConnection];
        };
        api.databases.agent = async () => {
          grantCalls += 1;
          return [{ connectionId: "db-1", level: "read", policy: { tables: ["orders"] } } as AgentDatabase];
        };
      },
    });
    expect(words()).toContain("Analytics DB");
    mode = "fail";
    await act(async () => {
      await client.invalidateQueries({ queryKey: keys.databases(ORG_ID) });
    });
    await until(() => expect(pressable("Try again")).not.toBeNull());
    const callsBeforeRetry = grantCalls;
    await press("Try again");
    expect(grantCalls).toBe(callsBeforeRetry);
    mode = "ok";
    await press("Try again");
    await until(() => expect(words()).toContain("Analytics DB"));
    mode = "forbid";
    await act(async () => {
      await client.invalidateQueries();
    });
    await until(() => expect(words()).not.toContain("Analytics DB"));

    let emptyList = false;
    const { client: emptyClient } = await show(<AgentViewScreen id={ADA_ID} view="access" />, {
      state,
      server: (api) => {
        api.databases.list = async () =>
          emptyList ? [] : [{ id: "db-1", label: "Analytics DB" } as unknown as DatabaseConnection];
        api.databases.agent = async () => {
          throw new ApiError(500, "internal", "Grants failed");
        };
      },
    });
    await until(() => expect(pressable("Try again")).not.toBeNull());
    emptyList = true;
    await act(async () => {
      await emptyClient.invalidateQueries({ queryKey: keys.databases(ORG_ID) });
    });
    await until(() => expect(pressable("Try again")).toBeNull());
    expect(words()).not.toContain("Databases");
  });

  test("searching routines for a completed one-off shows Done without showing No results", async () => {
    const state = seedState();
    const routines: Routine[] = [
      ...Array.from({ length: 8 }, (_, i) => makeRoutine({ id: `rt-${i}`, name: `Daily check ${i}`, agentId: ADA_ID })),
      makeRoutine({
        id: "rt-done",
        name: "Quarterly archive run",
        agentId: ADA_ID,
        active: false,
        state: "paused",
        trigger: { type: "once", at: "2026-12-20T09:00:00.000Z", timezone: "UTC", description: "Once" },
        lastRun: makeRun({ id: "run-done", at: "2026-12-20T09:00:00.000Z", summary: "Done" }),
        nextRunAt: null,
      }),
    ];
    await show(<AgentViewScreen id={ADA_ID} view="routines" />, {
      state,
      server: (api) => {
        api.routines.list = async () => routines;
      },
    });
    await type("Search routines", "Quarterly");
    expect(words()).not.toContain("No results");
    expect(words()).toContain("Done");
  });
});
