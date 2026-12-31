import type { BrainTurnRequest } from "@agenteschat/adapters/machine-protocol";
import { API_ANTHROPIC, CLOUD_ENV } from "./accounts";
import { claudeAtLeast } from "./repo-plugin";

/**
 * Turns that act without thinking first (`BrainTurnRequest.thinking`, ADR 0341 §7). Claude Sonnet 5.5 takes
 * `thinking: {"type": "between_tools"}`: it goes straight to its call and thinks only in the short notes between one
 * call and the next. Claude Code has no flag for it, but it merges `CLAUDE_CODE_EXTRA_BODY` into the requests it makes
 * and reads a new value on an open process (`apply_flag_settings`; checked on 2.1.353).
 *
 * That is every request, those its own tools make to other models too (a web page read by Haiku, a subagent), and any
 * other model answers 400 to it. So it holds only while the turn works with our tools: the moment the model reaches
 * for anything else (`keepsActing`), the runner takes it back, and the rest of the turn thinks as usual.
 */
export const EXTRA_BODY = "CLAUDE_CODE_EXTRA_BODY";

/** From this release on the CLI's `sonnet` is Claude Sonnet 5.6 (its changelog), which always thinks first. */
const SONNET_MOVED = "2.1.354";

/** Claude Sonnet 5.5, the only model that takes it: by its id, or by the alias of a CLI that still means it. */
function takesIt(model: string | undefined, version: string | null | undefined, runner: NodeJS.ProcessEnv) {
  if (model === "sonnet") return !runner.ANTHROPIC_DEFAULT_SONNET_MODEL && !claudeAtLeast(version, SONNET_MOVED);
  return /^claude-sonnet-5-5(-\d+)?$/.test(model ?? "");
}

/**
 * This turn acts first: the server asked for it, on the model that takes it and on Claude's own API. `settingsEnv`: the
 * env of the runner's own `--settings`, which decides where the CLI calls; none, with the owner's own settings loaded.
 */
export function actsFirst(
  req: Pick<BrainTurnRequest, "thinking" | "model" | "effort">,
  settingsEnv: Record<string, string> | undefined,
  version?: string | null,
  runner: NodeJS.ProcessEnv = process.env,
) {
  if (req.thinking !== "between_tools" || !takesIt(req.model, version, runner)) return false;
  // Above `high` the API refuses it.
  if (req.effort === "xhigh" || req.effort === "max") return false;
  const where = settingsEnv ?? runner;
  return (where.ANTHROPIC_BASE_URL || API_ANTHROPIC) === API_ANTHROPIC && CLOUD_ENV.every((k) => !where[k]);
}

/** What the CLI merges into its requests: the computer's own extra body, and no thinking first while it `acts`. */
export function extraBody(acts: boolean, own = process.env[EXTRA_BODY] ?? ""): string {
  if (!acts) return own;
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(own || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
  } catch {
    // not JSON: the CLI ignores it too
  }
  return JSON.stringify({ ...body, thinking: { type: "between_tools" } });
}

/** A call that goes to no other model: ours, and the CLI's own look-up of our tools' definitions. */
export const keepsActing = (tool: string) => tool.startsWith("mcp__agentes__") || tool === "ToolSearch";

/** The API's refusal of it, in the CLI's words: the turn is sent again and thinks as usual. */
export const REFUSED_ACTING = /thinking\.type\.between_tools|between_tools.{0,40}not supported/i;

/**
 * The model's safeguards stopped the turn, in the CLI's words, because it looked like one that asks for its reasoning.
 * A turn that doesn't think first has nowhere to work things out but in what it writes, and a long working-out has
 * been taken for that. Thinking is where reasoning belongs, so the turn is sent again thinking, once.
 */
export const STOPPED_ACTING = /\[reasoning_extraction\]/;

/** Leads that turn when tools had run before the stop: the CLI takes the stopped attempt out of the conversation. */
export const STOPPED_NOTE =
  "Your previous attempt at this request was stopped before it was complete, and this is the same request again. What it had already done stands: look at how things are now before you repeat anything.";
