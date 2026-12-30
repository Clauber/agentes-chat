import { expect, test } from "bun:test";
import type { CustomServer } from "@agenteschat/client";
import type { CodingMode } from "@agenteschat/client/lib/coding-mode";
import { controls, ORG_ID, press, show, words } from "../render";

const { CodingModeRow } = await import("../../src/features/connectors/CodingModeRow");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");

/** A T3 Code connection's row, its sheet open, and each mode saved from it. `holds`: a save never comes back. */
async function sheet({ holds = false } = {}) {
  const saved: CodingMode[] = [];
  const server = {
    id: "srv-t3",
    label: "T3 Code",
    serverUrl: "https://oauth.t3.example.com/mcp",
    tools: [{ name: "t3_thread_launch" }],
    codingMode: "auto",
  } as CustomServer;
  await show(
    <SheetHostProvider>
      <CodingModeRow server={server} editable />
    </SheetHostProvider>,
    {
      server: (api) => {
        api.customConnectors = {
          ...api.customConnectors,
          setCodingMode: async (org, id, mode) => {
            expect([org, id]).toEqual([ORG_ID, server.id]);
            saved.push(mode);
            if (holds) await new Promise(() => {});
            return { ...server, codingMode: mode };
          },
        };
      },
    },
  );
  await press(/Default thread permission/);
  return saved;
}

test("the modes save at once, with the × as the only way out besides them", async () => {
  const saved = await sheet();
  expect(controls().filter((name) => /^(Close|Cancel)$/.test(name))).toEqual(["Close"]);
  await press(/^Supervised/);
  expect(saved).toEqual(["ask"]);
});

test("Full access saves nothing until its one button is pressed", async () => {
  const saved = await sheet();
  await press(/^Full access/);
  expect(saved).toEqual([]);
  expect(controls()).toContain("Give full access");
  expect(controls()).not.toContain("Cancel");
  await press("Give full access");
  expect(saved).toEqual(["full"]);
  expect(words()).not.toContain("Give full access");
});

test("another mode takes Full access's confirmation back, also while it saves", async () => {
  const saved = await sheet({ holds: true });
  await press(/^Full access/);
  expect(controls()).toContain("Give full access");
  await press(/^Supervised/);
  expect(saved).toEqual(["ask"]);
  // Still open and saving: its × is all there is to press.
  expect(controls()).toEqual(["Close"]);
});
