import type { ApiClient, EndedTask, ManagedTask, TaskManagerView } from "@agenteschat/client";
import { ADA_ID, ATLAS_ID, ENG_ID, type FakeState, fakeMachinesOf, NOW } from "../../web/test/fake-api";
import { notification } from "../../web/test/fakes/notifications";
import { reposOfTheApp, reposOfTheAppToAsk, skillJustInstalled } from "./skills";

/**
 * States of the made-up workspace a picture is taken of, one at a time: a manual launch names the one it opens with
 * (`-sample agents-paused`). `state` goes in before the server is made, `server` changes what that one answers.
 */
interface Sample {
  state?: (state: FakeState) => void;
  server?: (api: ApiClient) => void;
}

const ago = (minutes: number) => new Date(Math.max(NOW.getTime(), Date.now()) - minutes * 60_000).toISOString();

const task = (over: Partial<ManagedTask>): ManagedTask => ({
  runId: "r1",
  agentId: ADA_ID,
  channelId: ENG_ID,
  channelKind: "channel",
  channelName: "eng",
  threadId: null,
  status: "running",
  startedAt: ago(6),
  createdAt: ago(6),
  label: "Check the login fix on the phone",
  background: false,
  routine: null,
  plan: null,
  requester: { userId: "u-walter", name: "Walter" },
  brain: "model",
  machine: null,
  now: null,
  steps: 4,
  pendingMessageIds: [],
  canStop: true,
  ...over,
});

const stopped = (over: Partial<EndedTask>): EndedTask => ({
  runId: "e1",
  agentId: ADA_ID,
  channelId: ENG_ID,
  channelKind: "channel",
  channelName: "eng",
  threadId: null,
  status: "failed",
  label: "Write the notes of release 2.15 for everyone in the workspace",
  background: false,
  routine: null,
  startedAt: ago(50),
  finishedAt: ago(41),
  stoppedBy: null,
  stopped: "credit",
  canContinue: true,
  ...over,
});

const ahead = (hours: number) => new Date(Math.max(NOW.getTime(), Date.now()) + hours * 3_600_000).toISOString();

/** A card an agent posted in #eng, waiting to be answered. */
const offer = (action: string, label: string | undefined, text: string, minutes: number) =>
  notification({
    id: `n-${action}`,
    kind: "change_request",
    waiting: true,
    actors: [{ type: "agent", id: ADA_ID }],
    source: { channelId: ENG_ID, messageId: "m-2", agentId: ADA_ID, action, ...(label ? { label } : {}) },
    latest: { text, ...(label ? {} : { agents: 4 }) },
    createdAt: ago(minutes),
    updatedAt: ago(minutes),
  });

const manager = (view: Partial<TaskManagerView>): TaskManagerView => ({
  tasks: [],
  ended: [],
  activity: {},
  paused: null,
  ...view,
});

const PAUSED_WAIT: NonNullable<ManagedTask["wait"]> = {
  code: "agents_paused",
  key: null,
  plan: null,
  model: null,
  scope: null,
  percent: null,
  window: null,
  resetsAt: null,
  canContinue: false,
};
const held = { status: "waiting_input", held: "computer_busy", work: null, wait: PAUSED_WAIT } as const;

export const SAMPLES: Record<string, Sample> = {
  /** `/task-manager`: work going on, the pause in the bar's "…". */
  "agents-working": {
    state: (state) => {
      state.taskManager = manager({
        tasks: [task({}), task({ runId: "r2", agentId: ATLAS_ID, label: "Compare the two deploy workflows" })],
      });
    },
  },
  /** `/task-manager`, `/task-manager/r1`: every agent paused, two tasks held. An approved request of a paused run waits
   * in line: `/approval/ap-deploy` and Activity's requests. */
  "agents-paused": {
    state: (state) => {
      state.taskManager = manager({
        paused: { at: ago(12), by: { userId: "u-joao", name: "João Pedro de Albuquerque Vasconcelos" } },
        tasks: [
          task(held),
          task({ ...held, runId: "r2", agentId: ATLAS_ID, label: "Compare the two deploy workflows" }),
        ],
      });
      state.approvals = state.approvals.map((a) =>
        a.id === "ap-deploy"
          ? { ...a, status: "approved", decidedByUserId: "u-walter", decidedAt: ago(5), agentsPaused: true }
          : a,
      );
    },
  },
  /** `/task-manager`, `/task-manager/e1`, `/agent-tasks/<Ada>`: what a lack of credit stopped, one of them days ago. */
  "no-credit": {
    state: (state) => {
      state.taskManager = manager({
        ended: [
          stopped({}),
          stopped({ runId: "e2", agentId: ATLAS_ID, label: "Update the dependencies" }),
          stopped({ runId: "e3", label: "Send the weekly report", status: "done", stopped: null, canContinue: false }),
        ],
        stoppedEarlier: [
          stopped({ runId: "e4", label: "Compare the plans", startedAt: ago(4400), finishedAt: ago(4300) }),
        ],
      });
    },
  },
  /** `/activity`: a team, an app and a skill to answer, a plan almost at its limit, routines that wait for one. */
  "inbox-plans": {
    state: (state) => {
      state.notifications = [
        offer("team_proposal", undefined, "One agent for each part of the release, so nobody waits for the others.", 3),
        offer("connect_app", "Notion", "The meeting notes you asked for are kept there.", 8),
        offer("install_skill", "release-notes", "It writes every release in the same shape.", 15),
        ...["seven_day", "seven_day_opus"].map((window, i) =>
          notification({
            id: `n-${window}`,
            kind: "plan_near_limit",
            actors: [],
            source: {},
            latest: {
              plan: i ? "walter@example.com · Max" : "ChatGPT Pro",
              provider: i ? "claude_code" : "codex",
              percent: 91,
              window,
              resetsAt: ahead(60),
            },
            createdAt: ago(40 + i),
            updatedAt: ago(40 + i),
          }),
        ),
        notification({
          id: "n-routines",
          kind: "routine_waiting_plan",
          actors: [{ type: "agent", id: ATLAS_ID }],
          count: 3,
          source: { routineId: "r-backup", label: "Nightly backup" },
          latest: { title: "Nightly backup", plan: "Claude", resetsAt: ahead(30) },
          createdAt: ago(70),
          updatedAt: ago(70),
        }),
      ];
    },
  },
  /** `/issues` as a list and as the board, and `/issues/129`: tasks nobody touched for weeks, and a merge by somebody
   * with no account here. */
  "idle-tasks": {
    server: ({ issues }) => {
      const list = issues.list.bind(issues);
      const old = (n: number) => n % 3 === 0;
      const read: typeof list = async (orgId, { idle, ...filters } = {}) =>
        (await list(orgId, filters))
          .map((i) =>
            old(i.number) && i.status !== "done"
              ? { ...i, work: null, blocked: null, idleSince: ago((31 + (i.number % 60)) * 1440) }
              : i,
          )
          .filter((i) => !idle || i.idleSince);
      issues.list = read;
      issues.idleCount = async (orgId, projectId) =>
        (await read(orgId, { idle: true, ...(projectId ? { projectId } : {}) })).length;
      issues.activity = async () => [
        {
          id: "merged",
          kind: "event",
          event: "pr_merged",
          author: { type: "person", id: "u-joao" },
          text: "merged PR #42",
          textCode: "pr_merged",
          textParams: { login: "octo-dev", number: "42" },
          createdAt: ago(90),
        },
      ];
    },
  },
  /** `/chat/<eng>`: an agent's note at its plan's limit, whose "…" has Try now. */
  "plan-limit": {
    state: (state) => {
      state.messages.push({
        id: "m-limit",
        channelId: ENG_ID,
        threadId: null,
        author: { type: "agent", id: ATLAS_ID },
        body: "The Claude plan hit its limit.",
        mentionedAgentIds: [],
        agentRunId: null,
        createdAt: ago(2),
        meta: {
          bodyCode: "plan_limit_wait_unknown",
          bodyParams: { plan: "Claude" },
          usageWait: { code: "plan_limit", runId: "r-limit", forUserId: "u-walter", resetsAt: ahead(3) },
        },
      });
    },
  },
  /** `/task-manager`, then See the line: two of my requests wait for one computer, the first at the head of the line. */
  "computer-line": {
    state: (state) => {
      const line = { machineId: "m-studio", people: true, estimatedStartAt: null, of: 2 };
      const waits = { status: "queued", held: "computer_busy" } as const;
      state.taskManager = manager({
        computers: [{ id: "m-studio", name: "Studio", working: 1, inLine: 2 }],
        tasks: [
          task({ ...waits, line: { ...line, position: 1 } }),
          task({
            ...waits,
            runId: "r2",
            agentId: ATLAS_ID,
            label: "Compare the plans",
            line: { ...line, position: 2 },
          }),
        ],
      });
    },
    server: (api) => {
      const machines = fakeMachinesOf.get(api);
      const turn = {
        where: { channelId: ENG_ID, threadId: null },
        people: true,
        estimatedStartAt: null,
        after: [],
        purpose: { kind: "person" as const, userId: "u-walter" },
      };
      machines?.pair({ id: "m-studio", name: "Studio", agents: [{ id: ADA_ID, name: "Ada", handle: "ada" }] });
      machines?.setQueue({
        machineId: "m-studio",
        name: "Studio",
        working: [],
        waiting: [
          { ...turn, runId: "r1", agentId: ADA_ID, position: 1 },
          { ...turn, runId: "r2", agentId: ATLAS_ID, position: 2 },
        ],
      });
    },
  },
  /** `/usage` (its Departments), `/usage?view=people`, `/person-usage/u-joao`: what the plans used, as parts. */
  usage: {
    state: (state) => {
      const group = (id: string, name: string, agentIds: string[], color: string, icon: string, position: number) => ({
        id,
        name,
        agentIds,
        channelIds: [],
        color,
        icon,
        position,
        createdAt: ago(9000),
      });
      state.agentGroups = [
        group("g-eng", "Engineering", [ADA_ID], "green", "bolt", 0),
        group("g-ops", "Operations and customer care", [ATLAS_ID], "amber", "people", 1),
      ];
      const at = ago(0);
      const limit = { percent: 87, limitUsd: 30, monthUsd: 26, state: "near", requested: false } as const;
      const month = { since: at, until: at };
      const person = { image: null, owner: false, roleIds: [], estimated: true };
      state.peopleUsage = {
        ...month,
        month: at.slice(0, 7),
        totalUsd: 40,
        totalPaidUsd: 4,
        plansOnly: false,
        limitsOn: true,
        live: [],
        people: [
          { userId: "u-joao", name: "João Pedro de Albuquerque Vasconcelos", costUsd: 26, paidUsd: 4, ...limit },
          {
            userId: "u-walter",
            name: "Walter",
            costUsd: 14,
            paidUsd: 0,
            ...{ percent: null, limitUsd: null, monthUsd: 14, state: "none", requested: false },
          },
        ].map((p) => ({
          ...person,
          ...p,
          state: p.state as "near" | "none",
          runs: 40,
          agents: [{ agentId: ADA_ID, share: 100 }],
          limitFrom: "default",
          limitRoleId: null,
          raiseToUsd: null,
          reachedAt: null,
          caresFor: [],
          created: 1,
          lastActiveAt: at,
          now: null,
        })),
      };
      state.personUsage = {
        "u-joao": {
          ...person,
          ...month,
          userId: "u-joao",
          name: "João Pedro de Albuquerque Vasconcelos",
          money: true,
          paidUsd: 4,
          renewsAt: ahead(200),
          limit: { ...limit, limitFrom: "default", limitRoleId: null, raiseToUsd: null, reachedAt: null },
          total: 26,
          days: [{ date: at.slice(0, 10), agents: { [ADA_ID]: 16, [ATLAS_ID]: 10 } }],
          agents: [
            { agentId: ADA_ID, runs: 30, amount: 16 },
            { agentId: ATLAS_ID, runs: 10, amount: 10 },
          ],
          recent: [],
          created: [],
        },
      };
    },
  },
  /** `/settings/skills/skill-new?teach=1`: a team skill just installed asks which agents know it. */
  "skill-installed": { server: skillJustInstalled },
  /** `/settings/skills`, New › Bring from a GitHub link: why some repositories are missing, with an account to connect. */
  "skill-repos": { state: reposOfTheApp },
  /** The same place, for who doesn't manage apps: whom to ask. */
  "skill-repos-ask": { state: reposOfTheAppToAsk },
};
