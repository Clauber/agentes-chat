import { afterEach, expect, setSystemTime, test } from "bun:test";
import {
  type AgentProposalCard,
  type ApiClient,
  ApiError,
  type Connection,
  type MailAccount,
  type Routine,
  type RoutinePatch,
  type RoutineRun,
} from "@agenteschat/client";
import { act } from "react";
import { fakeMailOf } from "../../../web/test/fake-api";
import type { WhenWay } from "../../src/features/routines/useRoutineSentence";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  field,
  ORG_ID,
  on,
  phone,
  press,
  pressAction,
  seedState,
  settle,
  show,
  type,
  words,
} from "../render";

const { AgentProposalView } = await import("../../src/features/agents/ProposalCard");
const { RoutineForm } = await import("../../src/features/routines/RoutineForm");
const { RoutineScreen } = await import("../../src/features/routines/RoutineScreen");
const { draftOf } = await import("../../src/features/routines/logic");
const { PickerHost } = await import("../../src/features/shared/PickerSheet");

/** The routine's page, with what one picks from a list on it. */
const page = (
  <>
    <RoutineScreen id="rt" />
    <PickerHost />
  </>
);

/** The workspace's one routine is Ada's, as this says. */
const routineIs =
  (over: Partial<Routine>, more: (api: ApiClient) => Partial<ApiClient["routines"]> = () => ({})) =>
  (api: ApiClient) => {
    const { list } = api.routines;
    const one = async (org: string) =>
      (await list(org)).slice(0, 1).map((r) => ({ ...r, agentId: ADA_ID, name: "Digest", ...over, id: "rt" }));
    api.routines = { ...api.routines, list: one, ...more(api) };
  };

/** The workspace, where Ada answers only her owner: the reader sets up her routines, and may not talk to her. */
const adaIsPrivate = () => {
  const state = seedState();
  for (const agent of state.agents)
    if (agent.id === ADA_ID) agent.audience = { mode: "owner", userIds: [], roleIds: [] };
  return state;
};

afterEach(() => void setSystemTime());

test("a routine is made, copied or kept from a proposal only for an agent that answers who does it", async () => {
  const choices = async (editId: string | null) => {
    const state = adaIsPrivate();
    const form = (
      <>
        <RoutineForm editId={editId} />
        <PickerHost />
      </>
    );
    await show(form, { state, server: routineIs({}) });
    await press("Who does it");
    return controls().flatMap((name) => name.match(/^(Ada|Atlas)\b/)?.[1] ?? []);
  };
  expect(await choices(null)).toEqual(["Atlas"]);
  // The one it already has stays, whoever edits it.
  expect(await choices("rt")).toEqual(["Ada", "Atlas"]);

  const menu = async (state = seedState(), over: Partial<Routine> = {}) => {
    await show(<RoutineScreen id="rt" />, { state, server: routineIs(over) });
    await press("More actions: Digest");
    return controls();
  };
  expect(await menu()).toContain("Duplicate");
  expect(await menu(adaIsPrivate())).toEqual(expect.arrayContaining(["Edit"]));
  expect(controls()).not.toContain("Duplicate");

  const card: AgentProposalCard = {
    kind: "agent_proposal",
    forUserId: "u-joao",
    params: {
      draft: {
        name: "Ada",
        handle: "ada",
        role: "",
        instructions: "",
        appearance: null,
        channelIds: [],
        access: [],
        ai: { kind: "model" } as never,
        routine: { name: "Morning digest" } as never,
      },
      why: "",
    },
    state: "created",
    agentId: ADA_ID,
    decidedByUserId: "u-joao",
    decidedAt: new Date().toISOString(),
    expiresAt: new Date().toISOString(),
  };
  const kept = async (state = seedState(), decidedByUserId = "u-joao") => {
    const now = { ...card, decidedByUserId };
    await show(<AgentProposalView messageId="m" proposerId={ATLAS_ID} card={now} />, { state });
    return controls().filter((name) => name.includes("Morning digest"));
  };
  expect(await kept()).toHaveLength(1);
  expect(await kept(adaIsPrivate())).toEqual([]);
  // Who made the agent keeps the way to its routine, whoever it answers.
  expect(await kept(adaIsPrivate(), "u-walter")).toHaveLength(1);
});

test("each Vault key a routine's commands use is taken out alone, only by who changes the routine", async () => {
  const ownActions = ["SLACK_SEND_MESSAGE", "vault:DEPLOY", "vault:STAGING"];
  const state = seedState();
  await show(<RoutineScreen id="rt" />, { state, server: routineIs({ ownActions }) });
  await press("Vault keys it uses");
  await press("Ask again before using DEPLOY");
  const left = ["SLACK_SEND_MESSAGE", "vault:STAGING"];
  expect(asked(state, "routines.update")).toEqual([["rt", { ownActions: left }]]);
  await show(<RoutineScreen id="rt" />, { server: routineIs({ ownActions, canManage: false }) });
  await press("Vault keys it uses");
  expect(words()).toContain("DEPLOY");
  expect(controls().filter((name) => name.startsWith("Ask again"))).toEqual([]);
});

test("a routine's model is picked from its agent's AI by who changes it, and only read by anyone else", async () => {
  const state = seedState();
  const sent: unknown[] = [];
  const server = (over: Partial<Routine>) =>
    routineIs(over, ({ routines }) => ({
      model: async () => ({
        brain: "model",
        agentModel: "claude-opus-5-5",
        options: [],
        provider: "anthropic",
        endpointKey: null,
      }),
      update: async (org, id, patch) => {
        sent.push(patch);
        return routines.update(org, id, patch);
      },
    }));
  await show(page, { state, server: server({ model: null }) });
  expect(controls()).toContain("Model, Same as Ada");
  await press("Model");
  await press(/^Claude Haiku 5\.5/);
  expect(sent).toEqual([{ model: "claude-haiku-5-5" }]);
  await show(page, { server: server({ model: { value: "haiku", label: "Haiku" }, canManage: false }) });
  expect(words()).toContain("Haiku");
  expect(controls().filter((name) => name.startsWith("Model"))).toEqual(["Model, Haiku (off)"]);
});

test("a service's own signing secret is pasted hidden, and never shown back", async () => {
  const state = seedState();
  const trigger = {
    type: "webhook",
    url: null,
    signed: false,
    methods: ["POST"],
    groupBy: null,
    trusted: false,
  } as const;
  const sent: unknown[] = [];
  const server = routineIs({ trigger: { ...trigger, methods: ["POST"] } }, ({ routines }) => ({
    newHookSecret: (...args) => {
      sent.push(args[2]);
      return routines.newHookSecret(...args);
    },
  }));
  await show(<RoutineScreen id="rt" />, { state, server });
  await press("More options");
  await press("Use the service's secret");
  await type("The service's signing secret", " whsec-example ");
  expect(field("The service's signing secret").type).toBe("password");
  await press("Save");
  expect(sent).toEqual(["whsec-example"]);
  // Saved: the form is gone, and the secret with it.
  expect(on().queryAllByLabelText("The service's signing secret").length).toBe(0);
  expect(words()).not.toContain("whsec-example");
});

const RAN: RoutineRun = {
  id: "ran",
  at: "2026-10-25T10:00:00Z",
  status: "silent",
  code: null,
  summary: "",
  brain: "model",
  link: null,
  finishedAt: "2026-10-25T10:01:00Z",
};

test("a run is a line, and what more there is to it opens over them, with the way to the message it left", async () => {
  const told: RoutineRun = {
    ...RAN,
    id: "told",
    status: "reported",
    summary: "**Two** orders are late.\n\nAsk the carrier.",
    models: ["past-actual-model", "past-fallback-model"],
    link: { channelId: "c-eng", threadId: "th", messageId: "m" },
  };
  await show(<RoutineScreen id="rt" />, {
    server: routineIs({}, () => ({ runs: async () => [told, RAN] })),
  });
  expect(words()).toContain("Two orders are late.");
  expect(words()).not.toContain("past-actual-model");
  // The one that had nothing to say, and nothing else kept of it, is only read.
  expect(controls().filter((name) => name.startsWith("Oct 25"))).toHaveLength(1);
  await press(/^Oct 25.*Two orders are late/);
  expect(words()).toContain("Ask the carrier.");
  expect(words()).toContain("past-actual-model, past-fallback-model");
  await press("Open in the conversation");
  expect(phone.opened.at(-1)).toMatch(/c-eng.*m/);
});

test("who may not see a routine's work reads how its runs went, never what they said or thought with", async () => {
  await show(<RoutineScreen id="rt" />, {
    server: routineIs({ canSeeDetails: false }, () => ({
      runs: async () => [
        { ...RAN, status: "reported", summary: "Two orders are late.", models: ["past-actual-model"] },
      ],
    })),
  });
  expect(on().getAllByText("Oct 25")).toHaveLength(1);
  expect(words()).not.toContain("Two orders are late.");
  expect(controls().filter((name) => name.startsWith("Oct 25"))).toEqual([]);
});

test("a routine that ran many times shows the last few, and the rest at a press", async () => {
  const runs = Array.from({ length: 8 }, (_, i) => ({ ...RAN, id: `r${i}`, at: `2026-10-${20 - i}T10:00:00Z` }));
  await show(<RoutineScreen id="rt" />, { server: routineIs({}, () => ({ runs: async () => runs })) });
  expect(words()).toContain("Oct 16");
  expect(words()).not.toContain("Oct 15");
  await press("See more");
  expect(words()).toContain("Oct 13");
  expect(controls()).not.toContain("See more");
});

test("a webhook run's calls are read as it opens, for who changes the routine", async () => {
  const call = {
    n: 1,
    at: new Date().toISOString(),
    method: "POST",
    headers: {},
    bytes: 12,
    cut: false,
    binary: false,
    test: false,
  };
  const ran = { ...RAN, at: call.at, status: "reported" as const, summary: "Filed it", calls: 1 };
  const read: unknown[] = [];
  const of = (canManage: boolean) =>
    routineIs({ canManage }, () => ({
      runs: async () => [ran],
      runCalls: async (_org, _id, runId) => {
        read.push(runId);
        return [{ ...call, body: '{"invoice":7}' }];
      },
    }));
  await show(<RoutineScreen id="rt" />, { server: of(true) });
  expect(read).toEqual([]);
  await press(/Filed it$/);
  expect(read).toEqual(["ran"]);
  expect(words()).toContain("invoice");
  await show(<RoutineScreen id="rt" />, { server: of(false) });
  await press(/Filed it$/);
  expect(words()).not.toContain("Calls (1)");
  expect(read).toEqual(["ran"]);
});

/** The one routine, kept as its page changes it, and what was sent for it, in order. */
const keeps = (over: Partial<Routine> = {}, refuse?: () => Error) => {
  const sent: RoutinePatch[] = [];
  const server = (api: ApiClient) => {
    routineIs(over)(api);
    const { list } = api.routines;
    let now: Routine | undefined;
    const kept = async () => {
      now ??= (await list(ORG_ID))[0];
      return now as Routine;
    };
    api.routines = {
      ...api.routines,
      list: async () => [await kept()],
      update: async (_org, _id, { trigger, ...patch }) => {
        sent.push({ ...patch, ...(trigger ? { trigger } : {}) });
        if (refuse) throw refuse();
        now = { ...(await kept()), ...patch } as Routine;
        if (trigger?.type === "schedule" && "rule" in trigger && trigger.rule)
          now.trigger = {
            type: "schedule",
            rule: trigger.rule,
            cron: "",
            timezone: trigger.rule.timezone,
            description: "",
          };
        return now;
      },
    };
  };
  return { sent, server };
};

test("a part of a routine's sentence is pressed to change it, and only that is saved", async () => {
  const { sent, server } = keeps({ target: { type: "dm" } });
  await show(page, { server });
  expect(controls()).toContain("When, Every Monday");
  await press("When");
  await press("Monday to Friday");
  expect(controls()).toContain("When, Monday to Friday");
  await press("Time");
  await press(/^10:30\sAM/);
  await press("When it posts");
  await press(/^Every time/);
  await press("Where it delivers");
  await press("eng");
  await press("Who does it");
  await press("Atlas");
  expect(sent.map((patch) => Object.keys(patch))).toEqual([
    ["trigger"],
    ["trigger"],
    ["report"],
    ["target"],
    ["agentId"],
  ]);
  expect(sent[1]?.trigger).toMatchObject({
    rule: { freq: "daily", byWeekday: ["MO", "TU", "WE", "TH", "FR"], times: ["10:30"] },
  });
  expect(sent.slice(2)).toEqual([
    { report: "always" },
    { target: { type: "channel", channelId: ENG_ID } },
    { agentId: ATLAS_ID },
  ]);
});

test("a pick the server refuses goes back to what the routine has, and says why", async () => {
  const { sent, server } = keeps({}, () => new ApiError(403, "forbidden", "Forbidden"));
  await show(page, { server });
  await press("When");
  await press("Every day");
  expect(sent).toHaveLength(1);
  expect(controls()).toContain("When, Every Monday");
  expect(words()).toContain("You don't have permission for this");
});

test("the hour of a routine kept as a plain cron changes alone: its day stays", async () => {
  const { sent, server } = keeps({
    trigger: { type: "schedule", cron: "0 9 * * 4", timezone: "America/Sao_Paulo", description: "Thursdays" },
  });
  await show(page, { server });
  expect(controls()).toContain("When, Every Thursday");
  await press("Time");
  await press(/^2:00\sPM/);
  expect(sent).toMatchObject([
    { trigger: { type: "schedule", rule: { freq: "weekly", byWeekday: ["TH"], times: ["14:00"] } } },
  ]);
});

test("a cron nobody can pick is said in its own words, and pressing it opens the form instead of losing it", async () => {
  const { sent, server } = keeps({
    trigger: {
      type: "schedule",
      cron: "*/15 9-18 * * 1-5",
      timezone: "America/Sao_Paulo",
      description: "Office hours",
    },
  });
  await show(page, { server });
  await press("When");
  expect(phone.opened.at(-1)).toBe("/routines/new?edit=rt");
  expect(sent).toEqual([]);
});

test("a when that needs more than a pick goes on in the form, already on it", async () => {
  const { sent, server } = keeps();
  await show(page, { server });
  await press("When");
  await press("Write it your way");
  expect(phone.opened.at(-1)).toBe("/routines/new?edit=rt&when=write");
  expect(sent).toEqual([]);
  // The form it opens: the words to write, and the rest as it was.
  const form = (when: WhenWay) => (
    <>
      <RoutineForm editId="rt" when={when} />
      <PickerHost />
    </>
  );
  await show(form("write"), { server: keeps().server });
  expect(field("Your own way").value).toBe("toda segunda às 9h");
  await show(form("event"), { server: keeps().server });
  expect(controls().some((name) => name.startsWith("Event"))).toBe(true);
});

test("who only reads a routine reads its sentence, and is offered nothing the server refuses", async () => {
  await show(page, { server: keeps({ canManage: false }).server });
  expect(words()).toMatch(/Every Monday\s*at\s*9:00\sAM/);
  const said = controls().join(" | ");
  expect(said).not.toMatch(/When,|Time,|When it posts|Active|Run now|Edit/);
});

test("Run now is pressed once: what the agent does takes its place, with the way to stop it", async () => {
  // The seed's routine runs on Mondays at 9:00: in the minute before, it says "Runs now" in place of when.
  setSystemTime(new Date("2026-11-18T15:00:00Z"));
  let ran = 0;
  const { server } = keeps();
  await show(page, {
    server: (api) => {
      server(api);
      const { list } = api.routines;
      api.routines = {
        ...api.routines,
        list: async (org) => (await list(org)).map((r) => (ran ? { ...r, state: "running" } : r)),
        runNow: async (org) => {
          ran += 1;
          return { ...(await list(org))[0], state: "running" } as Routine;
        },
      };
    },
  });
  await press("Run now");
  expect(ran).toBe(1);
  expect(controls()).not.toContain("Run now");
  expect(controls()).toContain("Stop");
  // It still says when it runs next: that isn't the run's.
  expect(words()).toMatch(/Next/);
});

test("a routine its agent ended says why it is off, with its switch to turn it on again", async () => {
  const { server } = keeps({ active: false, state: "paused", pausedReason: "done" });
  await show(page, { server });
  expect(words()).toContain("Ended: its goal is met");
  expect(controls()).toContain("Active");
  await show(page, { server: keeps({ active: false, state: "paused" }).server });
  expect(words()).not.toContain("Ended");
});

test("the page's glass asks its agent, with the routine's name before the words", async () => {
  const state = seedState();
  await show(page, { state, server: keeps().server });
  await press("Ask Ada for a change");
  await type("Ask Ada for a change", "Leave out the late ones");
  await press("Send");
  const [[, , sent] = []] = asked(state, "chat.post");
  expect(sent).toMatchObject({ body: "About the routine “Digest”: Leave out the late ones" });
  expect(asked(state, "dms.open").at(-1)?.at(-1)).toMatchObject({ agentId: ADA_ID });
});

test("the form saves only what changed, and a rename leaves its when alone", async () => {
  const { sent, server } = keeps({
    trigger: { type: "schedule", cron: "0 9 * * 1", timezone: "UTC", description: "Mondays" },
  });
  await show(<RoutineForm editId="rt" />, { server });
  await type("Title", "Weekly digest");
  await press("Save");
  expect(sent).toEqual([{ name: "Weekly digest" }]);
});

test("a new routine is read as a sentence while it is made, and sent whole", async () => {
  const made: unknown[] = [];
  const form = (
    <>
      <RoutineForm editId={null} />
      <PickerHost />
    </>
  );
  await show(form, {
    server: (api) => {
      const { create } = api.routines;
      api.routines.create = async (org, input) => {
        made.push(input);
        return create(org, input);
      };
    },
  });
  expect(controls()).toContain("Create (off)");
  await press("Who does it");
  await press(/^Atlas/);
  await press("When");
  await press("Every day");
  await press("Time");
  await press(/^8:00\sAM/);
  await type("What to do", "Say which orders are late.");
  await press("Create");
  expect(made).toMatchObject([
    {
      agentId: ATLAS_ID,
      prompt: "Say which orders are late.",
      target: { type: "channel" },
      trigger: { type: "schedule", rule: { freq: "daily", times: ["08:00"] } },
      report: "when_new",
    },
  ]);
});

test("a routine that watches a mailbox its reader isn't given says so, with no address", async () => {
  const trigger = { type: "email", accountId: "someone-elses", folder: "INBOX", filter: {} } as const;
  const server = routineIs({ trigger }, (api) => {
    const mine = { id: "mine", address: "ana@example.com" } as MailAccount;
    fakeMailOf.get(api)?.accounts.push(mine);
    return {};
  });
  await show(<RoutineForm editId="rt" />, { server });
  expect(words()).toMatch(/Mailbox\s*A mailbox/);
  expect(words()).not.toContain("someone-elses");
});

const BOT: Connection = {
  id: "conn-tg",
  connector: "telegram",
  label: "Telegram",
  serverUrl: "https://api.telegram.org",
  authType: "api_key",
  accountLabel: "@acme_bot",
  tokenExpiresAt: null,
  createdAt: "2026-12-01T12:00:00.000Z",
  revokedAt: null,
};
const HEARS = "When a Telegram message arrives";
const NO_BOT = "Connect a Telegram bot first.";
/** The bot is on these agents, as a first connection is on all of them. */
const onAgents = (api: ApiClient, ids: string[]) =>
  (api.access as ApiClient["access"] & { connected: (id: string, agents: string[]) => void }).connected(BOT.id, ids);

test("a Telegram message is a choice of its own, and picking it with no bot opens Telegram's page over the form", async () => {
  const state = seedState();
  const { api, client } = await show(
    <>
      <RoutineForm editId={null} begun={{ ...draftOf(undefined, "UTC"), agentId: ATLAS_ID }} />
      <PickerHost />
    </>,
    { state },
  );
  await type("What to do", "Answer who writes.");
  await press("When");
  await press("When an event happens");
  await press("Event");
  expect(controls().filter((name) => /Telegram/.test(name))).toEqual([]);
  await press("PR opened on GitHub");
  await press("When");
  await press(HEARS);
  expect(phone.opened.at(-1)).toMatch(/service\/telegram/);
  expect(words()).toContain(NO_BOT);
  expect(controls()).toContain("Create (off)");
  const again = async () => {
    await act(async () => void (await client.invalidateQueries()));
    await settle();
  };
  // The bot connected, its agent reads it: the form goes on as it was.
  state.connections.push(BOT);
  await again();
  expect(words()).toContain("Atlas can't read Telegram yet.");
  expect(controls()).toContain("Create (off)");
  onAgents(api, [ATLAS_ID]);
  await again();
  expect(words()).not.toContain("can't read Telegram");
  const made: unknown[] = [];
  const { create } = api.routines;
  api.routines.create = async (org, input) => {
    made.push(input);
    return create(org, input);
  };
  await press("Create");
  expect(made).toMatchObject([{ prompt: "Answer who writes.", trigger: { type: "event", event: "telegram.message" } }]);
});

test("a saved Telegram routine reads so, and a rename leaves its start alone", async () => {
  const state = seedState();
  state.connections.push(BOT);
  const { sent, server } = keeps({ trigger: { type: "event", event: "telegram.message" } });
  const hears = (api: ApiClient) => {
    server(api);
    onAgents(api, [ADA_ID]);
  };
  await show(<RoutineForm editId="rt" />, { state, server: hears });
  expect(controls()).toContain(`When, ${HEARS}`);
  await type("Title", "Front desk");
  await press("Save");
  expect(sent).toEqual([{ name: "Front desk" }]);
});

test("a Telegram routine whose bot is gone is still renamed, and given to another agent only once that one hears it", async () => {
  const { sent, server } = keeps({ trigger: { type: "event", event: "telegram.message", lacks: "bot" } });
  const form = (
    <>
      <RoutineForm editId="rt" />
      <PickerHost />
    </>
  );
  await show(form, { server });
  expect(words()).toContain(NO_BOT);
  await type("Title", "Front desk");
  await press("Save");
  expect(sent).toEqual([{ name: "Front desk" }]);
  await show(form, { server });
  await press("Who does it");
  await press("Atlas");
  expect(controls()).toContain("Save (off)");
});

test("a Telegram routine that hears no bot says why on its page, with the way out, and not while it is paused", async () => {
  const lacks = (what: "bot" | "access" | null, over: Partial<Routine> = {}) =>
    routineIs({
      state: "active",
      active: true,
      trigger: { type: "event", event: "telegram.message", lacks: what },
      ...over,
    });
  await show(<RoutineScreen id="rt" />, { server: lacks("access") });
  expect(words()).toContain("Ada can't read Telegram yet.");
  await pressAction("Ada can't read Telegram yet.", "Give access");
  expect(phone.opened.at(-1)).toBe(`/agent/${ADA_ID}`);
  await show(<RoutineScreen id="rt" />, { server: lacks("bot") });
  expect(words()).toContain(NO_BOT);
  await pressAction(NO_BOT, "Open the app store");
  expect(phone.opened.at(-1)).toMatch(/service\/telegram/);
  for (const server of [lacks(null), lacks("bot", { active: false, state: "paused" })]) {
    await show(<RoutineScreen id="rt" />, { server });
    expect(words()).not.toMatch(/can't read Telegram|Connect a Telegram bot/);
  }
  // Someone else's own bot isn't listed here: what their routine lacks is the server's word.
  await show(<RoutineForm editId="rt" />, { server: lacks(null, { createdByUserId: "u-joao" }) });
  expect(words()).not.toContain(NO_BOT);
});

test("a routine held by its agent's AI has the way out beside what holds it, gone once an AI is there", async () => {
  const run = (code: string): RoutineRun =>
    ({
      id: "run",
      at: "2030-01-01T09:00:00Z",
      status: "failed",
      code,
      summary: "",
      brain: null,
      link: null,
    }) as RoutineRun;
  const failing = (code: string) =>
    routineIs({ state: "failing", active: true, failuresInRow: 1 }, () => ({ runs: async () => [run(code)] }));
  await show(<RoutineScreen id="rt" />, { server: failing("provider_no_credit") });
  await pressAction("Failing (1 in a row)", "Use another AI");
  expect(phone.opened.at(-1)).toBe(`/agent-ai/${ADA_ID}`);
  // It found no AI then, and the agent has one now: nothing to change, and Run now is there.
  await show(<RoutineScreen id="rt" />, { server: failing("no_ai") });
  expect(words()).not.toContain("Use another AI");
  expect(controls()).toContain("Run now");
  // On again, though its key failed its last time: that run says so, as in the web's list of them.
  const on = (last: RoutineRun) => routineIs({ state: "active", active: true }, () => ({ runs: async () => [last] }));
  await show(<RoutineScreen id="rt" />, { server: on(run("credential_revoked")) });
  expect(words()).toContain("Use another AI");
  // Its agent answered since, or the plan that made it miss its time is back: nothing to change.
  for (const over of [
    { ...run("credential_revoked"), aiBack: true as const },
    { ...run("waiting_plan_late"), status: "missed" as const },
  ]) {
    await show(<RoutineScreen id="rt" />, { server: on(over) });
    expect(words()).not.toContain("Use another AI");
  }
});

test("a routine paused at its plan's limit continues while the plan lets it, and has another AI once it doesn't", async () => {
  const waits = {
    id: "run",
    at: "2030-01-01T09:00:00Z",
    status: "waiting",
    code: "waiting_plan",
    summary: "",
    brain: null,
    link: null,
  } as RoutineRun;
  const paused = (over: Partial<NonNullable<Routine["usagePause"]>>) =>
    routineIs(
      { state: "usage_paused", usagePause: { source: "plan", resetsAt: null, extraOff: false, ...over } },
      () => ({ runs: async () => [waits] }),
    );
  await show(<RoutineScreen id="rt" />, { server: paused({}) });
  expect(words()).toContain("Continue now");
  expect(words()).not.toContain("Use another AI");
  for (const spent of [{ extraOff: true }, { extraUsedUp: true }]) {
    await show(<RoutineScreen id="rt" />, { server: paused(spent) });
    expect(words()).toContain("Use another AI");
    expect(words()).not.toContain("Continue now");
  }
});

test("a routine told on one's own outside chat says so where it delivers, and stops there with a way back", async () => {
  const sent: RoutinePatch[] = [];
  const told: Partial<Routine> = { target: { type: "dm" }, toldThere: { name: "Example Chat" } };
  const server = routineIs(told, ({ routines: { list } }) => ({
    update: async (_org, _id, patch) => {
      sent.push(patch);
      const [saved] = await list(ORG_ID);
      if (!saved) throw new Error("no routine");
      return { ...saved, id: "rt" };
    },
  }));
  await show(page, { server });
  expect(words()).toContain("by DM and on Example Chat");
  await press("Where it delivers, by DM and on Example Chat");
  await press("Stop on Example Chat");
  await press("Undo");
  expect(sent).toEqual([{ toldThere: false }, { toldThere: true }]);

  // An older server says nothing of it.
  await show(page, { server: routineIs({ target: { type: "dm" } }) });
  expect(words()).not.toContain("Example Chat");
});
