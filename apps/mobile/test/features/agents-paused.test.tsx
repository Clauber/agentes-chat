import { expect, test } from "bun:test";
import type { TaskManagerView } from "@agenteschat/client";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  leavable,
  meWithRole,
  press,
  pressable,
  seedState,
  settle,
  show,
  tell,
  toPress,
  words,
} from "../render";
import { approval, managedTask, pausedWithAllWait } from "./fixtures";

const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { ApprovalSheet } = await import("../../src/features/approvals/ApprovalSheet");
const { ApprovalInline } = await import("../../src/features/chat/cards");
const { TaskManagerScreen } = await import("../../src/features/task-manager/TaskManagerScreen");

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const BEA = { userId: "u-bea", name: "Bea Lima" };
const PAUSED = "All agents and routines are paused";

function workspace(paused?: TaskManagerView["paused"], member = false) {
  const state = seedState();
  if (member) meWithRole(state, []);
  const task = managedTask({ agentId: ADA_ID, channelId: ENG_ID });
  state.taskManager = { tasks: [task], ended: [], activity: {}, ...(paused === undefined ? {} : { paused }) };
  return state;
}

test("an admin pauses every agent from the bar's menu and lets them go on from the line that says so", async () => {
  const state = workspace(null);
  await show(<TaskManagerScreen />, { state });
  expect(words()).not.toContain(PAUSED);
  await press("More options");
  await press("Pause all agents and routines");
  expect(asked(state, "working.pauseAgents")).toHaveLength(1);
  expect(words()).toContain(PAUSED);
  expect(words()).toContain("You paused them");
  expect(controls()).not.toContain("More options");
  await press("Resume");
  expect(asked(state, "working.resumeAgents")).toHaveLength(1);
  expect(words()).not.toContain(PAUSED);
  toPress("More options");
});

test("a pause the server refuses says why and leaves the agents at work", async () => {
  await show(<TaskManagerScreen />, {
    state: workspace(null),
    server: (api) => {
      if (api.working) api.working.pauseAgents = () => Promise.reject(new Error("The server is busy"));
    },
  });
  await press("More options");
  await press("Pause all agents and routines");
  expect(words()).toContain("Something went wrong");
  expect(words()).not.toContain(PAUSED);
});

test("a pause refused once the admin left the page still says that the agents weren't paused", async () => {
  let refuse = () => {};
  const tasks = leavable(<TaskManagerScreen />);
  await show(tasks.place, {
    state: workspace(null),
    server: (api) => {
      if (api.working)
        api.working.pauseAgents = () =>
          new Promise((_, reject) => {
            refuse = () => reject(new Error("The server is busy"));
          });
    },
  });
  await press("More options");
  await press("Pause all agents and routines");
  await tasks.go();
  await tell(() => refuse());
  expect(words()).toContain("Something went wrong");
});

test("anyone else reads who paused them and since when, with nothing to press", async () => {
  await show(<TaskManagerScreen />, { state: workspace({ at: ago(3), by: BEA }, true) });
  expect(words()).toContain("Bea Lima paused them · 3");
  expect(pressable("Resume")).toBeNull();
  await show(<TaskManagerScreen />, { state: workspace(null, true) });
  expect(controls()).not.toContain("More options");
});

test("a server that can't pause them offers nothing", async () => {
  await show(<TaskManagerScreen />, { state: workspace() });
  expect(words()).toContain("Check the invoices");
  expect(controls()).not.toContain("More options");
});

test("a task the pause holds says Paused, among what comes later", async () => {
  const state = workspace({ at: ago(3), by: BEA });
  const task = managedTask({
    agentId: ADA_ID,
    channelId: ENG_ID,
    status: "waiting_input",
    held: "computer_busy",
    wait: pausedWithAllWait,
  });
  if (state.taskManager) state.taskManager.tasks = [task];
  await show(<TaskManagerScreen />, { state });
  expect(controls().find((name) => name.startsWith("Check the invoices"))).toBe("Check the invoices, Paused");
});

test("a request approved during the pause waits in line and says why, in its card, its sheet and the list", async () => {
  const state = seedState();
  const held = approval({
    id: "merge",
    agentId: ADA_ID,
    channelId: ENG_ID,
    status: "approved",
    decidedByUserId: "u-walter",
    decidedAt: ago(5),
    agentsPaused: true,
  });
  state.approvals = [held];
  await show(<ApprovalInline approvalId="merge" messageId={held.messageId ?? ""} />, { state });
  expect(words()).toContain("An admin paused all agents.");
  await show(<ApprovalSheet id="merge" />, { state });
  expect(words()).toContain("An admin paused all agents.");
  await show(<ActivityScreen />, { state, params: { filter: "requests" } });
  await settle();
  expect(words()).toContain("In line");
});

test("one approved ahead says when it goes out, not that the pause holds it", async () => {
  const state = seedState();
  const ahead = approval({
    id: "post",
    agentId: ADA_ID,
    channelId: ENG_ID,
    status: "approved",
    decidedByUserId: "u-walter",
    decidedAt: ago(5),
    runAt: new Date(Date.now() + 3_600_000).toISOString(),
    agentsPaused: true,
  });
  state.approvals = [ahead];
  await show(<ApprovalInline approvalId="post" messageId={ahead.messageId ?? ""} />, { state });
  expect(words()).toContain("Scheduled");
  expect(words()).not.toContain("An admin paused all agents.");
  await show(<ActivityScreen />, { state, params: { filter: "requests" } });
  await settle();
  expect(words()).not.toContain("In line");
});

test("approving one meanwhile doesn't say its agent is on it", async () => {
  const state = seedState();
  state.approvals = [approval({ id: "merge", agentId: ADA_ID, channelId: ENG_ID, runId: "r1" })];
  state.taskManager = {
    tasks: [managedTask({ agentId: ADA_ID, channelId: ENG_ID, status: "waiting_approval" })],
    ended: [],
    activity: {},
  };
  const { TaskScreen } = await import("../../src/features/task-manager/TaskScreen");
  await show(<TaskScreen runId="r1" />, {
    state,
    server: (api) => {
      const { approve } = api.approvals;
      api.approvals.approve = async (...args) => ({ ...(await approve(...args)), agentsPaused: true });
    },
  });
  await press("Approve");
  expect(words()).toContain("An admin paused all agents.");
  expect(words()).not.toContain("is on it");
});
