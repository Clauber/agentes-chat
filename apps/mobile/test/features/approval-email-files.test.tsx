import { describe, expect, test } from "bun:test";
import type { Approval, ApprovalEmailFile } from "@agenteschat/client";
import { emailToReadFirst } from "../../../web/test/fakes/read-first-sample";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  type FakeState,
  ORG_ID,
  phone,
  press,
  seedState,
  show,
  words,
} from "../render";
import { approval, notification } from "./fixtures";

const { ActivityScreen } = await import("../../src/features/activity/ActivityScreen");
const { ApprovalSheet } = await import("../../src/features/approvals/ApprovalSheet");
const { ApprovalInline } = await import("../../src/features/chat/cards");

const ORDER: ApprovalEmailFile = { id: null, version: null, name: "order.zip", size: 9_400_000 };
const HIDDEN: ApprovalEmailFile = { id: "not-mine", version: 2, name: "costs.xlsx", size: 12_000 };

/** An email of Ada's that waits, carrying a file of the Drive I see, one I don't, and one it forwards. */
function email(over: Partial<Approval> = {}) {
  const state = seedState();
  const waits = Object.assign(emailToReadFirst(state), { readFirst: false, why: "It has the price.", ...over });
  state.approvals = [waits];
  return { state, waits };
}
const withFiles = (state: FakeState, waits: Approval) => ({
  state,
  server: async (api: { artifacts: { create: CallableFunction } }) => {
    const invoice = await api.artifacts.create(ORG_ID, {
      title: "October invoice.pdf",
      channelId: ENG_ID,
      content: { kind: "document", markdown: "Total" },
    });
    if (waits.email)
      waits.email.files = [{ id: invoice.id, version: 1, name: "October invoice.pdf", size: 84_000 }, HIDDEN, ORDER];
  },
});
const times = (name: string) => words().split(name).length - 1;

describe("the files that leave with an email", () => {
  test.each([
    [
      "its card in the conversation",
      (a: Approval) => <ApprovalInline approvalId={a.id} messageId={a.messageId ?? ""} />,
    ],
    ["its sheet", (a: Approval) => <ApprovalSheet id={a.id} />],
  ])("on %s each is a line, before the decision, and opens for who sees it", async (_, ui) => {
    const { state, waits } = email();
    await show(ui(waits), withFiles(state, waits) as never);
    // Listed, so the title doesn't name them again.
    for (const name of ["October invoice.pdf", "costs.xlsx", "order.zip"]) expect(times(name)).toBe(1);
    expect(words()).toContain("3 files");
    expect(words()).toContain("ZIP · 9 MB");
    const names = controls();
    expect(names.some((name) => /costs|order/.test(name))).toBe(false);
    const at = (what: RegExp) => names.findIndex((name) => what.test(name));
    expect(at(/October invoice\.pdf/)).toBeLessThan(at(/approve/i));
    await press(/October invoice\.pdf/);
    expect(phone.opened).toEqual([expect.objectContaining({ pathname: "/file/[id]" })]);
    expect(asked(state, "approvals.approve")).toEqual([]);
  });

  test("on a card of several, under the request they leave with", async () => {
    const { state, waits } = email();
    const { agentId, channelId, messageId } = waits;
    state.approvals.push(approval({ id: "x", agentId, channelId, messageId }));
    await show(<ApprovalInline approvalId={waits.id} messageId={messageId ?? ""} />, withFiles(state, waits) as never);
    for (const name of ["October invoice.pdf", "costs.xlsx", "order.zip"]) expect(times(name)).toBe(1);
  });

  test("in the inbox, on the card that decides it", async () => {
    const { state, waits } = email({ agentId: ADA_ID });
    state.notifications = [
      notification({
        id: "n-email",
        kind: "approval",
        waiting: true,
        source: { approvalId: waits.id, channelId: ENG_ID },
        actors: [{ type: "agent", id: ADA_ID }],
      }),
    ];
    await show(<ActivityScreen />, withFiles(state, waits) as never);
    for (const name of ["October invoice.pdf", "costs.xlsx", "order.zip"]) expect(times(name)).toBe(1);
  });

  test("an email with none has no list", async () => {
    const { state, waits } = email();
    await show(<ApprovalSheet id={waits.id} />, { state });
    expect(words()).not.toContain("files");
  });
});
