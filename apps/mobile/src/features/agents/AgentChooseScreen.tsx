import type { Agent } from "@agenteschat/client";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GROUPED_ROW, GroupedFooter, GroupedList, GroupedRow, haptics, SearchField } from "@/ui";
import { AGENT_SEARCH_FROM, agentsMatching } from "../dashboards/logic";
import { Gap } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { NoMatch } from "../shared/FirstUse";
import { useDirectory } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack } from "../shared/parts";
import { chooseAgents, useAgentChoose } from "./agent-choose";

/**
 * Agents to choose, pushed from a form on an agent's pages (ADR 0135: screens, never sheets), drawn as the widget's
 * agent picker: each agent's face, name and role, the chosen ones checked, a search past a handful. One to choose goes
 * back at once; several stay, each tap saved by the form.
 */
export function AgentChooseScreen() {
  const { t } = useTranslation();
  const dir = useDirectory();
  const pick = useAgentChoose();
  const [query, setQuery] = useState("");
  // Opened with no form under it (its address on its own): nothing to choose for.
  useEffect(() => {
    if (!pick) goBack();
  }, [pick]);
  const agents = useMemo(
    () => (pick?.ids ?? []).flatMap((id) => dir.agentById.get(id) ?? []),
    [pick?.ids, dir.agentById],
  );
  const shown = useMemo(() => agentsMatching(agents, query), [agents, query]);
  const picked = new Set(pick?.picked ?? []);
  const searching = query.trim() !== "";
  const choose = (agent: Agent | null) => {
    if (!pick) return;
    if (pick.multi && agent) {
      haptics.selection();
      chooseAgents(picked.has(agent.id) ? [...picked].filter((id) => id !== agent.id) : [...picked, agent.id]);
      return;
    }
    chooseAgents(agent ? [agent.id] : []);
    goBack();
  };
  return (
    <PaperScreen title={pick?.title ?? ""}>
      <View style={styles.in}>
        {agents.length >= AGENT_SEARCH_FROM ? (
          <View style={styles.search}>
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={t("rolesPage.agents.search")}
              accessibilityLabel={t("rolesPage.agents.search")}
            />
          </View>
        ) : (
          <Gap />
        )}
        {pick && (shown.length > 0 || (pick.none && !searching)) ? (
          <GroupedList>
            {pick.none && !searching && !pick.multi ? (
              <GroupedRow
                key="none"
                icon="x"
                label={pick.none}
                checked={picked.size === 0}
                onPress={() => choose(null)}
              />
            ) : null}
            {shown.map((a) => (
              <GroupedRow
                key={a.id}
                leading={<AgentFace agentId={a.id} size={GROUPED_ROW.lead} live={false} />}
                label={a.name}
                {...(a.role.trim() ? { sub: a.role.trim() } : {})}
                checked={picked.has(a.id)}
                many={pick.multi}
                onPress={() => choose(a)}
              />
            ))}
          </GroupedList>
        ) : null}
        {pick && searching && shown.length === 0 ? (
          // A search that names nobody says so, and offers to clear it.
          <NoMatch q={query} onClear={() => setQuery("")} />
        ) : null}
        {pick && agents.length === 0 && !pick.none ? <GroupedFooter>{t("rolesPage.agents.none")}</GroupedFooter> : null}
        {pick?.note && !searching ? <GroupedFooter>{pick.note}</GroupedFooter> : null}
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: 16 },
  search: { paddingBottom: 12 },
});
