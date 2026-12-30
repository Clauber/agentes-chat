import { expect, test } from "bun:test";
import type { TFunction } from "i18next";
import type { CallRecapItem } from "../src/calls/types";
import { proposedStep, stepLine, stepSent, stepsAnswered } from "../src/lib/recap-tasks";

const t = ((key: string, o?: Record<string, unknown>) =>
  [key, o?.name ?? o?.date].filter(Boolean).join(":")) as TFunction;
const step = (id: string, over: Partial<CallRecapItem> = {}): CallRecapItem => ({
  id,
  text: `Step ${id}`,
  owner: null,
  due: null,
  taskNumber: null,
  ...over,
});
const people = [
  { userId: "u-ana", name: "Ana Prado" },
  { userId: "u-rui", name: "Rui Lemos" },
];
const dir = { agentById: new Set(["a-1"]), memberById: new Map(people.map((p) => [p.userId, p])) };

test("a step proposes who took it on when that is somebody here, and keeps the name said when it is nobody's", () => {
  const of = (over: Partial<CallRecapItem>) => proposedStep(t, step("1", over), "Step 1", dir);
  expect(of({ ownerName: "ana prado", due: "2026-02-30" })).toEqual({
    title: "Step 1",
    description: "",
    assignees: [{ type: "person", id: "u-ana" }],
    dueDate: null,
    said: "",
  });
  const guest = of({ ownerName: "Bia Nunes", due: "2026-03-02" });
  expect(guest).toMatchObject({ assignees: [], dueDate: "2026-03-02", description: "callRecap.tookOn:Bia Nunes" });
  expect(stepLine(t, "en", guest, () => "")).toMatch(/^callRecap\.tookOn:Bia Nunes · callRecap\.due:/);
  // Taken out of the description, it is no longer what the task will say.
  expect(stepLine(t, "en", { ...guest, description: "", dueDate: null }, () => "")).toBe("");
  // Someone who left, or an agent put away, is nobody to propose.
  expect(of({ owner: { kind: "person", id: "u-gone" } }).assignees).toEqual([]);
  expect(proposedStep(t, step("2", { text: "x".repeat(301) }), "x…", dir).description).toHaveLength(301);
});

test("the first agent picked starts on the task and isn't sent as having it; the rest are", () => {
  const ana = { type: "person" as const, id: "u-ana" };
  const ada = { type: "agent" as const, id: "a-1" };
  const bo = { type: "agent" as const, id: "a-2" };
  const draft = { title: "  ", description: " Why ", assignees: [ana, ada, bo], dueDate: null };
  expect(stepSent("1", draft)).toEqual({
    item: { id: "1", description: "Why", assignees: [ana, bo], dueDate: null },
    starter: ada,
    others: [ana, bo],
  });
});

test("an answer says of each step pressed whether it was made now, had its task, or why it has none", () => {
  const chosen = ["1", "2", "3", "4"].map((id) => step(id));
  const { done, why, taken } = stepsAnswered(t, chosen, {
    made: [{ id: "1", issueId: "i1", number: 7 }],
    failed: [{ id: "2", code: "call.task_people" }],
    actionItems: [step("1", { taskNumber: 7 }), step("2"), step("3", { taskNumber: 5 }), step("4")],
  });
  expect([...done]).toEqual(["1"]);
  expect(why).toEqual({ "2": "errors.call.taskPeople", "4": "callRecap.beingMade" });
  expect(taken.map((s) => s.id)).toEqual(["3"]);
});
