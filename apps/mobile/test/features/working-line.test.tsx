import { expect, test } from "bun:test";
import { type LiveRun, type Message, steerStore } from "@agenteschat/client";
import { ADA_ID, ATLAS_ID, ENG_ID, show, words } from "../render";

const { WorkingLine } = await import("../../src/features/chat/LiveRows");

const ago = (min: number) => Date.now() - min * 60_000;
const said = (id: string, by: string, min: number) =>
  ({
    id,
    channelId: ENG_ID,
    author: { type: "person", id: by },
    body: "",
    createdAt: new Date(ago(min)).toISOString(),
  }) as Message;
const run: LiveRun = {
  runId: "r1",
  agentId: ADA_ID,
  channelId: ENG_ID,
  threadId: null,
  status: "running",
  triggerMessageId: "ask",
  startedAt: ago(20),
  workingSince: ago(20),
};

test("under a new message its work isn't on, the line says it is on another request, never its step", async () => {
  const asked = said("ask", "u-joao", 21);
  await show(<WorkingLine runs={[run]} consults={[]} meId="u-walter" messages={[asked]} />);
  expect(words()).toContain("writing…");
  await show(<WorkingLine runs={[run]} consults={[]} meId="u-walter" messages={[asked, said("new", "u-walter", 1)]} />);
  expect(words()).toContain("on another request");
  expect(words()).toContain("20 min");
  expect(words()).not.toContain("writing…");
});

test("my request, started by an agent's message, keeps its step while others write and after an aside of mine", async () => {
  const mine = { ...run, triggerMessageId: "a-reply-not-loaded", askedById: "u-walter" };
  const later = [said("chat", "u-joao", 2), said("aside", "u-walter", 1)];
  await show(<WorkingLine runs={[mine]} consults={[]} meId="u-walter" messages={later} />);
  expect(words()).toContain("writing…");
  expect(words()).not.toContain("on another request");
});

test("two agents on my request, both handed what I add: the line says both read it next", async () => {
  steerStore.reset();
  const runs = [run, { ...run, runId: "r2", agentId: ATLAS_ID }].map((r) => ({ ...r, askedById: "u-walter" }));
  for (const { runId, agentId } of runs)
    steerStore.apply({ type: "agent.run.steered", channelId: ENG_ID, runId, agentId, messageId: "more" });
  await show(<WorkingLine runs={runs} consults={[]} meId="u-walter" messages={[said("more", "u-walter", 1)]} />);
  expect(words()).toContain("read it at the next pause");
});
