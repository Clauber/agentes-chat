import { describe, expect, test } from "bun:test";
import {
  type Agent,
  type AgentSkill,
  type ApiClient,
  ApiError,
  type Artifact,
  type ArtifactFilters,
  type DatabaseConnection,
  type DatabasePolicy,
  type Routine,
} from "@agenteschat/client";
import { fakeAgentEmailOf, fakeDatabasesOf, LODI_ID, withRightHand } from "../../../web/test/fake-api";
import {
  AGENT_SECTION_VIEWS,
  agentAccessGate,
  agentEmailMode,
  agentFilesFilters,
  agentRoutinesSplit,
  agentSkillsSplit,
  canEditInstructions,
  isRefused,
} from "../../src/features/agents/sections";
import { featureKeysEn } from "../../src/features/i18n/keys.en";
import { back } from "../native";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  GENERAL_ID,
  meWithRole,
  ORG_ID,
  phone,
  press,
  pressable,
  seedState,
  show,
  tell,
  type,
  until,
  words,
} from "../render";

const { AgentProfileScreen } = await import("../../src/features/agents/AgentProfileScreen");
const { AgentEditScreen } = await import("../../src/features/agents/AgentEditScreen");
const { AgentMoreScreen } = await import("../../src/features/agents/AgentMoreScreen");
const { AgentSectionScreen } = await import("../../src/features/agents/AgentSectionScreen");
const { RoutineForm } = await import("../../src/features/routines/RoutineForm");

const as = (...permissions: string[]) => {
  const state = seedState();
  meWithRole(state, permissions);
  return state;
};

const adaIn = (state: FakeState) => state.agents.find((a) => a.id === ADA_ID) as (typeof state.agents)[number];
const atlasIn = (state: FakeState) => state.agents.find((a) => a.id === ATLAS_ID) as (typeof state.agents)[number];

const sampleAgent = (over: Partial<Agent> = {}): Agent => ({
  id: ADA_ID,
  name: "Ada",
  handle: "ada",
  role: "Engineer",
  instructions: "Write clean TypeScript.",
  model: "claude-sonnet-4-5",
  ownerUserId: "u-joao",
  ownerRoleId: null,
  hasCredential: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  canTalk: true,
  seesDetails: true,
  canEdit: true,
  canManage: true,
  canManageRoutines: true,
  ...over,
});

const sampleRoutine = (over: Partial<Routine> = {}): Routine => ({
  id: "rt-1",
  name: "Daily triage",
  agentId: ADA_ID,
  prompt: "Check open bugs.",
  trigger: {
    type: "schedule",
    cron: "0 9 * * *",
    timezone: "UTC",
    description: "Every day at 9:00 AM",
    rule: { freq: "daily", interval: 1, times: ["09:00"], timezone: "UTC" },
  },
  target: { type: "channel", channelId: GENERAL_ID },
  active: true,
  pausedReason: null,
  failuresInRow: 0,
  state: "active",
  waitingFor: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  access: "read",
  report: "when_new",
  nextRunAt: "2026-12-28T09:00:00.000Z",
  lastRun: null,
  recentRuns: [],
  health: { ok: 1, silent: 0, failed: 0, skipped: 0, missed: 0, total: 1 },
  usage: { runs: 1, tokens: 100, costNanoUsd: 0, billedTo: "api" },
  brain: { kind: "model", machineName: null },
  createdByUserId: "u-joao",
  canManage: true,
  canSeeDetails: true,
  scriptsAllowed: false,
  ...over,
});

const sampleSkill = (over: Partial<AgentSkill> = {}): AgentSkill => ({
  id: "sk-1",
  name: "Code review",
  description: "Reviews pull requests carefully.",
  source: "manual",
  sourceUrl: null,
  version: 1,
  defaultForNewAgents: false,
  metadata: {},
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
  enabled: true,
  agentWeekUses: 3,
  agentLastUsedAt: "2026-12-26T10:00:00.000Z",
  ...over,
});

const sampleArtifact = (over: Partial<Artifact> = {}): Artifact => ({
  id: "art-1",
  kind: "document",
  title: "Weekly architecture notes",
  version: 1,
  channelId: GENERAL_ID,
  threadId: null,
  folderId: null,
  createdBy: { type: "agent", id: ADA_ID },
  updatedBy: { type: "agent", id: ADA_ID },
  createdAt: "2026-12-26T10:00:00.000Z",
  updatedAt: "2026-12-27T10:00:00.000Z",
  canEdit: true,
  canDelete: true,
  untrusted: false,
  audience: { kind: "channel", name: "general", private: false },
  ...over,
});

const sampleDb = (over: Partial<DatabaseConnection> = {}): DatabaseConnection => ({
  id: "db-1",
  label: "Production analytics",
  provider: "supabase",
  host: "db.example.com",
  port: 5432,
  database: "analytics",
  wholeServer: false,
  databasePrefix: null,
  databaseCount: null,
  username: "agentes_read",
  sslmode: "require",
  status: "active",
  lastError: null,
  canWrite: false,
  suggestedHidden: [],
  offActions: [],
  agents: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

const withMail =
  (state: "on" | "off" = "on") =>
  (api: ApiClient) => {
    const mail = fakeAgentEmailOf.get(api);
    if (!mail) throw new Error("missing fake agent email");
    mail.on();
    if (state === "off") {
      const settings = mail.settings.get(ADA_ID);
      if (settings) Object.assign(settings, { enabled: false, state: "off" });
    }
  };

describe("sections pure logic", () => {
  test("agentAccessGate distinguishes missing, former, hidden, denied, and allowed", () => {
    expect(agentAccessGate(undefined)).toEqual({ kind: "missing" });
    expect(agentAccessGate(sampleAgent({ former: "archived", name: "Old Ada" }))).toEqual({
      kind: "former",
      name: "Old Ada",
    });
    expect(
      agentAccessGate(
        sampleAgent({
          audience: { mode: "owner", userIds: [], roleIds: [] },
          canTalk: false,
          seesDetails: false,
        }),
      ),
    ).toEqual({
      kind: "hidden",
    });
    const denied = sampleAgent({
      audience: { mode: "people", userIds: ["u-other"], roleIds: [] },
      seesDetails: false,
      canTalk: false,
    });
    expect(agentAccessGate(denied)).toEqual({ kind: "denied", agent: denied });
    const allowed = sampleAgent({ seesDetails: true });
    expect(agentAccessGate(allowed)).toEqual({ kind: "allowed", agent: allowed });
  });

  test("agentEmailMode hides unconfigured or non-on email for members, allows copy when on, manage for editors", () => {
    expect(agentEmailMode(undefined)).toBe("hidden");
    expect(agentEmailMode({ canEdit: true })).toBe("hidden");
    expect(agentEmailMode({ email: { address: "ada@example.com", state: "on" }, canEdit: false })).toBe("copy");
    expect(agentEmailMode({ email: { address: "ada@example.com", state: "off" }, canEdit: false })).toBe("hidden");
    expect(agentEmailMode({ email: { address: "ada@example.com", state: "off" }, canEdit: true })).toBe("manage");
    expect(agentEmailMode({ email: { address: "ada@example.com", state: "on" }, canEdit: true })).toBe("manage");
  });

  test("agentRoutinesSplit filters strictly by agentId, splits active/paused/done, and finds earliest nextRun", () => {
    const list: Routine[] = [
      sampleRoutine({ id: "a-late", agentId: ADA_ID, active: true, nextRunAt: "2026-12-29T12:00:00.000Z" }),
      sampleRoutine({
        id: "a-early",
        agentId: ADA_ID,
        active: true,
        nextRunAt: "2026-12-28T08:00:00.000Z",
        trigger: {
          type: "schedule",
          cron: "0 8 * * *",
          timezone: "America/Sao_Paulo",
          description: "Daily at 8:00 AM",
        },
      }),
      sampleRoutine({ id: "a-paused", agentId: ADA_ID, active: false, state: "paused", nextRunAt: null }),
      sampleRoutine({
        id: "a-done",
        agentId: ADA_ID,
        active: false,
        state: "paused",
        nextRunAt: null,
        trigger: { type: "once", at: "2026-12-20T09:00:00.000Z", timezone: "UTC", description: "Once" },
      }),
      sampleRoutine({ id: "other", agentId: ATLAS_ID, active: true, nextRunAt: "2026-12-27T13:00:00.000Z" }),
    ];
    const split = agentRoutinesSplit(list, ADA_ID);
    expect(split.active.map((r) => r.id)).toEqual(["a-late", "a-early"]);
    expect(split.paused.map((r) => r.id)).toEqual(["a-paused"]);
    expect(split.done.map((r) => r.id)).toEqual(["a-done"]);
    expect(split.total).toBe(4);
    expect(split.nextRun).toEqual({ at: "2026-12-28T08:00:00.000Z", zone: "America/Sao_Paulo" });
  });

  test("agentSkillsSplit separates enabled (usage desc, then name) and available (by name)", () => {
    const split = agentSkillsSplit([
      sampleSkill({ id: "s1", name: "Beta", enabled: true, agentWeekUses: 1 }),
      sampleSkill({ id: "s2", name: "Alpha", enabled: true, agentWeekUses: 5 }),
      sampleSkill({ id: "s3", name: "Aardvark", enabled: true, agentWeekUses: 1 }),
      sampleSkill({ id: "s4", name: "Zeta", enabled: false, agentWeekUses: 0 }),
      sampleSkill({ id: "s5", name: "Delta", enabled: false, agentWeekUses: 0 }),
    ]);
    expect(split.enabled.map((s) => s.id)).toEqual(["s2", "s3", "s1"]);
    expect(split.available.map((s) => s.id)).toEqual(["s5", "s4"]);
    expect(split.enabledCount).toBe(3);
    expect(split.totalCount).toBe(5);
  });

  test("agentFilesFilters scopes strictly to author agent + changed and merges drive filters", () => {
    expect(agentFilesFilters(ADA_ID, "report", "documents")).toEqual({
      author: { type: "agent", id: ADA_ID },
      changed: true,
      q: "report",
      kinds: ["document", "file"],
    });
    expect(agentFilesFilters(ADA_ID, "", "all")).toEqual({
      author: { type: "agent", id: ADA_ID },
      changed: true,
    });
  });

  test("canEditInstructions and isRefused match server rules", () => {
    expect(canEditInstructions(sampleAgent({ canManage: true, canEdit: false }), { owner: false })).toBe(true);
    expect(canEditInstructions(sampleAgent({ canManage: false, canEdit: true }), { owner: false })).toBe(true);
    expect(canEditInstructions(sampleAgent({ canManage: false, canEdit: false }), { owner: true })).toBe(true);
    expect(canEditInstructions(sampleAgent({ canManage: false, canEdit: false }), { owner: false })).toBe(false);
    expect(
      canEditInstructions(sampleAgent({ builtin: "right_hand", canManage: false, canEdit: true }), { owner: false }),
    ).toBe(true);
    expect(isRefused(new ApiError(403, "forbidden", "Denied"))).toBe(true);
    expect(isRefused({ status: 403 })).toBe(true);
    expect(isRefused(new ApiError(500, "internal", "Boom"))).toBe(false);
    expect(isRefused(new Error("network"))).toBe(false);
  });
});

describe("Profile and Edit entry points and email visibility", () => {
  test("AgentProfileScreen reaches Instructions, Routines, Skills, Files, Access, Brain/AI and hides unconfigured Email", async () => {
    await show(<AgentProfileScreen id={ADA_ID} />);
    expect(words()).not.toContain("Email");

    await press("Instructions");
    await press("Routines");
    await press("Skills");
    await press("Files");
    await press("Apps");
    expect(phone.opened).toEqual([
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "instructions" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "routines" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "skills" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "files" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "access" } },
    ]);
  });

  test("AgentEditScreen reaches Routines, Skills, Files, Access, Thinks with, Channels, Computer and shows Email only when visible", async () => {
    await show(<AgentEditScreen id={ADA_ID} />);
    expect(words()).not.toContain("Email");
    await press("Routines");
    await press("Skills");
    await press("Files");
    await press("Apps");
    await press("Channels");
    expect(phone.opened).toEqual([
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "routines" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "skills" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "files" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "access" } },
      { pathname: "/agent-view/[id]", params: { id: ADA_ID, v: "channels" } },
    ]);
    expect(pressable("Thinks with")).not.toBeNull();
    expect(words()).toContain("Computer");

    await show(<AgentEditScreen id={ADA_ID} />, { server: withMail("on") });
    expect(words()).toContain("Email");
    await press("Email");
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-email/[id]", params: { id: ADA_ID } });

    const member = as();
    await show(<AgentProfileScreen id={ADA_ID} />, { state: member, server: withMail("off") });
    expect(words()).not.toContain("Email");
    await show(<AgentEditScreen id={ADA_ID} />, { state: member, server: withMail("off") });
    expect(words()).not.toContain("Email");
  });
});

describe("AgentRoutinesView and RoutineForm agent pre-selection", () => {
  const twoAgentRoutines =
    (canManage = true) =>
    (api: ApiClient) => {
      api.routines.list = async () => [
        sampleRoutine({
          id: "rt-active",
          name: "Ada active check",
          agentId: ADA_ID,
          active: true,
          state: "active",
          canManage,
          nextRunAt: "2026-12-28T09:00:00.000Z",
          recentRuns: [
            {
              id: "run-1",
              at: "2026-12-27T09:00:00.000Z",
              status: "reported",
              code: null,
              summary: "All good",
              brain: "model",
              link: null,
              finishedAt: "2026-12-27T09:01:00.000Z",
            },
          ],
        }),
        sampleRoutine({
          id: "rt-paused",
          name: "Ada paused sync",
          agentId: ADA_ID,
          active: false,
          state: "paused",
          nextRunAt: null,
          canManage,
        }),
        sampleRoutine({
          id: "rt-done",
          name: "Ada finished once",
          agentId: ADA_ID,
          active: false,
          state: "paused",
          nextRunAt: null,
          trigger: { type: "once", at: "2026-12-20T09:00:00.000Z", timezone: "UTC", description: "Once" },
          canManage,
        }),
        sampleRoutine({
          id: "rt-atlas",
          name: "Atlas secret routine",
          agentId: ATLAS_ID,
          active: true,
          state: "active",
          canManage: true,
        }),
      ];
    };

  test("filters strictly to Ada, shows active/paused/done, supports pause, resume, open detail, and New routine with agentId", async () => {
    const setActiveCalls: [string, boolean][] = [];
    const server = (api: ApiClient) => {
      twoAgentRoutines(true)(api);
      api.routines.setActive = async (_org, id, active) => {
        setActiveCalls.push([id, active]);
        return sampleRoutine({ id, active, state: active ? "active" : "paused" });
      };
    };
    await show(<AgentSectionScreen id={ADA_ID} view="routines" />, { server });
    expect(words()).toContain("Ada");
    expect(words()).toContain("@ada");
    expect(words()).toContain("Ada active check");
    expect(words()).toContain("Ada paused sync");
    expect(words()).not.toContain("Atlas secret routine");
    expect(words()).toContain("Done");

    await press("Pause");
    await press("Resume");
    expect(setActiveCalls).toEqual([
      ["rt-active", false],
      ["rt-paused", true],
    ]);

    await press("New routine");
    expect(phone.opened.at(-1)).toEqual({ pathname: "/routines/new", params: { agentId: ADA_ID } });

    await press("Ada active check");
    expect(phone.opened.at(-1)).toBe("/routines/rt-active");
  });

  test("member without routine manage right sees routines read-only with no New routine or pause/resume buttons", async () => {
    const state = as();
    adaIn(state).canManageRoutines = false;
    await show(<AgentSectionScreen id={ADA_ID} view="routines" />, { state, server: twoAgentRoutines(false) });
    expect(words()).toContain("Ada active check");
    expect(words()).toContain("Ada paused sync");
    expect(words()).not.toContain("Atlas secret routine");
    expect(pressable("New routine")).toBeNull();
    expect(pressable("Pause")).toBeNull();
    expect(pressable("Resume")).toBeNull();
    expect(words()).toContain("Only admins change settings.");
  });

  test("RoutineForm pre-selects initialAgentId when createsRoutinesFor allows it", async () => {
    await show(<RoutineForm editId={null} initialAgentId={ATLAS_ID} />);
    expect(words()).toContain("Atlas");
    const whoRow = controls().find((c) => c.startsWith("Who does it"));
    expect(whoRow).toContain("Atlas");
  });
});

describe("AgentInstructionsView and single editor round-trip", () => {
  test("editor reads instructions, navigates to AgentEditScreen, saves updated text, and readback reflects it", async () => {
    const state = seedState();
    adaIn(state).instructions = "Initial Ada instructions.";
    await show(<AgentSectionScreen id={ADA_ID} view="instructions" />, { state });
    expect(words()).toContain("Ada");
    expect(words()).toContain("@ada");
    expect(words()).toContain("Initial Ada instructions.");
    await press("Edit");
    expect(phone.opened).toEqual([{ pathname: "/agent-edit", params: { id: ADA_ID } }]);

    await show(<AgentEditScreen id={ADA_ID} />, { state });
    await type("Instructions", "Updated Ada instructions after save.");
    await press("Save");
    expect(asked(state, "agents.update").map((a) => a.slice(1))).toEqual([
      [ADA_ID, { instructions: "Updated Ada instructions after save." }],
    ]);

    await show(<AgentSectionScreen id={ADA_ID} view="instructions" />, { state });
    expect(words()).toContain("Updated Ada instructions after save.");

    await show(<AgentEditScreen id={ADA_ID} />, { state });
    await type("Instructions", "Temporary discarded text.");
    await tell(() => back());
    await press("Discard");
    expect(asked(state, "agents.update")).toHaveLength(1);
    await show(<AgentSectionScreen id={ADA_ID} view="instructions" />, { state });
    expect(words()).toContain("Updated Ada instructions after save.");
    expect(words()).not.toContain("Temporary discarded text.");
  });

  test("member without edit right reads instructions with read-only notice and no Edit button, and sees AgentEditScreen read-only", async () => {
    const state = as();
    adaIn(state).instructions = "Member readable guidance.";
    await show(<AgentSectionScreen id={ADA_ID} view="instructions" />, { state });
    expect(words()).toContain("Member readable guidance.");
    expect(pressable("Edit")).toBeNull();
    expect(words()).toContain(featureKeysEn.agentEdit.adminsOnly);

    await show(<AgentEditScreen id={ADA_ID} />, { state });
    expect(pressable("Save")).toBeNull();
    expect(words()).toContain("Member readable guidance.");
  });
});

describe("AgentSkillsView", () => {
  const withSkills = () => (api: ApiClient) => {
    const list: AgentSkill[] = [
      sampleSkill({ id: "sk-enabled", name: "SQL Tuning", enabled: true, agentWeekUses: 4 }),
      sampleSkill({ id: "sk-available", name: "Release Notes", enabled: false, agentWeekUses: 0 }),
    ];
    let learns = true;
    api.skills.forAgent = async () => list.map((s) => ({ ...s }));
    api.skills.setForAgent = async (_orgId, _agentId, changes) => {
      for (const ch of changes) {
        const item = list.find((s) => s.id === ch.skillId);
        if (item) item.enabled = ch.enabled;
      }
      return list.map((s) => ({ ...s }));
    };
    api.skills.learns = async () => learns;
    api.skills.setLearns = async (_org, _agentId, on) => {
      learns = on;
    };
  };

  test("editor toggles skills on and off and toggles learns on its own", async () => {
    const assigned: unknown[] = [];
    const learnsCalls: boolean[] = [];
    const server = (api: ApiClient) => {
      withSkills()(api);
      const origSet = api.skills.setForAgent;
      api.skills.setForAgent = async (orgId, agentId, changes) => {
        assigned.push([agentId, changes]);
        return origSet(orgId, agentId, changes);
      };
      const origLearns = api.skills.setLearns;
      api.skills.setLearns = async (orgId, agentId, on) => {
        learnsCalls.push(on);
        await origLearns?.(orgId, agentId, on);
      };
    };
    await show(<AgentSectionScreen id={ADA_ID} view="skills" />, { server });
    expect(words()).toContain("Ada");
    expect(words()).toContain("SQL Tuning");
    expect(words()).toContain("4 times this week");
    expect(words()).toContain("Release Notes");

    await press("SQL Tuning");
    await press("Release Notes");
    await press("Learns on its own");

    expect(assigned).toEqual([
      [ADA_ID, [{ skillId: "sk-enabled", enabled: false }]],
      [ADA_ID, [{ skillId: "sk-available", enabled: true }]],
    ]);
    expect(learnsCalls).toEqual([false]);
  });

  test("member without edit right sees enabled skills read-only, learns toggle disabled, and read-only notice", async () => {
    const state = as();
    await show(<AgentSectionScreen id={ADA_ID} view="skills" />, { state, server: withSkills() });
    expect(words()).toContain("SQL Tuning");
    expect(words()).not.toContain("Release Notes");
    expect(controls().find((c) => c.startsWith("Learns on its own"))).toMatch(/\(off\)$/);
    expect(words()).toContain(featureKeysEn.agentEdit.adminsOnly);

    await press("SQL Tuning");
    expect(phone.opened.at(-1)).toBe("/settings/skills/sk-enabled");
  });
});

describe("AgentFilesView", () => {
  test("passes author agent + changed filters, excludes other agent files, filters by type, and opens files", async () => {
    const receivedFilters: ArtifactFilters[] = [];
    const adaDoc = sampleArtifact({ id: "art-ada-doc", title: "Ada Design Doc", kind: "document" });
    const adaDiff = sampleArtifact({ id: "art-ada-diff", title: "Ada Patch Diff", kind: "diff" });
    const atlasDoc = sampleArtifact({
      id: "art-atlas-doc",
      title: "Atlas Quarterly Report",
      createdBy: { type: "agent", id: ATLAS_ID },
      updatedBy: { type: "agent", id: ATLAS_ID },
    });
    const all = [adaDoc, adaDiff, atlasDoc];

    await show(<AgentSectionScreen id={ADA_ID} view="files" />, {
      server: (api) => {
        api.artifacts.page = async (_org, filters = {}) => {
          receivedFilters.push(filters);
          const filtered = all.filter((a) => {
            if (filters.author && (a.createdBy.type !== filters.author.type || a.createdBy.id !== filters.author.id)) {
              return false;
            }
            if (filters.kinds?.length && !filters.kinds.includes(a.kind)) return false;
            if (filters.q && !a.title.toLowerCase().includes(filters.q.toLowerCase())) return false;
            return true;
          });
          return { artifacts: filtered, nextCursor: null };
        };
      },
    });

    await until(() => expect(words()).toContain("Ada Design Doc"));
    expect(words()).toContain("Ada Patch Diff");
    expect(words()).not.toContain("Atlas Quarterly Report");
    expect(receivedFilters[0]).toEqual({ author: { type: "agent", id: ADA_ID }, changed: true });

    await press("Diffs");
    await until(() => expect(words()).not.toContain("Ada Design Doc"));
    expect(words()).toContain("Ada Patch Diff");
    expect(receivedFilters.at(-1)).toEqual({
      author: { type: "agent", id: ADA_ID },
      changed: true,
      kinds: ["diff"],
    });
  });
});

describe("Access and Settings extras (Channels, Owner, Group, Computer, Databases, Archive, Audience)", () => {
  test("Channels screen lets admin and owners add/remove per channel atomically, read-only for member and right-hand", async () => {
    const state = seedState();
    await show(<AgentSectionScreen id={ADA_ID} view="channels" />, { state });
    expect(words()).toContain("Ada");
    await press("eng");
    await press("Save");
    expect(asked(state, "agents.setChannels")).toEqual([]);
    expect(asked(state, "chat.removeMember")).toEqual([[ORG_ID, ENG_ID, { agentId: ADA_ID }]]);

    await show(<AgentSectionScreen id={ADA_ID} view="channels" />, { state: as() });
    expect(pressable("Save")).toBeNull();
    expect(words()).toContain("Only admins change this");

    const ownerState = as();
    const myId = ownerState.me?.user.id ?? "";
    adaIn(ownerState).ownerUserId = myId;
    await show(<AgentSectionScreen id={ADA_ID} view="channels" />, { state: ownerState });
    await press("eng");
    await press("Save");
    expect(asked(ownerState, "chat.removeMember")).toEqual([[ORG_ID, ENG_ID, { agentId: ADA_ID }]]);

    const roleOwnerState = seedState();
    meWithRole(roleOwnerState, ["post"]);
    adaIn(roleOwnerState).ownerUserId = null;
    adaIn(roleOwnerState).ownerRoleId = "role-makers";
    await show(<AgentSectionScreen id={ADA_ID} view="channels" />, { state: roleOwnerState });
    expect(pressable("eng")).not.toBeNull();
    await press("eng");
    await press("Save");
    expect(asked(roleOwnerState, "chat.removeMember")).toEqual([[ORG_ID, ENG_ID, { agentId: ADA_ID }]]);

    const rightHandState = seedState();
    adaIn(rightHandState).builtin = "right_hand";
    await show(<AgentSectionScreen id={ADA_ID} view="channels" />, { state: rightHandState });
    expect(pressable("Save")).toBeNull();
  });

  test("Channels excludes DM slugs from summary row and Channels screen, and offers Retry when channel list fails", async () => {
    const state = seedState();
    await show(<AgentEditScreen id={ADA_ID} />, {
      state,
      server: (api) => {
        const origDetail = api.agents.detail;
        api.agents.detail = async (...args) => {
          const d = await origDetail(...args);
          return {
            ...d,
            channels: [...d.channels, { id: "dm-hidden-1", name: "dm-822810b219f795d2d4f8", autoReply: false }],
          };
        };
      },
    });
    expect(words()).toContain("#eng");
    expect(words()).not.toContain("dm-822810b219f795d2d4f8");

    let attempts = 0;
    await show(<AgentSectionScreen id={ADA_ID} view="channels" />, {
      state,
      server: (api) => {
        const origList = api.chat.channels;
        api.chat.channels = async (...args) => {
          attempts += 1;
          if (attempts === 1) throw new ApiError(500, "internal", "Channel list error");
          return origList(...args);
        };
      },
    });
    expect(pressable("Try again")).not.toBeNull();
    await press("Try again");
    expect(words()).toContain("eng");
  });

  test("Channels save calls only per-channel add/remove without replacing unrelated channels", async () => {
    const state = seedState();
    const general = state.channels.find((c) => c.id === GENERAL_ID);
    if (!general) throw new Error("missing general channel");
    state.channels.push({
      ...general,
      id: "ch-reports",
      name: "reports",
    });
    const added: unknown[] = [];
    const removed: unknown[] = [];
    const replaced: unknown[] = [];
    await show(<AgentSectionScreen id={ADA_ID} view="channels" />, {
      state,
      server: (api) => {
        api.chat.addMember = async (_org, channelId, member) => {
          added.push([channelId, member]);
        };
        api.chat.removeMember = async (_org, channelId, member) => {
          removed.push([channelId, member]);
        };
        api.agents.setChannels = async (...args) => {
          replaced.push(args);
          return [];
        };
      },
    });
    await press("reports");
    await press("Save");
    expect(added).toEqual([["ch-reports", { agentId: ADA_ID }]]);
    expect(removed).toEqual([]);
    expect(replaced).toEqual([]);
  });

  test("Owner picker on Profile and Edit lets admin change owner via agents.update, read-only for member", async () => {
    const state = seedState();
    await show(<AgentProfileScreen id={ADA_ID} />, { state });
    await press("Owner");
    await press("Walter");
    expect(asked(state, "agents.update").map((a) => a.slice(1))).toEqual([
      [ADA_ID, { ownerUserId: "u-walter", ownerRoleId: null }],
    ]);

    const memberState = as();
    await show(<AgentProfileScreen id={ADA_ID} />, { state: memberState });
    expect(controls().find((c) => c.startsWith("Owner"))).toMatch(/\(off\)$/);
  });

  test("Department row shows on Edit only when workspace has agentGroups and saves via agentGroups.move", async () => {
    const withoutGroups = seedState();
    await show(<AgentEditScreen id={ADA_ID} />, { state: withoutGroups });
    expect(words()).not.toContain("Department");

    const withGroups = seedState();
    withGroups.agentGroups = [
      { id: "grp-eng", name: "Engineering", agentIds: [] },
      { id: "grp-ops", name: "Operations", agentIds: [ATLAS_ID] },
    ];
    await show(<AgentEditScreen id={ADA_ID} />, { state: withGroups });
    expect(words()).toContain("Department");
    await press("Department");
    await press("Engineering");
    expect(asked(withGroups, "agentGroups.move")).toEqual([[ORG_ID, ADA_ID, { groupId: "grp-eng" }]]);
  });

  test("Databases rows show read-only access levels in Access, wait for grants while loading, and never overwrite policies", async () => {
    await show(<AgentSectionScreen id={ADA_ID} view="access" />);
    expect(words()).not.toContain("Databases");

    const restricted: DatabasePolicy = {
      databases: ["reporting"],
      tables: ["public.orders"],
      hiddenColumns: ["public.orders.ssn"],
      dailyQueryCap: 25,
      timeoutSeconds: 30,
    };
    let resolveGrants!: (rows: { connectionId: string; level: "read" | "none"; policy: DatabasePolicy }[]) => void;
    const grantsPromise = new Promise<{ connectionId: string; level: "read" | "none"; policy: DatabasePolicy }[]>(
      (resolve) => {
        resolveGrants = resolve;
      },
    );

    let failNext = false;
    const { state, client } = await show(<AgentSectionScreen id={ADA_ID} view="access" />, {
      server: (api) => {
        fakeDatabasesOf.get(api)?.connections.push(sampleDb());
        let first = true;
        api.databases.agent = () => {
          if (first) {
            first = false;
            return grantsPromise;
          }
          if (failNext) return Promise.reject(new ApiError(500, "internal", "DB refresh failed"));
          return Promise.resolve([{ connectionId: "db-1", level: "read", policy: restricted }]);
        };
      },
    });
    expect(words()).toContain("Databases");
    expect(pressable("Production analytics")).toBeNull();
    expect(words()).not.toContain("No access");

    await tell(() => resolveGrants([{ connectionId: "db-1", level: "read", policy: restricted }]));
    await until(() => expect(words()).toContain("Production analytics"));
    expect(words()).toContain("Read");
    expect(pressable("Production analytics")).toBeNull();
    expect(asked(state, "databases.setAgent")).toEqual([]);

    failNext = true;
    await tell(() => void client.invalidateQueries());
    await until(() => expect(pressable("Try again")).not.toBeNull());
    failNext = false;
    await press("Try again");
    await until(() => expect(words()).toContain("Read"));
  });

  test("Right-hand profile reaches Routines, Skills, Files, and inline Access (Can use, Databases, Approvals)", async () => {
    const state = withRightHand(seedState());
    await show(<AgentProfileScreen id={LODI_ID} />, {
      state,
      server: (api) => {
        fakeDatabasesOf.get(api)?.connections.push(sampleDb());
        api.databases.agent = async () => [];
      },
    });
    expect(words()).toContain("Routines");
    expect(words()).toContain("Skills");
    expect(words()).toContain("Files");
    expect(words()).toContain("Can use");
    expect(words()).toContain("Databases");
    expect(words()).toContain("Production analytics");
    expect(words()).toContain("Approvals");
  });

  test("Archive row shows on Edit and More for admins only and opens ArchiveAgentSheet", async () => {
    await show(<AgentEditScreen id={ADA_ID} />);
    expect(pressable("Archive Ada")).not.toBeNull();
    await press("Archive Ada");
    expect(words()).toContain("Archive Ada?");

    const nonAdminEditor = as();
    Object.assign(adaIn(nonAdminEditor), { canEdit: true, canManage: false });
    await show(<AgentEditScreen id={ADA_ID} />, { state: nonAdminEditor });
    expect(pressable("Archive Ada")).toBeNull();

    const personal = seedState();
    if (personal.me?.organizations[0]) personal.me.organizations[0].mode = "personal";
    await show(<AgentMoreScreen agentId={ADA_ID} />, { state: personal });
    expect(pressable("Archive Ada")).not.toBeNull();
  });

  test("Audience row on Profile and Edit opens WhoStep for audience editors and stays read-only for members", async () => {
    await show(<AgentProfileScreen id={ADA_ID} />);
    await press("Everyone in the workspace");
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-step/[id]", params: { id: ADA_ID, step: "who" } });

    await show(<AgentEditScreen id={ADA_ID} />);
    await press("Who can talk to Ada");
    expect(phone.opened.at(-1)).toEqual({ pathname: "/agent-step/[id]", params: { id: ADA_ID, step: "who" } });

    await show(<AgentProfileScreen id={ADA_ID} />, { state: as() });
    expect(pressable("Everyone in the workspace")).toBeNull();
  });
});

describe("Denied, loading, error, empty states, and large text across pushed views", () => {
  test("denied (!seesDetails) blocks AgentSectionScreen, AgentProfileScreen pushed view, and AgentEditScreen with no Retry", async () => {
    const deniedState = as();
    adaIn(deniedState).audience = { mode: "people", userIds: ["u-other"], roleIds: [] };

    for (const ui of [
      <AgentSectionScreen key="r" id={ADA_ID} view="routines" />,
      <AgentProfileScreen key="p" id={ADA_ID} view="access" />,
      <AgentEditScreen key="e" id={ADA_ID} />,
    ]) {
      await show(ui, { state: deniedState });
      expect(words()).toContain("Only the people Ada answers");
      expect(pressable("Try again")).toBeNull();
    }

    let routineCalls = 0;
    let skillCalls = 0;
    await show(<AgentProfileScreen id={ADA_ID} />, {
      state: deniedState,
      server: (api) => {
        const origRoutines = api.routines.list;
        api.routines.list = async (...args) => {
          routineCalls += 1;
          return origRoutines(...args);
        };
        const origSkills = api.skills.forAgent;
        api.skills.forAgent = async (...args) => {
          skillCalls += 1;
          return origSkills(...args);
        };
      },
    });
    expect(routineCalls).toBe(0);
    expect(skillCalls).toBe(0);
  });

  test("403 API refusal overrides populated instructions and removes Edit; 500 on empty instructions shows Retry", async () => {
    const refuse = () => Promise.reject(new ApiError(403, "forbidden", "Forbidden"));
    const state = seedState();
    adaIn(state).instructions = "Cached instructions that must hide on refusal.";
    await show(<AgentSectionScreen id={ADA_ID} view="instructions" />, {
      state,
      server: (api) => {
        api.agents.detail = refuse;
      },
    });
    expect(words()).toContain("Only the people Ada answers");
    expect(words()).not.toContain("Cached instructions that must hide on refusal.");
    expect(pressable("Edit")).toBeNull();
    expect(pressable("Try again")).toBeNull();

    const emptyState = seedState();
    adaIn(emptyState).instructions = "";
    let attempts = 0;
    await show(<AgentSectionScreen id={ADA_ID} view="instructions" />, {
      state: emptyState,
      server: (api) => {
        const orig = api.agents.detail;
        api.agents.detail = async (...args) => {
          attempts += 1;
          if (attempts === 1) throw new ApiError(500, "internal", "Server error");
          return orig(...args);
        };
      },
    });
    expect(pressable("Try again")).not.toBeNull();
    await press("Try again");
    expect(words()).toContain("Ada has no instructions yet");
  });

  test("403 refusal clears previously cached summary subtitles on parent Profile and Edit rows", async () => {
    let deny = false;
    const profileRender = await show(<AgentProfileScreen id={ADA_ID} />, {
      server: (api) => {
        api.routines.list = async () => {
          if (deny) throw new ApiError(403, "forbidden", "Forbidden");
          return [sampleRoutine({ id: "rt-live", agentId: ADA_ID, active: true, nextRunAt: "2026-12-28T09:00:00Z" })];
        };
        api.skills.forAgent = async () => {
          if (deny) throw new ApiError(403, "forbidden", "Forbidden");
          return [sampleSkill({ id: "sk-1", name: "SQL Tuning", enabled: true })];
        };
      },
    });
    expect(words()).toContain("next:");
    expect(words()).toContain("1 on");
    deny = true;
    await tell(() => void profileRender.client.invalidateQueries());
    await until(() => expect(words()).not.toContain("next:"));
    expect(words()).not.toContain("1 on");

    deny = false;
    const editRender = await show(<AgentEditScreen id={ADA_ID} />, {
      server: (api) => {
        const origDetail = api.agents.detail;
        api.agents.detail = async (...args) => {
          if (deny) throw new ApiError(403, "forbidden", "Forbidden");
          return origDetail(...args);
        };
      },
    });
    expect(words()).toContain("#eng");
    deny = true;
    await tell(() => void editRender.client.invalidateQueries());
    await until(() => expect(words()).not.toContain("#eng"));
  });

  test("AgentSectionScreen waits while directory is loading instead of showing missing", async () => {
    await show(<AgentSectionScreen id="pending-agent-id" view="routines" />, {
      server: (api) => {
        api.agents.list = () => new Promise(() => {});
      },
    });
    expect(words()).not.toContain("Agent not found");
  });

  test("403 API refusal shows denied state with NO Retry button; 500 error shows LoadFailed with working Retry", async () => {
    const refuse = () => Promise.reject(new ApiError(403, "forbidden", "Forbidden"));
    const failOnce = () => {
      let n = 0;
      return async () => {
        n += 1;
        if (n === 1) throw new ApiError(500, "internal", "Server error");
        return [];
      };
    };

    await show(<AgentSectionScreen id={ADA_ID} view="routines" />, {
      server: (api) => {
        api.routines.list = refuse;
      },
    });
    expect(words()).toContain("Only the people Ada answers");
    expect(pressable("Try again")).toBeNull();

    await show(<AgentSectionScreen id={ADA_ID} view="skills" />, {
      server: (api) => {
        api.skills.forAgent = refuse;
      },
    });
    expect(words()).toContain("Only the people Ada answers");
    expect(pressable("Try again")).toBeNull();

    await show(<AgentSectionScreen id={ADA_ID} view="files" />, {
      server: (api) => {
        api.artifacts.page = refuse;
      },
    });
    expect(words()).toContain("Only the people Ada answers");
    expect(pressable("Try again")).toBeNull();

    const retryRoutines = failOnce();
    await show(<AgentSectionScreen id={ADA_ID} view="routines" />, {
      server: (api) => {
        api.routines.list = retryRoutines;
      },
    });
    expect(pressable("Try again")).not.toBeNull();
    await press("Try again");
    expect(words()).toContain("Hand repeat work to your agents");
  });

  test("empty states render cleanly for instructions, routines, skills, and files", async () => {
    const state = seedState();
    adaIn(state).instructions = "";
    await show(<AgentSectionScreen id={ADA_ID} view="instructions" />, { state });
    expect(words()).toContain("Ada has no instructions yet");

    await show(<AgentSectionScreen id={ADA_ID} view="routines" />, {
      server: (api) => {
        api.routines.list = async () => [];
      },
    });
    expect(words()).toContain("Hand repeat work to your agents");

    await show(<AgentSectionScreen id={ADA_ID} view="skills" />, {
      server: (api) => {
        api.skills.forAgent = async () => [];
      },
    });
    expect(words()).toContain("Ada doesn't know any skill yet");

    await show(<AgentSectionScreen id={ADA_ID} view="files" />, {
      server: (api) => {
        api.artifacts.page = async () => ({ artifacts: [], nextCursor: null });
      },
    });
    expect(words()).toContain("Ask for a report, a table or a document");
  });

  test("loading state renders without crashing when server queries are pending", async () => {
    await show(<AgentSectionScreen id={ADA_ID} view="routines" />, {
      server: (api) => {
        api.routines.list = () => new Promise(() => {});
      },
    });
    expect(words()).toContain("Ada");
    expect(words()).not.toContain("Try again");

    await show(<AgentSectionScreen id={ADA_ID} view="skills" />, {
      server: (api) => {
        api.skills.forAgent = () => new Promise(() => {});
      },
    });
    expect(words()).toContain("Ada");
    expect(words()).not.toContain("Try again");
  });

  test("large text (fontScale 2) shows agent identity on every pushed section view", async () => {
    const state = seedState();
    atlasIn(state).role = "Principal Systems Architect";
    for (const view of AGENT_SECTION_VIEWS) {
      await show(<AgentSectionScreen id={ATLAS_ID} view={view} />, { state, fontScale: 2 });
      expect(words()).toContain("Atlas");
      expect(words()).toContain("@atlas");
    }
  });
});
