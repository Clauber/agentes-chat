import { expect, test } from "bun:test";
import { firstAgentAdded } from "../../src/features/issues/logic";

test("the first agent a task gets starts on it; another one only gets the task (ADR 0188)", () => {
  const ana = { type: "agent" as const, id: "a1" };
  const bia = { type: "agent" as const, id: "a2" };
  const me = { type: "person" as const, id: "me" };
  expect(firstAgentAdded([me], [me, ana])).toEqual(ana);
  expect(firstAgentAdded([], [ana])).toEqual(ana);
  expect(firstAgentAdded([ana], [ana, bia])).toBeNull();
  expect(firstAgentAdded([], [me])).toBeNull();
  expect(firstAgentAdded([me, ana], [me])).toBeNull();
});
