import { useAiStatus } from "@agenteschat/client";
import { ownsAgentAs } from "@agenteschat/client/lib/agent-owner";
import { type AiWayOut, aiWayOut, aiWayOutLabel, isSideOffer } from "@agenteschat/client/lib/ai-way-out";
import { Button, type ButtonProps, EventPillAction } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useSendAsk } from "@/components/AdminAsk";
import { usePlanHold } from "@/components/ai/plan-hold";
import { useConnectAi } from "@/components/connect-ai-context";
import { useOrg } from "@/components/org-context";
import { useWhoThinks } from "@/components/who-thinks-context";
import { useDirectory } from "@/hooks/useDirectory";

export interface WayOut {
  label: string;
  /** `ask`: someone else's to do. It sends the ask, and is off once sent. */
  to: AiWayOut["to"];
  busy: boolean;
  off: boolean;
  run: () => void;
}

/**
 * The one button where an agent stands still for its AI (`aiWayOut`): Sign in again, Connect an AI, Use another AI, or
 * Ask Ana for whoever may not change it. Null on a billing hold (the plan's own notice speaks) and for an agent this
 * person doesn't have. `from`: the message it answers once connected.
 */
export function useAiWayOut(agentId: string, from?: string): WayOut | null {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const status = useAiStatus(org.id).data;
  const connect = useConnectAi();
  const thinks = useWhoThinks();
  const held = usePlanHold() !== null;
  const ask = useSendAsk({ what: "agent_ai", agentId });
  const agent = dir.agentById.get(agentId);
  if (!agent || held) return null;
  const owns = ownsAgentAs(agent, me.user.id, dir.rolesOf(me.user.id));
  const way = aiWayOut(
    agent,
    status?.agents.find((a) => a.agentId === agentId),
    { id: me.user.id, owns },
    org,
  );
  const label = aiWayOutLabel(t, way, agent, dir.ownerName(agent));
  if (way.to === "ask") return { label, to: way.to, busy: ask.busy, off: ask.off, run: ask.send };
  const does = (run: () => void): WayOut => ({ label, to: way.to, busy: false, off: false, run });
  if (way.to === "useAnother") return thinks && does(() => thinks.open(agentId, { list: true }));
  if (!connect) return null;
  const answers = from ? { from } : {};
  return way.to === "signInAgain"
    ? does(() => connect.open({ again: way.accountId, ...answers }))
    : does(() => connect.open({ agentId, ...answers }));
}

/** The way out on a waiting pill: its main button, a side offer (`isSideOffer`) as words. */
export function WayOutPill({ way, disabled = false }: { way: WayOut; disabled?: boolean }) {
  return (
    <EventPillAction
      primary={!isSideOffer(way.to)}
      disabled={disabled || way.off}
      aria-busy={way.busy || undefined}
      onClick={way.run}
    >
      {way.label}
    </EventPillAction>
  );
}

/** The same as a button: in a panel's footer, a task. `inline`: in a notice or a row, a side offer is words there too. */
export function AiWayOutButton({
  agentId,
  from,
  inline = false,
  ...rest
}: { agentId: string; from?: string; inline?: boolean } & Pick<ButtonProps, "variant" | "size" | "className">) {
  const way = useAiWayOut(agentId, from);
  if (!way) return null;
  return (
    <Button
      size="sm"
      {...(inline && isSideOffer(way.to) ? { variant: "link" as const } : {})}
      {...rest}
      loading={way.busy}
      disabled={way.off}
      onClick={way.run}
    >
      {way.label}
    </Button>
  );
}
