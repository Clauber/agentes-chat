import { expect, test } from "bun:test";
import { type AgentAction, type ApiClient, applyReceiptEvent } from "@agenteschat/client";
import { act } from "react";
import { ADA_ID, asked, controls, meWithRole, ORG_ID, press, seedState, show, until, words } from "../render";
import { message } from "./fixtures";

const { AgentReceiptLine } = await import("../../src/features/chat/AgentReceipts");
const { Receipts } = await import("../../src/features/chat/Receipts");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");

/** A server of one's own: a failed answer can be reported from it. */
const selfHosted = (api: ApiClient) => {
  const { health } = api.system;
  api.system.health = async () => ({ ...(await health()), edition: "selfhost" });
};

/** The receipt of a message Ada failed on. */
const failedWith = (errorCode: string) => {
  const at = { channelId: "c1", messageId: "m1" };
  const routed = applyReceiptEvent({}, { type: "message.routed", ...at, seenBy: [ADA_ID], pickedBy: [ADA_ID] });
  const failed = applyReceiptEvent(routed, {
    type: "message.handled",
    ...at,
    agentId: ADA_ID,
    runId: "r1",
    status: "failed",
    errorCode,
  });
  return failed.m1;
};

test("under a message its agent failed on: try again says so while it is out, what ends the cause beside it and the report behind a ⋯", async () => {
  let done = () => {};
  await show(
    <SheetHostProvider>
      <AgentReceiptLine
        message={message({ id: "m1" })}
        receipt={failedWith("run.model_unlisted")}
        mine
        connectInline
        onRetry={() => new Promise<void>((ok) => (done = ok))}
      />
    </SheetHostProvider>,
    { server: selfHosted },
  );
  await until(() =>
    expect(controls()).toEqual([expect.stringContaining("Ada"), "Try again", "Change model", "More options"]),
  );
  await press("More options");
  expect(controls()).toEqual(["Send a report"]);
  await press("Send a report");
  await press("Close");
  await press("Try again");
  expect(controls()).toContain("Trying again… (off)");
  await act(async () => done());
  expect(controls()).toContain("Try again");
});

test("an answer its key or account failed has the way out in sight, and who may only ask asks once", async () => {
  const line = (code: string) => (
    <SheetHostProvider>
      <AgentReceiptLine
        message={message({ id: "m1" })}
        receipt={failedWith(code)}
        mine
        connectInline
        onRetry={async () => {}}
      />
    </SheetHostProvider>
  );
  for (const [code, cure] of [
    ["run.provider_invalid_key", "Use an API key"],
    ["run.account_missing", "Choose another account"],
  ] as const) {
    await show(line(code), { server: selfHosted });
    await until(() => expect(controls().slice(1)).toEqual(["Try again", cure, "More options"]));
  }
  const state = seedState();
  for (const a of state.agents) a.ownerUserId = "u-joao";
  meWithRole(state, []);
  await show(line("run.provider_invalid_key"), { state, server: selfHosted });
  await until(() => expect(controls().slice(1)).toEqual(["Try again", "Ask João", "More options"]));
  await press("Ask João");
  expect(controls()).toContain("Ask João (off)");
  expect(asked(state, "notifications.askAdmins")).toHaveLength(1);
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
