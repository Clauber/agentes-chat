import { afterEach, expect, setSystemTime, test } from "bun:test";
import type { OrgSummary } from "@agenteschat/client";
import { useState } from "react";
import { fakeBillingService } from "../../../web/test/billing-service";
import { asked, controls, leavable, press, seedState, settle, show, tell, type, words } from "../render";

const { Platform } = await import("react-native");
const { DeletingNotice } = await import("../../src/features/chats/DeletingNotice");
const { DeleteWorkspaceScreen } = await import("../../src/features/settings/DeleteWorkspaceScreen");

let restore = () => {};
afterEach(() => {
  restore();
  setSystemTime();
});

/** Acme, their only workspace, where a billing service answers `plan`. */
const billed = (plan: unknown, org: Partial<OrgSummary> = { paysPlan: true }) => {
  restore();
  restore = fakeBillingService(plan);
  const state = seedState();
  state.authConfig = { ...state.authConfig, billingUrl: "https://billing.example.com" };
  Object.assign(state.me?.organizations[0] ?? {}, org);
  return state;
};
/** Words that stay on one line are joined by spaces that don't break. */
const plain = (text: string) => text.replace(/\s+/g, " ");
const said = () => plain(words());
/** What is drawn unseen, its room kept. */
const unseen = () => plain([...document.querySelectorAll('[aria-hidden="true"]')].map((el) => el.textContent).join());
const ON_WEB = "To cancel the renewal, use the web.";
const RENEWS = `Paid until Aug 20, 2027, then renews. ${ON_WEB}`;
const SHORT = `Your plan is paid until Aug 20, 2027, then renews. ${ON_WEB}`;
const MOVE = "Move plan to Northwind Support";
const renewing = { name: "Team", next: { on: "2027-08-20", amount: "$360" } };
const canceled = { name: "Team", ends: "2027-08-20" };
const late = { name: "Team", late: { until: "2027-08-20" } };

/** With another workspace of theirs, which has no plan. */
const withAnother = (state: ReturnType<typeof billed>) => {
  const acme = state.me?.organizations[0];
  if (acme)
    state.me?.organizations.push({
      ...acme,
      id: "00000000-0000-4000-8000-00000000009b",
      name: "Northwind Support",
      paysPlan: undefined,
      deletion: undefined,
      standing: { state: "hold", reason: "payment" },
    } as OrgSummary);
  return state;
};
/** Being deleted since `minutes` ago. */
const deleting = (minutes = 0) => ({
  paysPlan: true as const,
  deletion: {
    dueAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    requestedAt: new Date(Date.now() - minutes * 60_000).toISOString(),
    requestedBy: null,
  },
});

test("what the renewal costs is said on Android alone", async () => {
  const { OS } = Platform;
  Platform.OS = "android";
  try {
    await show(<DeleteWorkspaceScreen />, { state: billed(renewing) });
    expect(said()).toContain(RENEWS.replace("renews.", "renews for $360."));
  } finally {
    Platform.OS = OS;
  }
  await show(<DeleteWorkspaceScreen />, { state: billed(renewing) });
  expect(said()).toContain(RENEWS);
  expect(said()).not.toContain("$");
});

test("deleting the only workspace tells its payer the plan goes on renewing, with nothing to press toward a payment", async () => {
  await show(<DeleteWorkspaceScreen />, { state: billed(renewing) });
  expect(said()).toContain(RENEWS);
  expect(
    controls()
      .filter((c) => !c.endsWith("(off)"))
      .join(),
  ).not.toMatch(/renewal|billing|Move/i);

  await show(<DeleteWorkspaceScreen />, { state: billed(canceled) });
  expect(said()).toContain("Paid until Aug 20, 2027. It doesn't renew.");
  expect(said()).not.toContain(ON_WEB);

  // No answer came.
  await show(<DeleteWorkspaceScreen />, { state: billed(null) });
  expect(said()).toContain(`unless you've canceled it or its last payment failed. ${ON_WEB}`);

  // Its last payment failed: deleting ends that plan, and moving it first is the one way it doesn't.
  await show(<DeleteWorkspaceScreen />, { state: billed(late) });
  expect(said()).toContain("Its last payment didn't go through, so it ends with this workspace.");
  await show(<DeleteWorkspaceScreen />, { state: withAnother(billed(late)) });
  expect(said()).toContain("It ends with this workspace unless you move it first.");
  expect(controls()).toContain(MOVE);
});

test("an owner who doesn't pay reads who the plan stays with; with no plan, or resetting, nothing of one", async () => {
  await show(<DeleteWorkspaceScreen />, { state: billed(renewing, {}) });
  expect(said()).toContain("Its plan stays with whoever pays for it.");
  for (const reason of ["payment", "unpaid", "ended"]) {
    await show(<DeleteWorkspaceScreen />, { state: billed(undefined, { standing: { state: "hold", reason } }) });
    expect(said()).not.toContain("plan");
  }
  await show(<DeleteWorkspaceScreen reset />, { state: billed(renewing) });
  expect(said()).not.toContain("Your plan");
});

/** On the page that deletes the workspace: the code, then the hold. */
const deleteIt = async () => {
  await press("Send code");
  await type("Code from the email", "482913");
  await press("Hold to delete", { hold: 800 });
};

test("the request says that the plan stays when the screen did, and only then", async () => {
  /** What the request says of the plan, deleted from the screen as it shows, after `first`. */
  const said = async (state: ReturnType<typeof seedState>, first = async () => {}) => {
    await show(<DeleteWorkspaceScreen />, { state });
    await first();
    await deleteIt();
    const sent = asked(state, "orgs.deleteWorkspace").at(-1)?.[1];
    expect(sent).toMatchObject({ code: "482913" });
    return (sent as { planStays?: true }).planStays;
  };
  expect(await said(billed(renewing))).toBe(true);
  expect(await said(billed(renewing, {}))).toBe(true);
  expect(await said(withAnother(billed(renewing)))).toBe(true);
  // On its way to another workspace.
  expect(await said(withAnother(billed(renewing)), () => press(MOVE))).toBeUndefined();
  // Its last payment failed, its words not there yet, or no plan at all.
  expect(await said(billed(late))).toBeUndefined();
  expect(await said(billed(new Promise(() => {})))).toBeUndefined();
  expect(await said(billed(undefined, { standing: { state: "hold", reason: "payment" } }))).toBeUndefined();
});

test("the notice of a workspace being deleted says it in one thought, to its payer", async () => {
  await show(<DeletingNotice />, { state: billed(renewing, deleting()) });
  expect(said()).toContain(SHORT);
  expect(said()).not.toMatch(/\$360|another workspace/);
  await show(<DeletingNotice />, { state: billed(canceled, deleting()) });
  expect(said()).toContain("Your plan is paid until Aug 20, 2027 and doesn't renew.");
  expect(said()).not.toContain(ON_WEB);
  await show(<DeletingNotice />, { state: billed(null, deleting()) });
  expect(said()).toContain(`Your plan may still renew. ${ON_WEB}`);
  await show(<DeletingNotice />, { state: billed(renewing, { ...deleting(), paysPlan: undefined }) });
  expect(said()).not.toMatch(/plan/i);
});

test("a plan that was late when its workspace was deleted has ended: no move is offered, as it is for one late since", async () => {
  await show(<DeletingNotice />, { state: withAnother(billed(late, deleting())) });
  expect(said()).toContain("so it ends with this workspace.");
  expect(controls()).not.toContain(MOVE);
  await show(<DeletingNotice />, { state: withAnother(billed(late, deleting(60))) });
  expect(said()).toContain("Your plan's last payment didn't go through. Without it, the plan ends.");
  expect(controls()).toContain(MOVE);
});

test("a move asked on the page is still on its way in the notice once the workspace is deleted", async () => {
  const page = leavable(<DeleteWorkspaceScreen />);
  let openAgain = () => {};
  function Home() {
    const [times, setTimes] = useState(0);
    openAgain = () => setTimes(times + 1);
    return <DeletingNotice key={times} />;
  }
  const state = withAnother(billed(late));
  await show(
    <>
      {page.place}
      <Home />
    </>,
    { state },
  );
  await press(MOVE);
  await deleteIt();
  await page.go();
  expect(controls()).toContain("Restore workspace");
  expect(said()).toContain("Your plan is moving to Northwind Support.");
  expect(said()).not.toContain("so it ends with this workspace");
  expect(controls()).not.toContain(MOVE);

  // It went: nothing here says so anymore.
  const acme = state.me?.organizations[0];
  if (acme) acme.paysPlan = undefined;
  setSystemTime(new Date(Date.now() + 60_000));
  await tell(openAgain);
  expect(said()).toContain("Restore workspace");
  expect(said()).not.toMatch(/plan/i);

  // Still theirs here long after: it didn't go.
  if (acme) acme.paysPlan = true;
  setSystemTime(new Date(Date.now() + 10 * 60_000));
  await tell(openAgain);
  expect(said()).not.toContain("is moving to");
  expect(controls()).toContain(MOVE);
});

test("just deleted, the move can't be pressed until the plan is known to be paid for", async () => {
  for (const [plan, offered] of [
    [renewing, true],
    [canceled, true],
    [late, false],
    [null, false],
  ] as const) {
    let answer = (_: unknown) => {};
    const waits = new Promise((done) => {
      answer = done;
    });
    await show(<DeletingNotice />, { state: withAnother(billed(waits, deleting())) });
    expect(controls()).toContain(`${MOVE} (off)`);
    expect(controls()).toContain("Restore workspace");
    await tell(() => answer(plan));
    await settle();
    expect(controls().filter((c) => c.startsWith(MOVE))).toEqual(offered ? [MOVE] : []);
  }
});

test("only the plan's words wait for the billing service: what is known, and what is pressed, is there at once", async () => {
  for (const [screen, org, waits] of [
    [<DeletingNotice key="notice" />, deleting(60), ["Restore workspace", MOVE]],
    [<DeleteWorkspaceScreen key="page" />, { paysPlan: true }, ["Send code", MOVE]],
  ] as const) {
    let answer = (_: unknown) => {};
    const state = withAnother(
      billed(
        new Promise((done) => {
          answer = done;
        }),
        org,
      ),
    );
    await show(screen, { state });
    for (const name of waits) expect(controls()).toContain(name);
    // Never "renews" of a plan already canceled: those words are only there for their room.
    expect(unseen()).toContain(ON_WEB);
    // Android presses what is transparent: nothing to press is.
    expect(document.querySelector('[aria-hidden="true"] [role="button"]')).toBeNull();
    await tell(() => answer(canceled));
    await settle();
    expect(unseen()).not.toContain("web");
    expect(said()).toMatch(/aug 20, 2027(\. It| and) doesn't renew/i);
  }
});
