import { router } from "@/ui/navigation";

/** An agent's Advanced, on a screen of its own: what saves on its own, off the edit form. */
export const openAgentMore = (id: string) => router.push(`/agent-more/${id}` as never);
