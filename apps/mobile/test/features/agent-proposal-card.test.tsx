import { expect, test } from "bun:test";
import type { AgentProposalCard } from "@agenteschat/client";
import { ATLAS_ID, asked, press, pressable, show } from "../render";

const { RowPartContext } = await import("../../src/features/chat/look");
const { AgentProposalView } = await import("../../src/features/agents/ProposalCard");

const card: AgentProposalCard = {
  kind: "agent_proposal",
  forUserId: "u-walter",
  params: {
    draft: {
      name: "Grace",
      handle: "grace",
      role: "",
      instructions: "",
      appearance: null,
      channelIds: [],
      access: [],
      ai: { kind: "model" } as never,
    },
    why: "",
  },
  state: "pending",
  agentId: null,
  decidedByUserId: null,
  decidedAt: null,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};

test.each([
  ["in a conversation", 0],
  ["in the inbox", null],
])("%s, a proposed agent is put away from the ⋯ of its card's first line", async (_, row) => {
  const { state } = await show(
    <RowPartContext value={row}>
      <AgentProposalView messageId="m" proposerId={ATLAS_ID} card={card} />
    </RowPartContext>,
  );
  expect(pressable("Create Grace")).not.toBeNull();
  await press("More options");
  await press("Not now");
  expect(asked(state, "agents.denyProposal").map((args) => args[1])).toEqual(["m"]);
});
