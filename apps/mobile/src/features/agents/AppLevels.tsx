import { type Agent, type AgentAccess, useQuickLevels } from "@agenteschat/client";
import type { Level } from "@agenteschat/client/lib/access-levels";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { addsConnectors } from "@agenteschat/client/lib/permissions";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { type GroupedRowProps, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { pickLevel } from "../connectors/pick-level";
import { useConnectedById } from "../settings/hooks";
import { useErrorToast, useOrgId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { AddApp } from "./AddApp";
import { type FreeApp, freeAppsOf, type UseLine, usesOf } from "./logic";

const openStore = () => router.push("/connectors/store");

/**
 * What an agent may use, for its page and its access screen: each app and built-in area at its level, one on its way to
 * the server already as asked for. Who manages it (access is their call, ADR 0085 addendum of 2026-11-17) picks a level
 * in its row, or gives it one more of the workspace's apps at its first one: saved at once, and the toast says what the
 * agent has now, with Undo. Anyone else reads the rows.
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
  const pick = async (line: UseLine, label: string) => {
    const area = "area" in line.label ? line.label.area : null;
    const next = await pickLevel(t, label, line.level === "some" ? null : line.level, line.levels, area);
    if (next && next !== line.level) save(line, next, label);
  };
  /** The picker on a row, for who may change its level. */
  const press = (line: UseLine, label: string): Pick<GroupedRowProps, "menu" | "onPress"> =>
    editable ? { menu: true, onPress: () => void pick(line, label) } : {};

  const give = (app: FreeApp) => {
    setGiven((keys) => [...keys, app.key]);
    save({ key: app.key, label: { text: app.name } }, app.first, app.name);
  };
  const free = editable ? freeAppsOf(access, quick.asked) : [];
  const store = editable && addsConnectors(org) ? openStore : null;

  return {
    lines: usesOf(access, agent?.approvalsLevel, quick.asked).lines,
    press,
    /** An app's row: its own mark, whose it is where it is one person's, its level. */
    app: (line: UseLine, label: string): GroupedRowProps => {
      const item = line.connectionId ? connected.get(line.connectionId) : undefined;
      return {
        logo: <ConnectorIcon def={item?.def ?? null} image={item?.image} label={label} size="row" />,
        label,
        ...(line.personal
          ? {
              status: t("vault.tab.personal"),
              hint: { name: t("common.about", { label }), text: t("connectors.personal.worksWhenAsked") },
            }
          : {}),
        value: t(`mobile.intentAgents.uses.level.${line.level}`),
        ...press(line, label),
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
