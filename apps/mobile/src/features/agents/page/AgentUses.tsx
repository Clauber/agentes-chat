import { useAgentAccess } from "@agenteschat/client";
import { accessParts, inUse } from "@agenteschat/client/lib/access-levels";
import { isRefused } from "@agenteschat/client/lib/errors";
import { useTranslation } from "react-i18next";
import { Button, GroupedHeader, GroupedList, GroupedRow, LogoMark, ROW_ICON, RowBones } from "@/ui";
import { useOrgId } from "../../shared/hooks";
import { mailboxRow, useAgentMailboxes } from "../AgentMailSection";
import { useAppLevels } from "../AppLevels";
import { useAgentRights } from "../rights";
import { openAgentView } from "../view-link";
import { Part } from "./Part";
import { PartFailed } from "./PartFailed";

/** How many stand here, past the ones given while the page is open. Its access screen has them all. */
const SHOWN = 5;

/**
 * What an agent may use, on its page: its apps and mailboxes, each at its level, its built-in tools in one row, and one
 * more app for who may give it one. The built-in tools one by one, and what it runs without asking, are on its access
 * screen.
 */
export function AgentUses({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { agent } = useAgentRights(agentId);
  const access = useAgentAccess(useOrgId(), agentId);
  const mailboxes = useAgentMailboxes(agentId);
  const uses = useAppLevels(agent, access.data);
  const seeAll = () => openAgentView(agentId, "access");
  const heading = t("mobile.agent.canUse");
  if (!access.data) {
    if (access.isError && isRefused(access.error)) return null;
    return (
      <Part>
        <GroupedHeader>{heading}</GroupedHeader>
        {access.isError ? (
          <PartFailed error={access.error} onRetry={() => void access.refetch()} />
        ) : (
          <GroupedList>
            <RowBones name={42} oneLine />
            <RowBones name={56} oneLine />
            <RowBones name={34} oneLine />
          </GroupedList>
        )}
      </Part>
    );
  }
  const { builtins } = accessParts(access.data);
  const all = [
    ...uses.lines.flatMap((line) =>
      "text" in line.label ? [{ key: line.key, ...uses.app(line, line.label.text) }] : [],
    ),
    ...mailboxes.filter((m) => m.has).map((m) => ({ key: `mail:${m.id}`, ...mailboxRow(m) })),
  ];
  const shown = all.filter(({ key }, i) => i < SHOWN || uses.given.includes(key));
  return (
    <Part>
      <GroupedHeader
        aside={
          shown.length < all.length ? (
            <Button variant="text" size="sm" label={t("agentPage.overview.seeAll")} onPress={seeAll} />
          ) : undefined
        }
      >
        {heading}
      </GroupedHeader>
      <GroupedList moves>
        {shown.map(({ key, ...row }) => (
          <GroupedRow key={key} {...row} />
        ))}
        {builtins.length > 0 ? (
          <GroupedRow
            key="builtins"
            logo={<LogoMark size={ROW_ICON} />}
            label={t("agentPage.access.builtin")}
            value={t("mobile.agent.toolsOn", { on: inUse(builtins).length, total: builtins.length })}
            chevron
            onPress={seeAll}
          />
        ) : null}
        {uses.add ? <GroupedRow key="add" icon="plus" label={t("connectors.add")} onPress={uses.add} /> : null}
      </GroupedList>
    </Part>
  );
}
