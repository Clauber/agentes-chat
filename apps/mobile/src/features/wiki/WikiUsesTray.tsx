import type { WikiPage } from "@agenteschat/client";
import { formatInt, relativeTime } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import { GROUPED_ROW, GroupedFooter, GroupedList, GroupedRow, SheetTitle } from "@/ui";
import { router } from "@/ui/navigation";
import { agentHref } from "../agents/split";
import { AgentFace } from "../shared/Face";
import { useDirectory } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";

/** The agents that used a page this week, in a tray: how many times each, and the last one of them all. */
export function WikiUsesTray({ reads }: { reads: NonNullable<WikiPage["reads"]> }) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const sheet = useSheet();
  const { last } = reads;
  const who = last ? dir.agentById.get(last.agentId)?.name : undefined;
  return (
    <>
      <SheetTitle title={t("wiki.uses.title")} subtitle={t("wiki.uses.week", { count: reads.total })} />
      <GroupedList>
        {reads.agents.flatMap(({ agentId, count }) => {
          const agent = dir.agentById.get(agentId);
          return agent ? (
            <GroupedRow
              key={agentId}
              leading={<AgentFace agentId={agentId} size={GROUPED_ROW.lead} live={false} />}
              label={agent.name}
              value={formatInt(i18n.language, count)}
              chevron
              onPress={() => sheet.close(() => router.push(agentHref(agentId) as never))}
            />
          ) : (
            []
          );
        })}
      </GroupedList>
      {last && who ? (
        <GroupedFooter>
          {t(last.channelName ? "wiki.uses.lastIn" : "wiki.uses.last", {
            name: who,
            when: relativeTime(t, i18n.language, last.at),
            channel: last.channelName ?? "",
          })}
        </GroupedFooter>
      ) : null}
    </>
  );
}
