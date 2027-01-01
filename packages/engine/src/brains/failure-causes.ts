import {
  ACCOUNT_DISABLED_TEXT,
  CHATGPT_REFUSED_MODEL_MS,
  codexModelRefused,
  MODEL_UNAVAILABLE,
  REFUSED_MODEL_MS,
} from "@agenteschat/adapters/machine-protocol";
import type { BrainEvent, BrainTurn } from "./types";

/** The runner's own sentence for a CLI that ended its turn with nothing in it (`Codex ended without finishing the turn`). */
const EMPTY_END = /^\S.*? ended without (?:finishing the turn|an answer)\.?$/;

/** No cause, or one that says nothing (`unknown`, an older runner's for any other failure): the words decide. */
const unsaid = (cause: string | undefined) => cause === undefined || cause === "unknown";

/** The error says the model it was given isn't served: a newer runner's cause, else its words. */
export const modelUnavailable = (error: { message: string; cause?: string }) =>
  error.cause === "model_unavailable" || (unsaid(error.cause) && MODEL_UNAVAILABLE.test(error.message));

/**
 * The turn's session can't hold its work: the CLI compacted it and a file or a result filled it again (Claude Code's
 * "Autocompact is thrashing: …"), or its prompt is over the model's window. Every later turn there ends the same way.
 */
export const contextFull = (message: string) => /\b(?:autocompact is thrashing|prompt is too long)\b/i.test(message);

/**
 * The model's own safeguards stopped the turn, in Claude Code's words ("Sonnet 5.5's safeguards flagged this message").
 * Its answer to the request, not a failure: the same sent again gets the same.
 */
export const modelStopped = (message: string) => /'s safeguards flagged this message\b/.test(message);

/** The CLI ended its turn without an answer and said nothing more. */
export const emptyAnswer = (error: { message: string; cause?: string }) =>
  error.cause === "empty_answer" || (unsaid(error.cause) && EMPTY_END.test(error.message.trim()));

/**
 * A computer brain's event with the cause its words say, where the runner gave none: every CLI's failure reads the same
 * way (an older runner, and the CLIs whose runner side names no cause), so the engine words it and retries it alike.
 */
export function withFailureCause(event: BrainEvent): BrainEvent {
  if (event.type !== "error" || !unsaid(event.cause)) return event;
  // An older runner's: its words say the provider holds or shut off the account.
  if (ACCOUNT_DISABLED_TEXT.test(event.message)) return { ...event, cause: "account_disabled" };
  if (modelUnavailable(event)) return { ...event, cause: "model_unavailable" };
  if (emptyAnswer(event)) return { ...event, cause: "empty_answer" };
  return event;
}

export { CHATGPT_REFUSED_MODEL_MS, REFUSED_MODEL_MS } from "@agenteschat/adapters/machine-protocol";

// Per server process. Managed Codex sign-ins also remember refusals on the computer shared by the workers.
const refusedModels = new Map<string, number>();

const refusedKey = (kind: string, turn: Pick<BrainTurn, "model" | "session" | "account">) =>
  turn.model && turn.session ? `${kind}:${turn.account?.id ?? turn.session.machineId}:${turn.model}` : null;

/** The turn as it goes out: without its model while that sign-in refused it lately (the CLI's default instead). */
export function skipRefusedModel<T extends Pick<BrainTurn, "model" | "session" | "account">>(
  kind: string,
  turn: T,
  now = Date.now(),
): T {
  const key = refusedKey(kind, turn);
  return key !== null && (refusedModels.get(key) ?? 0) > now ? { ...turn, model: undefined } : turn;
}

/** A turn's event: a refusal of its model is remembered for that sign-in. */
export function noteModelRefusal(
  kind: string,
  turn: Pick<BrainTurn, "model" | "session" | "account">,
  event: BrainEvent,
  now = Date.now(),
) {
  if (event.type !== "error" || !modelUnavailable(event)) return;
  const key = refusedKey(kind, turn);
  if (key === null) return;
  for (const [k, until] of refusedModels) if (until <= now) refusedModels.delete(k);
  refusedModels.set(key, now + (codexModelRefused(event.message) ? CHATGPT_REFUSED_MODEL_MS : REFUSED_MODEL_MS));
}
