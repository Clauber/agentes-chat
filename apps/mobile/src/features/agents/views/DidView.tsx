import { useAgentDetail, useAgentForYou } from "@agenteschat/client";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GroupedFooter, GroupedList, GroupedRow, useRevealCount } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { LoadFailed } from "../../shared/FirstUse";
import { useNow, useOrgId, useWhen } from "../../shared/hooks";
import { agentLook, genderOf } from "../../shared/logic";
import { didLines, profileFormats } from "../logic";
import { MonthPixels } from "../MonthPixels";
import { openDid } from "../open-did";
import { PerformanceSection } from "../PerformanceSection";
import { useAgentRights } from "../rights";
import { TabPage } from "./TabPage";

/**
 * What an agent did for you, on its own screen: its month day by day in its own tones (the web's Activity tab), then
 * every line, how they do for who answers for them, and the way to their audit log for who may read one.
 */
export function DidView({ id }: { id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const when = useWhen();
  const now = useNow();
  const { agent, org, decides } = useAgentRights(id);
  const name = agent?.name ?? "";
  const detail = useAgentDetail(orgId, id);
  const forYou = useAgentForYou(orgId, id);
  const did = didLines(forYou.data?.items);
  // A screenful of rows while the screen slides in, the rest once it is in.
  const reveal = useRevealCount();
  const month = detail.data
    ? t("agentPage.activity.chartLabel", {
        count: detail.data.runsThisMonth,
        month: profileFormats(when.locale).month.format(now),
      })
    : "";
  return (
    <TabPage loading={forYou.isLoading} bones={2}>
      {detail.data && detail.data.runsThisMonth > 0 ? (
        <View style={styles.pixels}>
          <MonthPixels perDay={detail.data.runsByDay} color={agentLook(agent).color} label={month} />
          {/* What the strip is, in sight under it (a strip of pixels alone read as a picture that failed). */}
          <GroupedFooter>{month}</GroupedFooter>
        </View>
      ) : null}
      {forYou.data ? (
        <>
          <GroupedList>
            {did.slice(0, reveal).map((l) => (
              <GroupedRow
                key={l.key}
                icon={l.icon}
                label={t(`mobile.intentAgents.did.${l.title.key}`, l.title.values)}
                // One fact under each line: when. What it was is in the line itself and in its mark.
                sub={when.short(l.at)}
                {...(l.href ? { chevron: true, onPress: () => openDid(l.href) } : {})}
              />
            ))}
          </GroupedList>
          {did.length === 0 ? (
            <GroupedFooter>{t(`mobile.intentAgents.did.empty${genderOf(name)}`, { name })}</GroupedFooter>
          ) : null}
        </>
      ) : forYou.isError ? (
        // What didn't load is never "Nothing yet": what happened, and the way to ask again.
        <LoadFailed error={forYou.error} onRetry={() => void forYou.refetch()} />
      ) : null}
      <PerformanceSection orgId={orgId} agentId={id} enabled={decides} />
      {/* What they did outside the conversation too, for who may read the audit log. */}
      {can(org, "view_audit") ? (
        <View style={styles.apart}>
          <GroupedList>
            <GroupedRow
              icon="list"
              label={t("rightHand.settings.audit", agentGrammar(name))}
              labelLines={0}
              chevron
              onPress={() => router.push({ pathname: "/settings/audit", params: { agent: id } })}
            />
          </GroupedList>
        </View>
      ) : null}
    </TabPage>
  );
}

const styles = StyleSheet.create({
  pixels: { marginBottom: SPACE[4] },
  apart: { marginTop: SPACE[6] },
});
