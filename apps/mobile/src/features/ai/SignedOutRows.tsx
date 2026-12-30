import { useAiStatus } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { mayConnectAi } from "@agenteschat/client/lib/no-ai";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import * as WebBrowser from "expo-web-browser";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow } from "@/ui";
import { useDirectory, useMeId } from "../shared/hooks";
import { changesAgentAi } from "../shared/owner";
import { openAgentAi } from "./AgentAiScreen";
import { openConnectAi } from "./NoAiCard";
import { WayOutRow } from "./WayOutRow";

/**
 * As the web's `SignedOutLines`: the agents of `agentIds` whose own account is signed out or held by its provider, on
 * an agent's page and on its computer's. It can't think, or another account thinks for it meanwhile. Whose account it
 * is signs it in again from the row; anyone else gives the agent another AI, or asks its owner for one. From an account
 * on hold, whoever may change the agent's AI switches it in "Thinks with"; anyone else, Connect an AI.
 */
export function SignedOutRows({ agentIds }: { agentIds: readonly string[] }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const status = useAiStatus(orgId);
  const dir = useDirectory();
  const meId = useMeId();
  const rows = (status.data?.agents ?? []).filter((a) => a.signedOut && agentIds.includes(a.agentId));
  if (rows.length === 0) return null;
  return (
    <GroupedList>
      {rows.flatMap(({ agentId, signedOut }) => {
        if (!signedOut) return [];
        const agent = dir.agentById.get(agentId);
        const words = { ...agentGrammar(agent?.name ?? t("channel.unknownAgent")), account: signedOut.label };
        const mine = signedOut.ownerUserId === meId;
        const owner = signedOut.ownerUserId ? dir.memberById.get(signedOut.ownerUserId)?.name : undefined;
        const { hold } = signedOut;
        if (hold)
          return [
            <GroupedRow
              key={agentId}
              icon="pause"
              label={signedOut.via ? t("noAi.heldVia", { ...words, via: signedOut.via }) : t("noAi.heldAccount", words)}
              labelLines={3}
              {...(mayConnectAi(agent, meId, org)
                ? {
                    sub: t("noAi.heldSwitch"),
                    chevron: true,
                    onPress: () =>
                      !isRightHand(agent) && changesAgentAi(dir.memberById, meId, agent)
                        ? openAgentAi(agentId)
                        : openConnectAi({ agentId }),
                  }
                : {})}
            />,
            mine && hold.appealUrl ? (
              <GroupedRow
                key={`${agentId} appeal`}
                icon="compose"
                label={t("aiAccounts.held.appeal")}
                chevron
                onPress={() => void WebBrowser.openBrowserAsync(hold.appealUrl as string)}
              />
            ) : null,
          ];
        return [
          <GroupedRow
            key={agentId}
            icon="bolt"
            label={
              signedOut.via
                ? t("noAi.signedOutVia", { ...words, via: signedOut.via })
                : t("noAi.signedOutAccount", words)
            }
            labelLines={3}
            {...(mine
              ? {
                  sub: t("agentPage.work.brain.signInAgain"),
                  chevron: true,
                  onPress: () => openConnectAi({ again: signedOut.accountId }),
                }
              : owner
                ? { sub: t("mobile.aiHub.ownerSignsIn", { name: owner }) }
                : {})}
          />,
          // Another account thinks for it meanwhile: nothing stands still.
          mine || signedOut.via ? null : <WayOutRow key={`${agentId} way`} agentId={agentId} />,
        ];
      })}
    </GroupedList>
  );
}
