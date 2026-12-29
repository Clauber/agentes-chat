import { expect, test } from "bun:test";
import { ApiError, type Message } from "@agenteschat/client";
import { message } from "../chat";
import { ATLAS_ID, asked, controls, leavable, meWithRole, press, seedState, show, tell, words } from "../render";

const { UsageWaitCancel } = await import("../../src/features/ai/UsagePauseCard");

/** Atlas's note that it waits, for me, for its plan (`bodyCode`) to come back. */
const note = (bodyCode: string, forUserId = "u-walter"): Message =>
  message({
    id: "note",
    author: { type: "agent", id: ATLAS_ID },
    meta: {
      bodyCode,
      usageWait: { runId: "r1", forUserId, resetsAt: new Date(Date.now() + 3_600_000).toISOString() },
    },
  });

test("at its plan's limit the agent asks the plan again from the note's menu, which says it was heard", async () => {
  const state = seedState();
  let answer = () => {};
  await show(<UsageWaitCancel message={note("plan_limit_wait")} />, {
    state,
    server: (api) => {
      const { retryUsageQueue } = api.agents;
      api.agents.retryUsageQueue = async (...args) => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return retryUsageQueue(...args);
      };
    },
  });
  await press("More options");
  expect(controls()[0]).toBe("Try now");
  await press("Try now");
  // One press at a time.
  await press("More options");
  expect(controls()).not.toContain("Try now");
  expect(words()).not.toContain("Trying now");
  await tell(() => answer());
  expect(words()).toContain("Trying now");
  expect(asked(state, "agents.retryUsageQueue").map((args) => args[1])).toEqual([ATLAS_ID]);
});

test("a plan that could charge its owner isn't asked, and the press says why", async () => {
  const state = seedState();
  state.retryUsageError = new ApiError(409, "run.retry_may_charge", "It could be charged");
  await show(<UsageWaitCancel message={note("plan_limit_wait")} />, { state });
  await press("More options");
  await press("Try now");
  expect(words()).toContain("Trying now could use the plan owner's paid usage");
});

test("one not tried says why also once the conversation was left", async () => {
  let refuse = () => {};
  const chat = leavable(<UsageWaitCancel message={note("plan_limit_wait")} />);
  await show(chat.place, {
    server: (api) => {
      api.agents.retryUsageQueue = () =>
        new Promise((_, reject) => {
          refuse = () => reject(new ApiError(409, "run.retry_may_charge", "It could be charged"));
        });
    },
  });
  await press("More options");
  await press("Try now");
  await chat.go();
  await tell(() => refuse());
  expect(words()).toContain("Trying now could use the plan owner's paid usage");
});

test("a wait on a budget, or somebody else's, has nothing to try", async () => {
  await show(<UsageWaitCancel message={note("budget_wait")} />);
  await press("More options");
  expect(controls()).not.toContain("Try now");
  const state = seedState();
  meWithRole(state, []);
  await show(<UsageWaitCancel message={note("plan_limit_wait", "u-joao")} />, { state });
  expect(controls().join()).not.toContain("Try now");
});
