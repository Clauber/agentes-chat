import { expect, test } from "bun:test";
import { type Actor, type ApiClient, ApiError, useChannels } from "@agenteschat/client";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  field,
  meWithRole,
  ORG_ID,
  on,
  phone,
  press,
  pressable,
  seedState,
  show,
  toPress,
  type,
  words,
} from "../render";

const { ChatScreen } = await import("../../src/features/chat/ChatScreen");
const { IssueScreen } = await import("../../src/features/issues/IssueScreen");
const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");
const { WikiNewSheet } = await import("../../src/features/wiki/WikiNew");
const { WikiWriteScreen } = await import("../../src/features/wiki/WikiWrite");

const SEES = ["Everyone in the workspace", "Only me", "Specific people"];
/** The one of the three that is chosen, in the tray in front. */
const chosen = () => SEES.filter((name) => toPress(name).getAttribute("aria-selected") === "true");
/** A method of the tasks and what it was sent. */
type Sent = [method: string, ...sent: unknown[]];
/** What the tasks' methods were sent, by method; `ask` answers for the agent asked to start. */
const recorded = (ask?: () => Promise<never>) => {
  const sent: Sent[] = [];
  const server = (api: ApiClient) => {
    const { askAgent, create, setAudience, update } = api.issues;
    api.issues = {
      ...api.issues,
      create: async (org, input) => {
        sent.push(["create", input.title, input.audience, input.assignees]);
        return create(org, input);
      },
      setAudience: async (org, id, audience) => {
        sent.push(["audience", audience]);
        return setAudience(org, id, audience);
      },
      askAgent: async (org, id, agentId) => {
        sent.push(["ask", agentId]);
        return ask ? ask() : askAgent(org, id, agentId);
      },
      update: async (org, id, patch) => {
        sent.push(["update", patch]);
        return update(org, id, patch);
      },
    };
  };
  return { sent, server };
};

test("a new task goes out for whom its tray says, and one that is limited says so on its screen", async () => {
  const { sent, server } = recorded();
  await show(<NewIssueForm />, { server });
  await type("Title", "Close the month");
  await press("Who sees it");
  await press("Only me");
  await press("Close");
  expect(pressable("Who sees it, Only me")).not.toBeNull();
  await press("Create");
  expect(sent).toEqual([["create", "Close the month", { mode: "people", userIds: ["u-walter"] }, []]]);

  const limited = (api: ApiClient) => {
    const { get } = api.issues;
    const audience = { mode: "people" as const, userIds: ["u-walter"], channelId: null };
    api.issues = { ...api.issues, get: async (org, id) => ({ ...(await get(org, id)), audience }) };
  };
  await show(<IssueScreen number={129} />);
  expect(controls().filter((name) => name.startsWith("Who sees it"))).toEqual([]);
  await show(<IssueScreen number={129} />, { server: limited });
  await press(/^Who sees it/);
  expect(chosen()).toEqual(["Only me"]);
});

test("who sees a task is changed in its tray, once, whatever was touched on the way", async () => {
  const { sent, server } = recorded();
  await show(<IssueScreen number={129} />, { server });
  await press("More options");
  await press("Who sees it");
  expect(chosen()).toEqual(["Everyone in the workspace"]);
  expect(controls()).toContain("Save (off)");
  await press("Only me");
  await press("Specific people");
  await press("João");
  await press("Back");
  expect(chosen()).toEqual(["Specific people"]);
  expect(sent).toEqual([]);
  await press("Save");
  expect(sent).toEqual([["audience", { mode: "people", userIds: ["u-walter", "u-joao"] }]]);
  expect(controls()).not.toContain("Save");
});

test("with everybody else taken off its list a task is for me alone, never for everyone", async () => {
  const { sent, server } = recorded();
  await show(<NewIssueForm />, { server });
  await type("Title", "Close the month");
  await press("Who sees it");
  await press("Specific people");
  await press("João");
  await press("João");
  await press("Back");
  expect(chosen()).toEqual(["Only me"]);
  await press("Close");
  await press("Create");
  expect(sent).toEqual([["create", "Close the month", { mode: "people", userIds: ["u-walter"] }, []]]);
});

test("an agent that can't start on a task says why, and is asked again: a new task's and one it is given later", async () => {
  const { sent, server } = recorded(async () => {
    throw new ApiError(409, "no_ai", "Ada has no AI");
  });
  await show(<NewIssueForm />, { server });
  await type("Title", "Close the month");
  await press("Nobody");
  await press("Ada");
  await press("Close");
  await press("Create");
  const ask: Sent = ["ask", ADA_ID];
  /** The agent that couldn't start stays the task's, with whoever has it already. */
  const kept = (...others: Actor[]): Sent => ["update", { assignees: [{ type: "agent", id: ADA_ID }, ...others] }];
  expect(sent).toEqual([["create", "Close the month", { mode: "everyone" }, []], ask, kept()]);
  const alert = () => on().getByRole("alertdialog").getAttribute("aria-label");
  expect(alert()).toBe("Task #133 created, but Ada didn't start.");
  expect(words()).toContain("Ada has no AI");
  await press("Ask again");
  expect(sent.slice(1)).toEqual([ask, kept(), ask, kept()]);

  sent.length = 0;
  await show(<IssueScreen number={130} />, { server });
  await press("Assignee: João");
  await press("Ada");
  expect(alert()).toBe("Ada didn't start.");
  await press("Ask again");
  const joao: Actor = { type: "person", id: "u-joao" };
  expect(sent).toEqual([ask, kept(joao), ask, kept(joao)]);
});

/** #eng opened from the list of channels, already here. */
function Eng() {
  return useChannels(ORG_ID).data ? <ChatScreen channelId={ENG_ID} /> : null;
}
test("an administrator reads a channel they aren't in, and joins it from where they would write", async () => {
  const state = () => {
    const now = seedState();
    for (const c of now.channels) if (c.id === ENG_ID) Object.assign(c, { isMember: false, seenAsAdmin: true });
    return now;
  };
  const reading = state();
  await show(<Eng />, { state: reading });
  expect(words()).toContain("Achei a causa");
  expect(words()).toContain("You're not in this channel. Administrators can read it.");
  expect(on().queryAllByRole("textbox")).toEqual([]);
  await press("Join the channel");

  expect(reading.calls.filter((c) => c.method === "chat.join")).toHaveLength(1);
  // Anyone else gets the way in alone: nothing of what was said.
  const outside = state();
  meWithRole(outside, []);
  await show(<Eng />, { state: outside });
  expect(words()).not.toContain("Achei a causa");
  expect(words()).not.toContain("Administrators can read it");
  expect(pressable("Join the channel")).not.toBeNull();
});

test("a new page is written for whom its sheet says, the choice in sight from the start", async () => {
  await show(<WikiNewSheet title="Payroll" />);
  expect(field("Title").value).toBe("Payroll");
  expect(pressable("Who sees it, Everyone in the workspace")).not.toBeNull();
  await press("Who sees it");
  await press("Only me");
  await press("Back");
  expect(pressable("Who sees it, Only me")).not.toBeNull();
  await press("Create and write");
  const params = { title: "Payroll", folder: "", who: "u-walter" };
  expect(phone.opened).toEqual([{ pathname: "/wiki-write", params }]);
  const state = seedState();
  await show(<WikiWriteScreen {...params} />, { state });
  await press("Save");
  const audience = { mode: "people", userIds: ["u-walter"] };
  expect(asked(state, "wiki.create").map((args) => args[1])).toMatchObject([{ title: "Payroll", audience }]);
});
