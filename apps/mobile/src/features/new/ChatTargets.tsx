import { writesDm } from "@agenteschat/client/lib/audience";
import { markTerms } from "@agenteschat/client/lib/search-filters";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { useOrg } from "@/providers/org";
import { GROUPED_ROW, GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { AgentFace, Face } from "../shared/Face";
import { FirstUse, NoMatch } from "../shared/FirstUse";
import { useDirectory, useMeId } from "../shared/hooks";
import { chatDirectory, mayCreate, recipientPage } from "./logic";

/**
 * Who a conversation can start with, for the words typed: "Agents" and "People", each a grouped list under its
 * header in New's own rows (the face in the rows' 36 column, the name with the words found in it, the role, a
 * chevron), or a way to clear the search when nobody matches. Used by "Chat with…"; the parent lays it
 * out in a column with a gap.
 */
export function ChatTargets({
  q,
  onAgent,
  onPerson,
  onClear,
}: {
  q: string;
  onAgent: (agentId: string) => void;
  onPerson: (userId: string) => void;
  /** Empties the search (a search that found nobody offers it). */
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const meId = useMeId();
  const { org } = useOrg();
  const typed = q.trim();
  // Only the agents my roles write to in DMs (ADR 0085 addendum of 2026-12-02).
  const dmAgents = useMemo(() => dir.agents.filter((a) => writesDm(org, a)), [dir.agents, org]);
  const find = useMemo(() => chatDirectory(dmAgents, dir.memberById.values(), meId), [dmAgents, dir.memberById, meId]);
  const found = useMemo(() => find(typed), [find, typed]);
  if (!found.agents.length && !found.people.length && !dir.loading) {
    if (typed) return <NoMatch q={typed} onClear={onClear} />;
    return (
      <FirstUse
        place="people"
        size="panel"
        acts={mayCreate(org, "invite")}
        label={t("members.inviteTitle")}
        onPress={() => router.push("/invite-people")}
      />
    );
  }
  return (
    <>
      <Recipients
        query={typed}
        title={t("mobile.find.agents")}
        rows={found.agents}
        renderRow={(a) => (
          <GroupedRow
            key={a.id}
            leading={<AgentFace agentId={a.id} size={GROUPED_ROW.lead} live={false} />}
            label={a.name}
            {...(typed ? { labelParts: markTerms(a.name, [typed]) } : {})}
            {...(a.role?.trim() ? { sub: a.role.trim() } : {})}
            chevron
            onPress={() => onAgent(a.id)}
          />
        )}
      />
      <Recipients
        query={typed}
        title={t("mobile.new.people")}
        rows={found.people}
        renderRow={(p) => (
          <GroupedRow
            key={p.userId}
            leading={<Face who={{ type: "person", id: p.userId }} size={GROUPED_ROW.lead} />}
            label={p.name}
            {...(typed ? { labelParts: markTerms(p.name, [typed]) } : {})}
            chevron
            onPress={() => onPerson(p.userId)}
          />
        )}
      />
    </>
  );
}

/** Independent limits let a person reach the other group without paging through the whole workspace. */
function Recipients<T>({
  query,
  title,
  rows,
  renderRow,
}: {
  query: string;
  title: string;
  rows: readonly T[];
  renderRow: (row: T) => ReactNode;
}) {
  const { t } = useTranslation();
  // Reset only the page limit. Keying the whole group by query remounts every matching face on each keystroke.
  const [expanded, setExpanded] = useState<{ query: string; pages: number } | null>(null);
  if (expanded && expanded.query !== query) {
    setExpanded(null);
    return null;
  }
  if (!rows.length) return null;
  const pages = expanded?.pages ?? 1;
  const { shown, remaining } = recipientPage(rows, pages);
  return (
    <View>
      <GroupedHeader>{title}</GroupedHeader>
      <GroupedList>
        {shown.map(renderRow)}
        {remaining > 0 ? (
          <GroupedRow
            label={t("mobile.activity.more")}
            value={String(remaining)}
            onPress={() => setExpanded({ query, pages: pages + 1 })}
          />
        ) : null}
      </GroupedList>
    </View>
  );
}
