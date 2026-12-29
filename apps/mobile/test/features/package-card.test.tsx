import { expect, test } from "bun:test";
import type { PackageCard } from "@agenteschat/client";
import { ADA_ID, controls, press, show, words } from "../render";
import { message } from "./fixtures";

const { OfferCard } = await import("../../src/features/ai/OfferCard");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");

const card: PackageCard = {
  kind: "agent_package",
  forUserId: "u-walter",
  state: "pending",
  sourceMessageId: "m0",
  fileId: "f1",
  version: 1,
  digest: "c".repeat(64),
  name: "Photo studio",
  description: "Sorts, names and resizes pictures.",
  agents: [{ name: "Luma", handle: "luma", role: "Pictures", appearance: { color: "violet" }, skills: ["resize"] }],
  totals: { skills: 1, pages: 0, columns: 0, tasks: 0, routines: 0, scripts: 0 },
  schedules: [],
};

/** The package's card, sent by this person; answers what was decided on it. */
async function sentBy(forUserId: string) {
  const decided: string[] = [];
  const asks = message({
    id: "m1",
    author: { type: "agent", id: ADA_ID },
    meta: { actionCard: { ...card, forUserId } },
  });
  const decide = async (_org: string, _message: string, decision: string) => {
    decided.push(decision);
    return { channelId: asks.channelId, card };
  };
  await show(
    <SheetHostProvider>
      <OfferCard message={asks} />
    </SheetHostProvider>,
    { server: (api) => Object.assign(api, { agentPackages: { decide } }) },
  );
  return decided;
}

test("whoever sent a package may set it aside on its card, and anyone else reads who decides", async () => {
  const decided = await sentBy("u-walter");
  await press("More options");
  await press("Not now");
  expect(decided).toEqual(["decline"]);

  await sentBy("u-joao");
  expect(words()).toContain("Only the sender can decide.");
  expect(controls()).not.toContain("Install package");
  expect(controls()).not.toContain("More options");
});
