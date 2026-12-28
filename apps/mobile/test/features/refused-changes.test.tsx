import { expect, test } from "bun:test";
import { type Agent, type ApiClient, ApiError, useSkills } from "@agenteschat/client";
import type { ConnectedItem } from "@agenteschat/client/lib/connected";
import { type ReactNode, useState } from "react";
import { fakeMachinesOf, LODI_ID, withRightHand } from "../../../web/test/fake-api";
import {
  ADA_ID,
  ATLAS_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  GENERAL_ID,
  ORG_ID,
  press,
  pressAction,
  seedState,
  settle,
  show,
  type,
  until,
  words,
} from "../render";
import { notification } from "./fixtures";

const { Button } = await import("../../src/ui");
const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { chooseAgents } = await import("../../src/features/agents/agent-choose");
const { ReportsToSection } = await import("../../src/features/agents/ReportsToSection");
const { CliFetchNote } = await import("../../src/features/ai/CliFetchNote");
const { EventTray } = await import("../../src/features/calendar/EventTray");
const { ChatScreen } = await import("../../src/features/chat/ChatScreen");
const { PinsSheet } = await import("../../src/features/chat/PinsSheet");
const { useReact } = await import("../../src/features/chat/row-reactions");
const { usePins } = await import("../../src/features/chats/pins");
const { RoutineRow } = await import("../../src/features/connectors/RoutineRow");
const { FirstRunCard } = await import("../../src/features/right-hand/FirstRun");
const { RoutineScreen } = await import("../../src/features/routines/RoutineScreen");
const { SkillScreen } = await import("../../src/features/skills/SkillScreen");

function Skill() {
  const id = useSkills(ORG_ID).data?.find((skill) => skill.source === "manual")?.id;
  return id ? <SkillScreen id={id} /> : null;
}
/** A reaction from a menu that goes as it is tapped. */
function Menu({ onGone }: { onGone: () => void }) {
  const react = useReact("m1");
  return (
    <Button
      variant="secondary"
      label="React"
      onPress={() => {
        react({ reaction: "👍", on: true });
        onGone();
      }}
    />
  );
}
function Reacting() {
  const [open, setOpen] = useState(true);
  return open ? <Menu onGone={() => setOpen(false)} /> : null;
}
function Favorite() {
  const pins = usePins();
  return <Button variant="secondary" label="Star" onPress={() => pins.toggle("agents", ADA_ID)} />;
}
const firstRun = (state: FakeState) => {
  withRightHand(state, { setup: { role: null, done: [] } });
  state.connections = [];
  return <FirstRunCard agent={state.agents.find((a) => a.id === LODI_ID) as Agent} channelId="dm-lodi" />;
};

interface Change {
  ui: ReactNode | ((state: FakeState) => ReactNode);
  server?: (api: ApiClient) => void;
  act: () => Promise<void>;
  /** What the server refuses. */
  method: string;
}

const CHANGES: [string, Change][] = [
  [
    "joining a channel",
    {
      ui: (state) => {
        const channel = state.channels.find((c) => c.id === ENG_ID);
        if (channel) Object.assign(channel, { isMember: false, visibility: "public" });
        return <ChatScreen channelId={ENG_ID} />;
      },
      act: () => press("Join the channel"),
      method: "chat.join",
    },
  ],
  [
    "taking an action off what a routine does alone",
    {
      ui: <RoutineScreen id="rt" />,
      server: ({ routines }) => {
        const { list } = routines;
        routines.list = async (org) =>
          (await list(org))
            .slice(0, 1)
            .map((r) => ({ ...r, agentId: ADA_ID, name: "Digest", ownActions: ["vault:DEPLOY"], id: "rt" }));
      },
      act: async () => {
        await press("Vault keys it uses");
        await press("Ask again before using DEPLOY");
      },
      method: "routines.update",
    },
  ],
  [
    "an app's routine, switched off",
    {
      ui: <RoutineRow item={{ id: "c1", def: { id: "github" }, agentIds: [] } as unknown as ConnectedItem} />,
      server: ({ routines }) => {
        const { list } = routines;
        routines.list = async (org) =>
          (await list(org))
            .slice(0, 1)
            .map((r) => ({ ...r, agentId: ADA_ID, name: "PRs waiting for review", active: true }));
      },
      act: () => press(/PRs waiting for review/),
      method: "routines.setActive",
    },
  ],
  ["skipping a first step", { ui: firstRun, act: () => press("Not now"), method: "agents.confirmSetup" }],
  [
    "undoing a skill's new text",
    {
      ui: <Skill />,
      act: async () => {
        await press("Edit");
        await type("How to do it", "Mine.");
        await press("Save as v2");
        await press("Undo");
      },
      method: "skills.undoUpdate",
    },
  ],
  [
    "fetching a program again",
    {
      ui: <CliFetchNote machineId="m1" cli="claude" />,
      server: (api) =>
        fakeMachinesOf
          .get(api)
          ?.pair({ id: "m1", name: "Studio", cliFetch: { claude: { state: "failed", reason: "network" } } } as never),
      act: () => press("Try again"),
      method: "machines.fetchCli",
    },
  ],
  ["a favorite", { ui: <Favorite />, act: () => press("Star"), method: "orgs.setSidebarView" }],
  ["a reaction whose menu is gone", { ui: <Reacting />, act: () => press("React"), method: "chat.react" }],
];

test.each(CHANGES)("%s that the server refuses says why", async (_, { ui, server, act, method }) => {
  const state = seedState();
  let refused = 0;
  await show(typeof ui === "function" ? ui(state) : ui, {
    state,
    server: (api) => {
      server?.(api);
      const [area, name] = method.split(".") as [keyof ApiClient, string];
      const refuse = async () => {
        refused++;
        throw new ApiError(403, "forbidden", "Forbidden");
      };
      Object.assign(api, { [area]: { ...api[area], [name]: refuse } });
    },
  });
  await act();
  expect(refused).toBe(1);
  await until(() => expect(words()).toMatch(/You don't have permission for this|That didn't work/));
});

const NO = /You don't have permission for this|That didn't work/;
const refuse = async () => {
  throw new ApiError(403, "forbidden", "Forbidden");
};
/** A screen the person leaves, what it said last still up. */
function Left({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="secondary" label="Leave" onPress={() => setOpen(false)} />
      {open ? children : null}
    </>
  );
}
/** A server that answers the first call only when told to, with a refusal, and takes the rest. */
function heldThenRefused() {
  const first = Promise.withResolvers<never>();
  let calls = 0;
  return {
    answer: <T,>(ok: () => T) => (calls++ === 0 ? first.promise : Promise.resolve(ok())),
    refuseFirst: async () => {
      first.reject(new ApiError(403, "forbidden", "Forbidden"));
      await settle();
    },
  };
}

test("undoing who an agent reports to, its page left, says why when refused", async () => {
  const state = seedState();
  const { api } = await show(
    <Left>
      <ReportsToSection agentId={ADA_ID} />
    </Left>,
    { state },
  );
  await press(/^Reports to/);
  chooseAgents([ATLAS_ID]);
  await settle();
  expect(asked(state, "agents.setLines")).toHaveLength(1);
  await press("Leave");
  api.agents.setLines = refuse;
  await press("Undo");
  await until(() => expect(words()).toMatch(NO));
});

test("deleting an event goes back at once, and still says why when refused", async () => {
  const held = heldThenRefused();
  const start = new Date().toISOString();
  const walter = { type: "person", id: "u-walter" } as const;
  const event = {
    ...{ id: "ev", title: "Launch review", description: "", start, end: start, allDay: false, timezone: "UTC" },
    ...{ recurrence: "none", participants: [walter], rsvp: [], channelId: null, issueId: null, createdBy: walter },
  };
  await show(
    <Left>
      <EventTray />
    </Left>,
    {
      params: { key: "ev" },
      server: (api) =>
        Object.assign(api.calendar, {
          range: async () => ({ events: [event], routines: [], deadlines: [], proposals: [] }),
          remove: () => held.answer(() => undefined),
        }),
    },
  );
  await press("More options");
  await press("Delete");
  await press("Delete");
  await held.refuseFirst();
  await until(() => expect(words()).toMatch(NO));
});

test("two notifications marked done one after the other: the first one's refusal is said", async () => {
  const held = heldThenRefused();
  const state = seedState();
  state.notifications = ["u-joao", "u-walter"].map((id, i) =>
    notification({ id: `n${i}`, source: { channelId: ENG_ID }, actors: [{ type: "user", id }] }),
  );
  await show(<ActivityScreen />, {
    state,
    server: (api) => Object.assign(api.notifications, { done: () => held.answer(() => state.notifications?.[1]) }),
  });
  const rows = controls().filter((c) => /mentioned you/i.test(c));
  expect(rows).toHaveLength(2);
  for (const row of rows) await pressAction(row, "Done");
  await held.refuseFirst();
  await until(() => expect(words()).toMatch(NO));
});

test("two messages unpinned one after the other: the first one's refusal is said, and it is back", async () => {
  const held = heldThenRefused();
  const state = seedState();
  const list = state.messages.slice(0, 2).map((m, i) => {
    const message = {
      ...m,
      channelId: GENERAL_ID,
      threadId: null,
      author: { type: "agent", id: [ADA_ID, ATLAS_ID][i] },
    };
    return {
      messageId: m.id,
      channelId: GENERAL_ID,
      threadId: null,
      pinnedByUserId: null,
      pinnedAt: m.createdAt,
      message,
    };
  });
  await show(<PinsSheet channelId={GENERAL_ID} threadId={null} onPick={() => {}} />, {
    state,
    server: (api) =>
      Object.assign(api, { pins: { list: async () => list, unpin: () => held.answer(() => undefined) } }),
  });
  await press(/^Unpin the message from Ada/);
  await press(/^Unpin the message from Atlas/);
  await held.refuseFirst();
  await until(() => expect(words()).toMatch(NO));
  expect(words()).toContain("Ada");
});
