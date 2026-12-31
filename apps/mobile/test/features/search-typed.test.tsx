import { expect, test } from "bun:test";
import { useState } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { ADA_ID, controls, on, seedState, show, until, words } from "../render";

const { SearchResults } = await import("../../src/features/search/SearchResults");

test("a search asked again at each letter says it is on its way only once it is late", async () => {
  let types = (_: string) => {};
  let lands: (() => void) | null = null;
  function Typed() {
    const [q, setQ] = useState("zeb");
    types = setQ;
    return <SearchResults q={q} onClear={() => {}} />;
  }
  await show(<Typed />, {
    server: ({ search }) => {
      const { query } = search;
      search.query = async (...input) => {
        if (input[1].q !== "zeb") await new Promise<void>((there) => (lands = there));
        return query(...input);
      };
    },
  });
  const later = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
  const loading = () => on().queryAllByRole("progressbar").length;
  await until(() => expect(words()).toContain("Nothing found for “zeb”"));
  await act(async () => types("zebr"));
  await until(() => expect(lands).toBeTruthy());
  await later(50);
  expect(loading()).toBe(0);
  await until(() => expect(loading()).toBe(1));
  await act(async () => lands?.());
  await until(() => expect(loading()).toBe(0));
});

test("an agent's row says their department beside their role", async () => {
  const state = seedState();
  const role = state.agents.find((a) => a.id === ADA_ID)?.role;
  state.agentGroups = [{ id: "g", name: "Zebra team", agentIds: [ADA_ID] }];
  await show(<SearchResults q="zebra" onClear={() => {}} />, { state });
  expect(controls()).toContain(`Ada, ${role} · Zebra team`);
});
