import { describe, expect, test } from "bun:test";
import type { Approval } from "@agenteschat/client";
import { useApprovals } from "@agenteschat/client";
import { asOfNow } from "@agenteschat/client/lib/approval-card";
import { emailToReadFirst } from "../../../web/test/fakes/read-first-sample";
import { ADA_ID, asked, controls, ENG_ID, ORG_ID, phone, press, seedState, show, words } from "../render";
import { approval } from "./fixtures";

const { RequestCard } = await import("../../src/features/approvals/RequestCard");

const WHY = "The checks passed.";
const LONG = "The supplier asked for the new address before Friday, or the order goes back. ".repeat(12).trim();
const merge = (over: Partial<Approval> = {}) =>
  approval({
    ...{ id: "merge", agentId: ADA_ID, channelId: ENG_ID, messageId: "m1", connector: "github", why: WHY },
    params: { owner: "acme", repo: "shop", pull_number: 42 },
    ...over,
  });

/** The request's card as the server has it now, in a strip (`width`) or in a column. */
function Card({ width }: { width?: number }) {
  const a = useApprovals(ORG_ID).data?.[0];
  return a ? <RequestCard approval={asOfNow(a)} width={width} /> : null;
}
const drawn = async (a: Approval, width?: number) =>
  (await show(<Card {...(width ? { width } : {})} />, { state: Object.assign(seedState(), { approvals: [a] }) })).state;

describe("a request on its card in the inbox", () => {
  test("in a strip that shows it whole it is approved in place, with where it was asked and why", async () => {
    const state = await drawn(merge(), 330);
    for (const said of ["#eng", WHY]) expect(words()).toContain(said);
    await press("Approve");
    expect(asked(state, "approvals.approve")).toHaveLength(1);
    expect(phone.opened).toEqual([]);
    // The key that did it says so, and the card still says what it was about.
    for (const said of ["Approved", WHY]) expect(words()).toContain(said);
  });

  test("whose email led to it reads as written, with nothing to press in it", async () => {
    const emailLine = '"Rui +1 415 555 0100 <_rui_@example.net>": "*Hours* #general"';
    await drawn(merge({ emailLine, why: `${emailLine}\n\nHe asks for **ten** percent.` }));
    expect(words()).toContain(`${emailLine} He asks for ten percent.`);
    // The card itself opens the request: no part of the line is a press of its own.
    expect(controls().filter((name) => /^(\+1|#general|_?rui)/.test(name))).toEqual([]);
  });

  test("in a strip too short for its reason it is only opened: nothing is approved from its first lines", async () => {
    const state = await drawn(merge({ why: LONG }), 330);
    expect(controls().filter((name) => /approve/i.test(name))).toEqual([]);
    await press("Read it");
    expect(phone.opened).toEqual(["/approval/merge"]);
    expect(asked(state, "approvals.approve")).toEqual([]);
  });

  test("in a column the same request shows whole and is approved there", async () => {
    const state = await drawn(merge({ why: LONG }));
    expect(words()).toContain(LONG);
    await press("Approve");
    expect(asked(state, "approvals.approve")).toHaveLength(1);
  });

  test("one to read first is never approved from its card, however much room it has", async () => {
    const state = seedState();
    const first = emailToReadFirst(state);
    state.approvals = [first];
    await show(<Card />, { state });
    expect(controls().filter((name) => /approve/i.test(name))).toEqual([]);
    await press("Read it");
    expect(phone.opened).toEqual([`/approval/${first.id}`]);
  });

  test("one that is no longer mine to decide has nothing to press but the way to see it", async () => {
    await drawn(merge({ canDecide: false }), 330);
    expect(controls().filter((name) => /approve|refuse|read it/i.test(name))).toEqual([]);
    await press("Review");
    expect(phone.opened).toEqual(["/approval/merge"]);
  });

  test("a plan's ask keeps its own answers", async () => {
    await drawn(
      merge({
        ...{ tool: "answer_with_plan", scope: "answer_with_plan", connector: null, why: undefined },
        params: { personId: "rui", personName: "Rui Lima", ownerName: "Bia", plan: "Claude" },
        approveAlways: { tool: "answer_with_plan", actions: ["answer_with_plan"] },
      }),
      330,
    );
    expect(controls()).toEqual(expect.arrayContaining(["Answer Rui once", "No", "Always for Rui"]));
  });
});
