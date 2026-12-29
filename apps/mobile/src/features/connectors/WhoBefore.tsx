import { type Agent, type ConnectorDef, useGitHubApp } from "@agenteschat/client";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SHEET_PICTURE, SheetTitle } from "@/ui";
import { useDirectory, useOrgId, useTakesPicksAndZips } from "../shared/hooks";
import { AgentChecks } from "./Access";
import { ConnectorIcon } from "./ConnectorIcon";
import type { useGallery } from "./ConnectorsScreen";
import { whoUsesValue } from "./logic";
import type { CodingTile } from "./plugins";

/**
 * Who a team app is for, chosen on its page before it is connected (ADR 0016): every agent, less the ones taken off
 * there. `giveTo`: who is left once one was, sent with the connect. Null where nobody is picked before: an app
 * that can't be connected yet or whose agents are chosen later (`needsApp`), one of the person's own, GitHub's app
 * (installed on GitHub, which carries no pick), whoever manages none of the agents and a server that takes no pick.
 */
export function useWhoBefore(
  def: ConnectorDef | CodingTile,
  { manages, personal, frozen, sheet }: ReturnType<typeof useGallery>,
  connected: boolean,
  name: string,
) {
  const { t } = useTranslation();
  const { agents } = useDirectory();
  const github = useGitHubApp(useOrgId(), def.id === "github").data;
  const taken = useTakesPicksAndZips();
  const [off, setOff] = useState<readonly string[]>([]);
  const mine = agents.filter(managesAgent);
  if ("provider" in def || def.needsApp || !def.available || def.soon || connected) return null;
  if (!taken || !manages || personal || frozen || mine.length === 0) return null;
  if (def.id === "github" && github?.installable !== false) return null;
  const using = agents.filter((a) => !off.includes(a.id));
  return {
    giveTo: off.length > 0 ? using.map((a) => a.id) : undefined,
    value: whoUsesValue(
      t,
      using.map((a) => a.name),
      agents.length,
    ),
    choose: () => sheet.open(<WhoBeforeSheet def={def} name={name} agents={mine} off={off} onChange={setOff} />),
  };
}

function WhoBeforeSheet({
  def,
  name,
  agents,
  off: given,
  onChange,
}: {
  def: ConnectorDef;
  name: string;
  agents: Agent[];
  off: readonly string[];
  onChange: (off: string[]) => void;
}) {
  const { t } = useTranslation();
  const [off, setOff] = useState(given);
  const set = async (ids: string[], on: boolean) => {
    const next = on ? off.filter((id) => !ids.includes(id)) : [...new Set([...off, ...ids])];
    setOff(next);
    onChange(next);
  };
  return (
    <>
      <SheetTitle
        leading={<ConnectorIcon def={def} label={name} size={SHEET_PICTURE} />}
        title={t("connectors.who")}
        subtitle={name}
      />
      <AgentChecks who={{ list: agents, level: (id) => (off.includes(id) ? "none" : "write"), set, busy: false }} />
    </>
  );
}
