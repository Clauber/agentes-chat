import type { schema } from "@agenteschat/db";
import { ForbiddenError } from "./errors";

/** An external agent (ADR 0357): it thinks in its own program, and nothing here may think, write or speak as it. */
export const thinksElsewhere = (agent: Pick<typeof schema.agents.$inferSelect, "external">) => agent.external;

/** Before a model or a computer of ours is asked to be the agent: never for an external one, whoever asks. */
export function assertThinksHere(agent: Parameters<typeof thinksElsewhere>[0]) {
  if (thinksElsewhere(agent))
    throw new ForbiddenError("This agent answers from its own program only", "agent.external");
}

/** Calls are spoken by a model of ours, so an external agent is in none. */
export function assertSpeaksInCalls(agent: Parameters<typeof thinksElsewhere>[0] & { name: string }) {
  if (thinksElsewhere(agent))
    throw new ForbiddenError(`${agent.name} answers in writing only: it can't join calls`, "call.agent_external");
}
