import type { UsageOverviewPeriod } from "@agenteschat/client";
import { useApi } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import { DOCK, Dock, type HeaderAction, Segmented, useTheme } from "@/ui";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { AccountsTab, useAddsAi } from "../ai/AccountsTab";
import { AgentsAiTab, useAgentPicks } from "../ai/AgentsAiTab";
import { openConnectAi } from "../ai/NoAiCard";
import { useAiAccountsOnScreen } from "../island/island";
import { usePersonalView } from "../settings/hooks";
import { useMeId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { picksShape } from "../shared/PicksGlass";
import { SheetHostProvider } from "../shared/SheetHost";
import { type AiUsageTab, tabKeys } from "./logic";
import { MyUsageCard, PeopleList } from "./people";
import { UsageTab } from "./UsageTab";

/**
 * IA e uso, as the web's: the AIs there are (Contas), what each agent thinks with (Agentes), how much was used (Consumo)
 * and by whom (Pessoas, or one's own month), a tab each, with "Adicionar IA" in the bar over all of them. `opens`: the
 * tab its address asks for. A key's new value is asked in a sheet of this screen's.
 */
export function UsageScreen({ opens }: { opens: AiUsageTab }) {
  return (
    <SheetHostProvider>
      <AiAndUsage opens={opens} />
    </SheetHostProvider>
  );
}

function AiAndUsage({ opens }: { opens: AiUsageTab }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const { solo } = usePersonalView();
  const meId = useMeId();
  const qc = useQueryClient();
  const api = useApi();
  const seesMoney = can(org, "view_usage");
  useAiAccountsOnScreen();
  // Looking at the plans: their usage is looked up again (it comes back as `machine.updated`).
  useEffect(() => {
    void api.machines.refreshAccountUsage(orgId).catch(() => undefined);
  }, [api, orgId]);
  const [tab, setTab] = useState(opens);
  const adds = useAddsAi();
  const picks = useAgentPicks();
  // Consumo opens on every account, this month (ADR 0296), and stays as it was left while another tab shows.
  const [period, setPeriod] = useState<UsageOverviewPeriod>("month");
  const [account, setAccount] = useState<string | null>(null);
  const scroll = useRef<KeyboardAwareScrollViewRef>(null);
  const { reducedMotion } = useTheme();
  const pickAccount = useCallback(
    (key: string | null, top?: boolean) => {
      setAccount(key);
      // Picked from its row down the page, an account's view shows from its start.
      if (top) scroll.current?.scrollTo({ y: 0, animated: !reducedMotion });
    },
    [reducedMotion],
  );
  // A pull reads what the tab in view shows.
  const pull = usePullRefresh(() => {
    if (tab !== "people") void api.machines.refreshAccountUsage(orgId).catch(() => undefined);
    return Promise.allSettled(
      tabKeys(tab, orgId, meId ?? "").map((queryKey) => qc.refetchQueries({ queryKey, type: "active" })),
    );
  });
  const actions: HeaderAction[] = [
    ...(tab === "agents" && picks.free.length > 1
      ? [
          {
            icon: "checkc" as const,
            sf: "checkmark.circle" as const,
            label: t("team.list.bulk.select"),
            onPress: () => picks.set([], true),
          },
        ]
      : []),
    ...(adds
      ? [
          {
            icon: "plus" as const,
            sf: "plus" as const,
            label: t("aiFlow.title"),
            onPress: () => openConnectAi({ add: "1" }),
          },
        ]
      : []),
  ];
  const count = picks.chosen.length;
  return (
    <PaperScreen
      title={t("settings.section.usage")}
      {...(picks.picking ? {} : { actions })}
      pull={pull}
      scroll={scroll}
      // The default budget's field: iOS's number pad has no return key, and Done over it closes it. Android's has its own.
      toolbar={tab === "usage" ? "done" : false}
      dock={
        <Dock
          shape={
            picks.picking
              ? picksShape({
                  count,
                  said: t("newChannel.selected", { count }),
                  hint: t("team.list.bulk.select"),
                  act: { label: t("team.list.bulk.ai"), onPress: picks.change },
                  onClose: picks.stop,
                })
              : null
          }
        />
      }
      dockHeight={picks.picking ? DOCK.height : 0}
    >
      <View style={styles.in}>
        <Segmented
          wide="fit"
          size="page"
          value={tab}
          onChange={(key) => {
            setTab(key as AiUsageTab);
            picks.stop();
          }}
          items={[
            { key: "accounts", label: t("aiFlow.tabs.accounts") },
            { key: "agents", label: t("aiFlow.tabs.agents") },
            { key: "usage", label: t("aiFlow.tabs.usage") },
            // Alone in a personal workspace there are no people to tell apart.
            ...(!solo || opens === "people"
              ? [{ key: "people", label: t(seesMoney ? "peopleUsage.tabs.people" : "peopleUsage.tabs.mine") }]
              : []),
          ]}
        />
        {tab === "accounts" ? (
          <AccountsTab />
        ) : tab === "agents" ? (
          <AgentsAiTab picks={picks} />
        ) : tab === "usage" ? (
          <UsageTab period={period} onPeriod={setPeriod} account={account} onAccount={pickAccount} />
        ) : seesMoney ? (
          <PeopleList />
        ) : (
          <MyUsageCard />
        )}
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[2], gap: SPACE[4] },
});
