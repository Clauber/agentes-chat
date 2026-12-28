import { type AgentDetail, useAgentDetail } from "@agenteschat/client";
import { numberFormat, upperFirst } from "@agenteschat/client/lib/format";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { GroupedHeader, Text, useTheme } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { CellCanvas } from "../../browser/TrailPixels";
import { useNow, useOrgId, useWhen } from "../../shared/hooks";
import { agentLook } from "../../shared/logic";
import { profileFormats } from "../logic";
import { monthNow } from "../month-pixels";
import { useAgentRights } from "../rights";
import { CALENDAR_CELL, calendarBox, calendarCells } from "./month";
import { Part } from "./Part";

/** An agent's month so far, at its page's end: how much it did, beside a calendar of its days. */
export function AgentMonth({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { locale } = useWhen();
  const now = useNow();
  const detail = useAgentDetail(useOrgId(), agentId).data;
  const done = detail ? detail.runsThisMonth - detail.failuresThisMonth : 0;
  if (!detail || done <= 0) return null;
  const { today } = monthNow(new Date(now));
  const month = upperFirst(profileFormats(locale).month.format(now), locale);
  const total = numberFormat(locale).format(done);
  const jobs = t("mobile.agent.monthDone", { count: done });
  const each = Math.round(done / today);
  const pace = each > 0 ? t("mobile.agent.monthPerDay", { n: each }) : null;
  return (
    <Part>
      <GroupedHeader>{month}</GroupedHeader>
      <View accessible accessibilityLabel={[`${total} ${jobs}`, pace].filter(Boolean).join(", ")} style={styles.month}>
        <View style={styles.words}>
          <Text variant="display" style={styles.total}>
            {total}
          </Text>
          <Text variant="subhead">{jobs}</Text>
          {pace ? (
            <Text variant="footnote" tone="muted">
              {pace}
            </Text>
          ) : null}
        </View>
        <Days agentId={agentId} perDay={detail.runsByDay} now={now} />
      </View>
    </Part>
  );
}

function Days({ agentId, perDay, now }: { agentId: string; perDay: AgentDetail["runsByDay"]; now: number }) {
  const { colors: c, scheme } = useTheme();
  const { color } = agentLook(useAgentRights(agentId).agent);
  const date = new Date(now);
  const { days, today } = monthNow(date);
  // The server counts the month's days in UTC.
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).getUTCDay();
  const dark = scheme === "dark";
  const cells = useMemo(
    () =>
      calendarCells({
        days,
        today,
        first,
        perDay,
        color,
        dark,
        tones: { none: c.sunken, ahead: c.raised, ink: c.ink },
      }),
    [days, today, first, perDay, color, dark, c.sunken, c.raised, c.ink],
  );
  const box = calendarBox(days, first);
  return (
    <CellCanvas runs={cells} width={box.width * CALENDAR_CELL} height={box.height * CALENDAR_CELL} cx={CALENDAR_CELL} />
  );
}

const styles = StyleSheet.create({
  month: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACE[4],
    paddingHorizontal: SPACE[1],
  },
  words: { flex: 1, minWidth: 0 },
  total: { fontVariant: ["tabular-nums"] },
});
