import { useAiStatus } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow } from "@/ui";
import { openConnectAi } from "../../ai/NoAiCard";
import { usePlanHold } from "../../ai/parts";
import { SignedOutRows } from "../../ai/SignedOutRows";
import { useInCallText } from "../../calls/entry";
import { UsageQueueSheet } from "../../queue/UsageQueueSheet";
import { useWaitingApprovals, useWorkingNow } from "../../shared/queries";
import { useSheet } from "../../shared/SheetHost";
import { useAgentProfileStatus, usePresenceOf } from "../../status/hooks";
import { statusCardShown } from "../logic";
import { useAgentName } from "./AgentHead";
import { Part } from "./Part";
import { useAgentWork } from "./useAgentWork";

/**
 * How an agent stands now, first on its page: its account signed out or no AI to think with, the call it is in, its
 * status, and what waits for its plan to come back. Its work and what it waits on me for have cards of their own, so
 * its status says neither again (`statusCardShown`).
 */
export function AgentNow({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const sheet = useSheet();
  const name = useAgentName(agentId);
  // On a billing hold an AI comes after the plan: no row to connect one.
  const held = usePlanHold(orgId, org) !== null;
  const ai = useAiStatus(orgId).data;
  const signedOut = !held && ai?.agents.some((a) => a.agentId === agentId && a.signedOut);
  const noAi = !held && aiStateOf(ai, agentId) === "no_ai";
  const inCall = useInCallText("agent", agentId);
  const status = useAgentProfileStatus(agentId, name);
  const line = usePresenceOf().agent(agentId)?.status?.status;
  const working = useWorkingNow().some((w) => w.agentId === agentId);
  const asking = useWaitingApprovals().some((a) => a.agentId === agentId);
  const told = useAgentWork(agentId).work?.what === status?.card?.text;
  const said = status?.card && statusCardShown(line, { working, asking, told }) ? status.card : null;
  const queued = Boolean(status?.waiting);
  return (
    <>
      {signedOut ? (
        <Part headless>
          <SignedOutRows agentIds={[agentId]} />
        </Part>
      ) : noAi ? (
        <Part headless>
          <GroupedList>
            <GroupedRow
              icon="bolt"
              label={t("noAi.agent", agentGrammar(name))}
              labelLines={3}
              chevron
              onPress={() => openConnectAi({ agentId })}
            />
          </GroupedList>
        </Part>
      ) : null}
      {inCall || said || queued ? (
        <Part headless>
          <GroupedList moves>
            {inCall ? <GroupedRow key="call" icon="call" label={inCall} /> : null}
            {said ? (
              <GroupedRow
                key="status"
                {...(said.icon ? { icon: said.icon } : {})}
                label={said.text}
                labelLines={3}
                {...(said.note ? { sub: said.note, subLines: 2 } : {})}
              />
            ) : null}
            {queued ? (
              <GroupedRow
                key="queue"
                icon="wait"
                label={t("queue.see")}
                more
                onPress={() => sheet.open(<UsageQueueSheet agentId={agentId} />)}
              />
            ) : null}
          </GroupedList>
        </Part>
      ) : null}
    </>
  );
}
