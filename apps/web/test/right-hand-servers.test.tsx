import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, LODI_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** The tool servers of the viewer's own Lodi, in "Só para você" (ADR 0137, addendum of 2026-12-29). */

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

test("a member turns one off for themselves, reading which agent each comes from", async () => {
  const state = withRightHand(
    seedState({
      rightHandServers: {
        computer: "Studio",
        servers: [
          { name: "team-calendar", on: true, waits: null, from: "Ada" },
          { name: "maps", on: true, waits: "room", from: "Ada" },
          { name: "notes", on: true, waits: "key", from: "Ada" },
          { name: "music", on: false, waits: null, from: null },
        ],
      },
    }),
  );
  await renderApp(`/org/${ORG_ID}/agents/${LODI_ID}`, { api: createFakeApi(state) });
  await settle(8);
  const row = screen().getByRole("button", { name: /^Servidores de ferramentas em Studio/ });
  expect(row.closest(".ac-setrow")?.textContent).toContain("3 de 4");
  await act(async () => fireEvent.click(row));
  const dialog = screen().getByRole("dialog");
  expect(dialog.textContent).toContain("De Ada");
  expect(dialog.textContent).toContain("No seu computador");
  // One that is on and doesn't start keeps its switch on and says why.
  for (const [name, why] of [
    ["maps", "Desligue alguns para abrir espaço."],
    ["notes", "Peça a quem cuida do Cofre."],
  ] as const) {
    const waiting = within(dialog).getByRole("switch", { name: new RegExp(name) });
    expect(waiting.getAttribute("aria-checked")).toBe("true");
    expect(waiting.closest(".ac-setrow")?.textContent).toContain(why);
  }
  await act(async () => fireEvent.click(within(dialog).getByRole("switch", { name: /team-calendar/ })));
  await settle(4);
  expect(state.calls.find((c) => c.method === "sandbox.setRightHandServer")?.args).toEqual([
    ORG_ID,
    "team-calendar",
    false,
  ]);
  expect(
    within(dialog)
      .getByRole("switch", { name: /team-calendar/ })
      .getAttribute("aria-checked"),
  ).toBe("false");
});
