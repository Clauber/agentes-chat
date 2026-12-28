import { expect, test } from "bun:test";
import { applyReceiptEvent } from "@agenteschat/client";
import { act } from "react";
import { ADA_ID, controls, press, show, until } from "../render";
import { message } from "./fixtures";

const { AgentReceiptLine } = await import("../../src/features/chat/AgentReceipts");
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
