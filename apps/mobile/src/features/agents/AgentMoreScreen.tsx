import { managesAgent } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { Gap, SettingsPage } from "../settings/parts";
import { useDirectory, useOwnsAgent } from "../shared/hooks";
import { SheetHostProvider } from "../shared/SheetHost";
import { AgentArchiveRow } from "./AgentAccessExtras";
import { AgentMissing } from "./AgentMissing";
import { AlwaysApproved } from "./AlwaysApproved";
import { BrakesSection } from "./BrakesSection";
import { openAgentDelete } from "./DeleteAgentScreen";
import { MergeReposSection } from "./MergeReposSection";
import { ReportsToSection } from "./ReportsToSection";

/**
 * An agent's Advanced: its brakes (work nobody asked for), who it reports to and deleting it; in a personal workspace
 * (ADR 0159 §3), as the web's tab, the actions approved for good and its repositories too. Each saves on its own, so
 * none of them is on the edit form, whose Save is for all of it. The settings screens' own page: the bar, the grouped
 * gray under it, the keyboard's room for the project's field.
 */
export function AgentMoreScreen({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const owns = useOwnsAgent();
  const org = useOrg().org;
  const agent = dir.agentById.get(agentId);
  const name = agent?.name ?? "";
  // Its owner, or one who holds the role that answers for it (ADR 0085, addendum of 2026-11-21).
  const mine = owns(agent);
  // Who manages it (the server's `canManage`: "Editar qualquer agente" where it reaches).
  const admin = managesAgent(agent);
  const rightHand = isRightHand(agent);
  return (
    <SheetHostProvider>
      <SettingsPage title={t("agentPage.tabs.advanced")}>
        {!agent ? (
          <AgentMissing />
        ) : (
          <>
            {!rightHand ? (
              <>
                <BrakesSection agent={agent} />
                <ReportsToSection agentId={agentId} />
              </>
            ) : null}
            {/* A team's are on the agent's page, in Access. */}
            {isPersonal(org) ? (
              <>
                <AlwaysApproved agentId={agentId} name={name} mayRemove={mine || can(org, "approve_actions")} />
                <MergeReposSection agentId={agentId} mayEdit={mine || admin} />
              </>
            ) : null}
            <AgentArchiveRow agent={agent} onDone={() => router.dismissTo("/agents")} />
            {/* Deleting for good asks for its name on a screen of its own (ADR 0082). */}
            {admin && !rightHand ? (
              <>
                <Gap />
                <GroupedList>
                  <GroupedRow
                    icon="x"
                    label={t("agentPage.delete.action", agentGrammar(name))}
                    sub={t("agentPage.delete.help")}
                    subLines={2}
                    danger
                    chevron
                    onPress={() => openAgentDelete(agentId)}
                  />
                </GroupedList>
              </>
            ) : null}
          </>
        )}
      </SettingsPage>
    </SheetHostProvider>
  );
}
