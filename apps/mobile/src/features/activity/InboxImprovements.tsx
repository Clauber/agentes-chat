import type { useProposals } from "@agenteschat/client";
import { proposalWhy } from "@agenteschat/client/lib/proposals";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, PAGE_X, SkeletonList, Text } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { ProposalRowsCard } from "../agents/InstructionProposalCard";
import { ChangeRequestRow } from "../right-hand/SettingsCard";
import { LoadFailed, NoneHere } from "../shared/FirstUse";
import { RetryLine } from "../shared/TeamSkyEmpty";
import { improvementHistory } from "./logic";

/** Cards shown at first and added by "Show more" (the server sends the newest 200). */
const PAGE = 20;

/** The inbox's improvements filter keeps the changes and their actions right on the cards (ADR 0219). */
export function InboxImprovements({ proposals }: { proposals: ReturnType<typeof useProposals> }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(PAGE);
  const history = useMemo(() => improvementHistory(proposals.data ?? []), [proposals.data]);
  if (proposals.isPending) return <SkeletonList rows={3} />;
  if (proposals.isError && history.length === 0)
    return <LoadFailed error={proposals.error} onRetry={() => void proposals.refetch()} size="page" />;
  if (history.length === 0)
    return <NoneHere title={t("mobile.proposals.emptyTitle")} subtitle={t("mobile.proposals.empty")} />;
  return (
    <>
      {proposals.isError ? <RetryLine onRetry={() => void proposals.refetch()} /> : null}
      <View style={styles.list}>
        {history.slice(0, shown).map((p, i, list) => {
          const why = proposalWhy(t, p);
          // A reason shared by cards in a row is said once, over the first.
          const prev = i > 0 ? list[i - 1] : undefined;
          const said = prev !== undefined && proposalWhy(t, prev) === why;
          return (
            <View key={p.id} style={styles.item}>
              {why && !said ? (
                <Text variant="subhead" tone="muted">
                  {why}
                </Text>
              ) : null}
              {p.target.type === "agent_settings" ? (
                <ChangeRequestRow p={p} />
              ) : (
                <ProposalRowsCard id={p.id} rows={[p]} />
              )}
            </View>
          );
        })}
        {history.length > shown ? (
          <View style={styles.more}>
            <Button
              variant="secondary"
              size="sm"
              centered
              label={t("mobile.proposals.more")}
              onPress={() => setShown((n) => n + PAGE)}
            />
          </View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // Its first card stands as far from the words over the list as a row's face does.
  list: { gap: SPACE[6], paddingTop: SPACE[3], paddingHorizontal: PAGE_X },
  item: { gap: SPACE[2] },
  more: { alignItems: "center" },
});
