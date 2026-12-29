import { type Agent, type AgentAccess, useAgentAccess, useApprovalRules, useQuickLevels } from "@agenteschat/client";
import { type Level, type LevelState, levelOf, resourcesOf } from "@agenteschat/client/lib/access-levels";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { addsConnectors } from "@agenteschat/client/lib/permissions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GROUPED_ROW, GroupedList, GroupedRow, type GroupedRowProps, SheetTitle, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { pickLevel } from "../connectors/pick-level";
import { useConnectedById } from "../settings/hooks";
import { useErrorToast, useOrgId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { AddApp } from "./AddApp";
import { AlwaysApprove } from "./AlwaysApprove";
import { type FreeApp, freeAppsOf, type UseLine, usesOf } from "./logic";
import { useAgentRights } from "./rights";

const openStore = () => router.push("/connectors/store");

/**
 * What an agent may use, for its page and its access screen: each app and built-in area at its level, one on its way to
 * the server already as asked for. An app's row opens it (`AppSheet`). Who manages the agent (access is their call, ADR
 * 0085 addendum of 2026-11-17) picks a level there or in a built-in area's row, or gives it one more of the workspace's
 * apps at its first one: saved at once, and the toast says what the agent has now, with Undo. Anyone else reads them.
 */
export function useAppLevels(agent: Agent | undefined, access: AgentAccess | undefined) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useErrorToast();
  const connected = useConnectedById();
  const quick = useQuickLevels(orgId, agent?.id ?? "");
  const rules = useApprovalRules(orgId, agent?.id ?? "").data ?? null;
  const [given, setGiven] = useState<readonly string[]>([]);
  const editable = Boolean(agent && managesAgent(agent));
  const name = agent?.name ?? "";

  // An app's toast says what it has now; a built-in area's says it was saved, as the web's built-in tools do (running
  // code's "Files only" is no reading). Each pick says its own end: one made while another saves too, and one made in a
  // tray that is gone by then.
  const save = (line: Pick<UseLine, "key" | "label">, next: Level, label: string) =>
    void quick.set.mutateAsync({ [line.key]: next }).then(
      ({ before }) =>
        toast({
          title:
            "area" in line.label
              ? t("agentPage.overview.builtinSaved", agentGrammar(name))
              : t(`agentPage.overview.appsNow.${next}`, { agent: name, name: label }),
          agentId: agent?.id,
          action: { label: t("agentPage.undo"), onPress: () => void quick.undo.mutateAsync(before).catch(failed) },
        }),
      failed,
    );
  type Picks = Pick<UseLine, "key" | "label" | "levels"> & { level: UseLine["level"] | LevelState };
  const pick = async (line: Picks, label: string) => {
    const area = "area" in line.label ? line.label.area : null;
    const byHand = line.level === "some" || line.level === "custom";
    const next = await pickLevel(t, label, byHand ? null : line.level, line.levels, area);
    if (next && next !== line.level) save(line, next, label);
  };
  /** The picker on a row, for who may change its level. */
  const press = (line: Picks, label: string): Pick<GroupedRowProps, "menu" | "onPress"> =>
    editable ? { menu: true, onPress: () => void pick(line, label) } : {};

  const give = (app: FreeApp) => {
    setGiven((keys) => [...keys, app.key]);
    save({ key: app.key, label: { text: app.name } }, app.first, app.name);
  };
  const free = editable ? freeAppsOf(access, quick.asked) : [];
  const store = editable && addsConnectors(org) ? openStore : null;

  return {
    lines: usesOf(access, agent?.approvalsLevel, quick.asked, rules),
    /** Levels picked and still on their way. */
    asked: quick.asked,
    press,
    /**
     * An app's row, which opens the app: its own mark, whose it is where it is one person's, what asks there or runs
     * without asking, and its level.
     */
    app: (line: UseLine, label: string): GroupedRowProps => {
      const item = line.connectionId ? connected.get(line.connectionId) : undefined;
      const said = [
        line.personal && t("vault.tab.personal"),
        line.asks > 0
          ? t("agentPage.access.asksBefore", { count: line.asks })
          : line.runs > 0 && t("agentPage.access.approves", { count: line.runs }),
      ]
        .filter(Boolean)
        .join(" · ");
      return {
        logo: <ConnectorIcon def={item?.def ?? null} image={item?.image} label={label} size="row" />,
        label,
        ...(said ? { sub: said, subLines: 0 } : {}),
        value: t(`mobile.intentAgents.uses.level.${line.level}`),
        chevron: true,
        onPress: () => agent && sheet.open(<AppSheet agentId={agent.id} resourceId={line.key} />),
      };
    },
    /** The ones given since this opened. */
    given,
    /**
     * "Add an app", for who may change levels and while there is one to give or a store to open. With none of the
     * workspace's left, the store at once: a tray with that alone would be a tap for nothing.
     */
    add: free.length > 0 ? () => sheet.open(<AddApp apps={free} give={give} store={store} />) : store,
  };
}

/**
 * One app of an agent, from its row: its level there, saved as it is picked, and what it runs there without asking.
 * Its row's `key` (`AccessResource.id`) finds it again as its level changes under the sheet.
 */
function AppSheet({ agentId, resourceId }: { agentId: string; resourceId: string }) {
  const { t } = useTranslation();
  const { agent } = useAgentRights(agentId);
  const access = useAgentAccess(useOrgId(), agentId).data;
  const connected = useConnectedById();
  const apps = useAppLevels(agent, access);
  const r = access && resourcesOf(access).find((one) => one.id === resourceId);
  if (!agent || !r) return null;
  const item = r.connectionId ? connected.get(r.connectionId) : undefined;
  const level = r.id in apps.asked ? apps.asked[r.id] : levelOf(r);
  return (
    <>
      <SheetTitle
        leading={<ConnectorIcon def={item?.def ?? null} image={item?.image} label={r.label} size={GROUPED_ROW.lead} />}
        title={r.label}
        {...(r.personal ? { subtitle: t("connectors.personal.worksWhenAsked") } : {})}
      />
      <GroupedList>
        <GroupedRow
          label={t("agentPage.fields.levels")}
          value={t(level === "custom" ? "mobile.intentAgents.uses.level.some" : `access.level.${level}`)}
          {...apps.press({ key: r.id, label: { text: r.label }, level, levels: r.levels }, r.label)}
        />
      </GroupedList>
      <AlwaysApprove agentId={agentId} resource={r} level={level} />
    </>
  );
}
