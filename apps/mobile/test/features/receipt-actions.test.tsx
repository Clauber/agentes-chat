import { expect, test } from "bun:test";
import { type AgentAction, applyReceiptEvent } from "@agenteschat/client";
import { act } from "react";
import { ADA_ID, asked, controls, ORG_ID, press, seedState, show, until, words } from "../render";
import { message } from "./fixtures";

const { AgentReceiptLine } = await import("../../src/features/chat/AgentReceipts");
const { Receipts } = await import("../../src/features/chat/Receipts");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");

test("under a message its agent failed on: try again says so while it is out, and with two more ways a ⋯ holds them", async () => {
  let done = () => {};
  const at = { channelId: "c1", messageId: "m1" };
  const routed = applyReceiptEvent({}, { type: "message.routed", ...at, seenBy: [ADA_ID], pickedBy: [ADA_ID] });
  const failed = applyReceiptEvent(routed, {
    type: "message.handled",
    ...at,
    agentId: ADA_ID,
    runId: "r1",
    status: "failed",
    errorCode: "run.model_unlisted",
  });
  await show(
    <SheetHostProvider>
      <AgentReceiptLine
        message={message({ id: "m1" })}
        receipt={failed.m1}
        mine
        connectInline
        onRetry={() => new Promise<void>((ok) => (done = ok))}
      />
    </SheetHostProvider>,
    {
      server: (api) => {
        const { health } = api.system;
        api.system.health = async () => ({ ...(await health()), edition: "selfhost" });
      },
    },
  );
  await until(() => expect(controls()).toEqual([expect.stringContaining("Ada"), "Try again", "More options"]));
  await press("More options");
  expect(controls()).toEqual(["Change model", "Send a report"]);
  await press("Change model");
  await press("Try again");
  expect(controls()).toContain("Trying again… (off)");
  await act(async () => done());
  expect(controls()).toContain("Try again");
});

const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
const ended = (over: Partial<AgentAction> = {}): AgentAction => ({
  id: "act-1",
  kind: "routine.updated",
  agentId: ADA_ID,
  messageId: "m1",
  target: { type: "routine", id: "rt", title: "Domain transfer" },
  params: { name: "Domain transfer", fields: ["active"], active: false, ended: true },
  requestedByUserId: "u-walter",
  undoneAt: null,
  undoneByUserId: null,
  redoneAt: null,
  undoableUntil: inMs(86_400_000),
  createdAt: inMs(-60_000),
  ...over,
});

test("a routine its agent ended is turned on again under its receipt, by who may and while Undo lasts", async () => {
  const state = seedState();
  const under = (a: AgentAction) => <Receipts message={message({ id: "m1" })} list={[a]} />;
  await show(under(ended()), { state });
  expect(words()).toContain("Ended the routine Domain transfer");
  await press("Undo");
  expect(asked(state, "actions.undo")).toEqual([[ORG_ID, "act-1"]]);
  const others = seedState();
  for (const a of others.agents) if (a.id === ADA_ID) Object.assign(a, { owns: false, canManage: false });
  await show(under(ended({ requestedByUserId: "u-joao" })), { state: others });
  expect(controls()).not.toContain("Undo");
  for (const over of [{ undoableUntil: inMs(-1000) }, { undoneAt: inMs(-1000), undoneByUserId: "u-walter" }]) {
    await show(under(ended(over)));
    expect(controls()).not.toContain("Undo");
  }
});
