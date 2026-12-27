import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { applyEdits, edit, optimistic, restoreEdits } from "../src/lib/optimistic";

test("a change the server refused leaves the list as it stood: what it held, its age and its failed read", async () => {
  const qc = new QueryClient();
  const queryKey = ["requests"];
  const offline = new Error("offline");
  qc.setQueryData(queryKey, ["a", "b"], { updatedAt: 1_000 });
  await qc.prefetchQuery({ queryKey, queryFn: () => Promise.reject(offline), retry: false });
  await qc.invalidateQueries({ queryKey, refetchType: "none" });
  const before = applyEdits(qc, [edit<string[]>(queryKey, (list) => list.filter((id) => id !== "a"))]);
  expect(qc.getQueryData<string[]>(queryKey)).toEqual(["b"]);
  restoreEdits(qc, before);
  expect(qc.getQueryState(queryKey)).toMatchObject({
    data: ["a", "b"],
    dataUpdatedAt: 1_000,
    isInvalidated: true,
    status: "error",
    error: offline,
  });
});

test("what an event changes in a list leaves it as old as it was, and still to be read again", () => {
  const qc = new QueryClient();
  const queryKey = ["requests"];
  qc.setQueryData(queryKey, ["a", "b"], { updatedAt: 1_000 });
  void qc.invalidateQueries({ queryKey });
  applyEdits(qc, [edit<string[]>(queryKey, (list) => list.slice(1))]);
  expect(qc.getQueryState(queryKey)).toMatchObject({ data: ["b"], dataUpdatedAt: 1_000, isInvalidated: true });
});

test("a screen opened while a tap is on its way doesn't ask for the list still without it", () => {
  const qc = new QueryClient();
  const queryKey = ["requests"];
  qc.setQueryData(queryKey, ["a", "b"], { updatedAt: 1_000 });
  void optimistic(qc, () => [edit<string[]>(queryKey, (list) => list.slice(1))]).onMutate(undefined);
  let asked = 0;
  const queryFn = () => {
    asked++;
    return ["a", "b"];
  };
  new QueryObserver(qc, { queryKey, queryFn, staleTime: 30_000 }).subscribe(() => {})();
  expect([qc.getQueryData<string[]>(queryKey), asked]).toEqual([["b"], 0]);
});
