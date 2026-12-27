import { describe, expect, test } from "bun:test";
import type { Proposal } from "@agenteschat/client";
import { changeBubbleWords } from "../../src/features/agents/logic";
import { translator } from "./fixtures";

/**
 * A change in a conversation on the phone, as on the web (ADR 0092, amendment of 2026-12-08): one bubble of the agent's
 * in every state. Its sentence and states come from the shared library (`changeSentence`, `changeState`, tested in
 * packages/client); here, how the bubble reads its rows: whether it asks, how the change stands in its foot line, and a
 * line per agent only when they ended apart.
 */

const row = (patch: Partial<Proposal>): Proposal =>
  ({
    id: "p-atlas",
    agentId: "atlas",
    status: "accepted",
    stale: false,
    applicable: false,
    undoable: false,
    askedAt: null,
    decidedBy: null,
    decidedByAgent: { agentId: "ada", name: "Ada" },
    reviewed: true,
    review: null,
    reviewLocale: null,
    undoneBy: null,
    undoneAt: null,
    decidedAt: "2026-12-08T12:00:00.000Z",
    target: { type: "agent_instructions", agentId: "atlas" },
    ...patch,
  }) as Proposal;

describe("how a change's bubble reads its rows", () => {
  test("made: no state in the foot (the sentence says it), on its own line who made it", async () => {
    const t = await translator("en");
    const made = changeBubbleWords(t, "en", [row({ undoable: true })], "me");
    expect(made).toMatchObject({ asking: false, made: true, undone: false, deleting: false, each: false, state: null });
    expect(made.rows).toEqual([t("mobile.proposals.appliedBy", { name: "Ada" })]);
  });

  test("the viewer's to make: it asks, with no state; a lone delete asks to delete", async () => {
    const t = await translator("en");
    const ask = changeBubbleWords(t, "en", [row({ status: "pending", applicable: true })], "me");
    expect(ask).toMatchObject({ asking: true, made: false, deleting: false, state: null });
    const del = changeBubbleWords(
      t,
      "en",
      [
        row({
          status: "pending",
          applicable: true,
          target: { type: "agent_settings", agentId: "atlas" },
          settings: [{ field: "delete", from: null, to: true }],
        } as Partial<Proposal>),
      ],
      "me",
    );
    expect(del).toMatchObject({ asking: true, deleting: true, each: false });
  });

  test("how it stands, in the foot: reviewing, waiting for an admin, left out with the review's why, stale", async () => {
    const t = await translator("en");
    const one = (patch: Partial<Proposal>) => changeBubbleWords(t, "en", [row(patch)], "me").state;
    expect(one({ status: "pending" })).toBe(t("mobile.proposals.reviewing"));
    expect(one({ status: "pending", askedAt: "2026-12-08T12:00:00.000Z" })).toBe(t("proposals.waitingAdmin"));
    expect(one({ status: "refused", review: "Nobody asked for this in the conversation.", reviewLocale: "en" })).toBe(
      "Left out: nobody asked for this in the conversation.",
    );
    // With no why it can say, the plain outcome.
    expect(one({ status: "refused" })).toBe(t("mobile.proposals.leftOutBy", { name: "Ada" }));
    expect(one({ stale: true, status: "pending" })).toBe(t("proposals.line.stale"));
    expect(one({ stale: true, status: "pending", target: { type: "agent_settings", agentId: "atlas" } })).toBe(
      t("proposals.line.staleAgent"),
    );
  });

  test("several agents: said once while they agree, a line each when they ended apart", async () => {
    const t = await translator("en");
    const ada = { id: "p-ada", agentId: "ada", target: { type: "agent_instructions" as const, agentId: "ada" } };
    const together = changeBubbleWords(t, "en", [row({ status: "pending" }), row({ ...ada, status: "pending" })], "me");
    expect(together).toMatchObject({ each: false, state: t("mobile.proposals.reviewing") });
    const apart = changeBubbleWords(
      t,
      "en",
      [
        row({ undoable: true }),
        row({ ...ada, status: "refused", review: "Beyond what was asked.", reviewLocale: "en" }),
      ],
      "me",
    );
    expect(apart.each).toBe(true);
    expect(apart.state).toBeNull();
    expect(apart.rows).toEqual([t("mobile.proposals.appliedBy", { name: "Ada" }), "Left out: beyond what was asked."]);
  });

  test("several agents' settings: a line each, so each shows its own values", async () => {
    const t = await translator("en");
    const settings = (agentId: string) =>
      row({ id: `p-${agentId}`, agentId, status: "pending", target: { type: "agent_settings", agentId } });
    expect(changeBubbleWords(t, "en", [settings("atlas"), settings("ada")], "me").each).toBe(true);
  });

  test("undone: every row undone dims the sentence; who undid it is the state", async () => {
    const t = await translator("en");
    const undone = changeBubbleWords(
      t,
      "en",
      [row({ status: "undone", undoneBy: { userId: "me", name: "Me" }, undoneAt: "2026-12-08T13:00:00.000Z" })],
      "me",
    );
    expect(undone).toMatchObject({ made: true, undone: true, state: t("mobile.proposals.undoneByYou") });
  });

  test("outside content: the card carries its localized warning line, and none otherwise", async () => {
    const en = await translator("en");
    const pt = await translator("pt-BR");
    const skill = { type: "skill" as const, agentId: "atlas", skillId: "sk-1", name: "email-tone" };
    const outside = row({
      status: "pending",
      applicable: true,
      target: skill,
      whyCode: "outside",
      why: "Proposed after reading outside content.",
    });
    expect(changeBubbleWords(en, "en", [outside], "me")).toMatchObject({
      outside: "Proposed after reading outside content.",
      outsideWaiting: true,
    });
    expect(changeBubbleWords(pt, "pt-BR", [outside], "me")).toMatchObject({
      outside: "Proposto depois de ler conteúdo de fora.",
      outsideWaiting: true,
    });
    expect(
      changeBubbleWords(en, "en", [row({ status: "pending", target: skill, whyCode: "outside" })], "me"),
    ).toMatchObject({
      outside: "Proposed after reading outside content.",
      outsideWaiting: true,
    });
    for (const patch of [
      { status: "accepted" as const },
      { status: "refused" as const },
      { status: "undone" as const },
      { status: "pending" as const, stale: true },
    ]) {
      expect(changeBubbleWords(en, "en", [row({ target: skill, whyCode: "outside", ...patch })], "me")).toMatchObject({
        outside: "Proposed after reading outside content.",
        outsideWaiting: false,
      });
    }
    expect(
      changeBubbleWords(
        en,
        "en",
        [row({ status: "pending", applicable: true, target: skill, whyCode: "skill" })],
        "me",
      ),
    ).toMatchObject({ outside: null, outsideWaiting: false });
  });
});
