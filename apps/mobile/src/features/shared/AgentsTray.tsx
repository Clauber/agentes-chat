import type { Agent } from "@agenteschat/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { GROUPED_ROW, GroupedList, GroupedRow, haptics, SearchField, SheetTitle, Text } from "@/ui";
import { AGENT_SEARCH_FROM, agentsMatching } from "../dashboards/logic";
import { AgentFace } from "./Face";
import { NoMatch } from "./FirstUse";

/**
 * Agents to choose in a tray, several at once: each one's face, name and role, the chosen ones checked. Each touch
 * counts at once (`onPick`), so there is nothing to confirm. Past a handful, a search stays over them with the title.
 */
export function AgentsTray({
  title,
  subtitle,
  agents,
  picked,
  onPick,
}: {
  title: string;
  subtitle?: string;
  agents: readonly Pick<Agent, "id" | "name" | "role">[];
  picked: readonly string[];
  /** The agent touched, and whether they are chosen from now on. */
  onPick: (agentId: string, on: boolean) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const shown = agentsMatching(agents, query);
  const search = t("rolesPage.agents.search");
  return (
    <>
      <SheetTitle
        title={title}
        subtitle={subtitle}
        {...(agents.length >= AGENT_SEARCH_FROM
          ? {
              under: (
                <SearchField value={query} onChangeText={setQuery} placeholder={search} accessibilityLabel={search} />
              ),
            }
          : {})}
      />
      {shown.length > 0 ? (
        <GroupedList>
          {shown.map((a) => {
            const on = picked.includes(a.id);
            return (
              <GroupedRow
                key={a.id}
                leading={<AgentFace agentId={a.id} size={GROUPED_ROW.lead} live={false} />}
                label={a.name}
                {...(a.role.trim() ? { sub: a.role.trim() } : {})}
                checked={on}
                many
                onPress={() => {
                  haptics.selection();
                  onPick(a.id, !on);
                }}
              />
            );
          })}
        </GroupedList>
      ) : query.trim() ? (
        <NoMatch q={query} onClear={() => setQuery("")} />
      ) : (
        <Text variant="body" tone="muted">
          {t("rolesPage.agents.none")}
        </Text>
      )}
    </>
  );
}
