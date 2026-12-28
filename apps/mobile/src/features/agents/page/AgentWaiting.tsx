import { useApprovals, useNotifications } from "@agenteschat/client";
import { entryState } from "@agenteschat/client/lib/agent-computer";
import { useIsFocused } from "expo-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedHeader } from "@/ui";
import { router } from "@/ui/navigation";
import { activitySections } from "../../activity/logic";
import { useNoticeDoors } from "../../activity/useNoticeDoors";
import { useWaitingCards } from "../../activity/useWaitingCards";
import { WaitingColumn } from "../../activity/WaitingStrip";
import { agentWaitingOnes } from "../../activity/waiting-cards";
import { useAgentComputer } from "../../computer/useAgentComputer";
import { useNow, useOrgId } from "../../shared/hooks";
import { useWaitingApprovals } from "../../shared/queries";
import { Part } from "./Part";

/** How many stand here. Past them, the inbox has them all. */
const SHOWN = 3;

const seeAll = () => router.push({ pathname: "/activity", params: { filter: "waiting" } });

/**
 * What an agent waits on me for, on its page: the inbox's own cards, answered right here. The help it asks for on its
 * screen is said by its computer's card, over this one, wherever that says it (`watched`: there is such a card).
 */
export function AgentWaiting({ agentId, watched }: { agentId: string; watched: boolean }) {
  return watched ? <BesideComputer agentId={agentId} /> : <Waiting agentId={agentId} asked={null} />;
}

function BesideComputer({ agentId }: { agentId: string }) {
  const { facts } = useAgentComputer(agentId);
  const now = useNow();
  const state = facts ? entryState(facts, now) : null;
  return <Waiting agentId={agentId} asked={state?.kind === "needsYou" ? state.handoff.id : null} />;
}

function Waiting({ agentId, asked }: { agentId: string; asked: string | null }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const now = useNow(60_000);
  const inbox = useNotifications(orgId, "waiting");
  const approvals = useApprovals(orgId).data;
  const mine = useWaitingApprovals();
  // What stands in for a list not read yet is another workspace's.
  const told = inbox.isPlaceholderData ? undefined : inbox.data;
  const known = useMemo(() => new Map((approvals ?? []).map((a) => [a.id, a])), [approvals]);
  const ones = useMemo(() => {
    const items = told?.pages.flatMap((p) => p.items) ?? [];
    const { waiting } = activitySections(items, "waiting", new Date(now));
    return agentWaitingOnes(agentId, waiting, known, mine, asked, now);
  }, [agentId, told, known, mine, asked, now]);
  const cards = useWaitingCards(ones, known, !useIsFocused());
  const doors = useNoticeDoors(seeAll);
  if (cards.length === 0) return null;
  return (
    <Part>
      <GroupedHeader
        aside={
          cards.length > SHOWN ? (
            <Button variant="text" size="sm" label={t("home.seeAll")} onPress={seeAll} />
          ) : undefined
        }
      >
        {t("mobile.intentAgents.waitingSection")}
      </GroupedHeader>
      <WaitingColumn cards={cards.slice(0, SHOWN)} doors={doors} of={agentId} />
    </Part>
  );
}
