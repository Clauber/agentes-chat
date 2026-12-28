import { router } from "@/ui/navigation";

/**
 * The parts of an agent that open on a screen of their own: what it can reach, what it knows, what it did for you, how
 * it sounds and moves in calls.
 */
export const AGENT_VIEWS = ["access", "memory", "did", "voice", "routines", "skills", "files", "channels"] as const;
export type AgentView = (typeof AGENT_VIEWS)[number];

/** One part of an agent on its own pushed screen (`agent-view/[id]?v=`), back to its page. */
export const openAgentView = (id: string, view: AgentView) =>
  router.push({ pathname: "/agent-view/[id]", params: { id, v: view } });
