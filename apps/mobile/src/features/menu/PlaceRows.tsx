import { useArchivedChannels, useCalendar, useIssues, useMembers, useOverview } from "@agenteschat/client";
import { toYmd } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import type { Href } from "expo-router";
import { type ComponentType, type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { haptics, useFontScale } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { readRange } from "../calendar/logic";
import { useMeId, useNow } from "../shared/hooks";
import { MentionCount, UnreadDot } from "../shared/parts";
import { useTasksUnreadMarks, useThreadMarks } from "../shared/queries";
import { factRoom, menuPlaces, myTasks, nextToday, PLACES, type WorkRow } from "./logic";
import { EndWords, Lagged, MenuRow, PlaceIcon, type Way } from "./rows";

/**
 * The places of the workspace you are in, in their two groups (`menuPlaces`), each with the one thing it has to say now.
 * That is read from the first touch that may open the menu (`live`), by the ends alone, so a new count never draws the
 * menu again.
 */
export function PlaceRows({ x, width, lag, live, close }: Way & { lag: number; live: boolean; close: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [first = [], second = []] = menuPlaces(isPersonal(org));
  const row = (place: WorkRow, at: number) => {
    const End = ENDS[place];
    const Held = HELD[place];
    const drawn = (
      <Lagged key={place} x={x} width={width} lag={lag + at}>
        <MenuRow
          look="place"
          lead={<PlaceIcon name={PLACES[place].icon} />}
          label={t(PLACES[place].label)}
          end={live && End ? <End width={width} /> : null}
          onPress={() => {
            haptics.light();
            close();
            router.push(PLACES[place].href as Href);
          }}
        />
      </Lagged>
    );
    return Held ? (
      <Held key={place} live={live}>
        {drawn}
      </Held>
    ) : (
      drawn
    );
  };
  return (
    <View>
      {first.map(row)}
      <View style={styles.between} />
      {second.map((place, i) => row(place, first.length + i))}
    </View>
  );
}

/** The places there is nothing in for some people: each row is there once it is known to hold something. */
const HELD: Partial<Record<WorkRow, ComponentType<{ live: boolean; children: ReactNode }>>> = {
  skills: function Skills({ children }) {
    return can(useOrg().org, "read") ? children : null;
  },
  code: function Code({ live, children }) {
    return live ? <WithCode>{children}</WithCode> : null;
  },
  archived: function Archived({ live, children }) {
    return live ? <WithArchived>{children}</WithArchived> : null;
  },
};

function WithCode({ children }: { children: ReactNode }) {
  return useOverview(useOrg().orgId).data?.code ? children : null;
}

function WithArchived({ children }: { children: ReactNode }) {
  return useArchivedChannels(useOrg().orgId).data?.length ? children : null;
}

/** What a place says now, each read where it is shown: a red count is something that waits on you. */
const ENDS: Partial<Record<WorkRow, ComponentType<{ width: number }>>> = {
  issues: function Tasks() {
    const { t } = useTranslation();
    const mentions = useTasksUnreadMarks().mentions;
    const tasks = useIssues(useOrg().orgId, "", "", { poll: false }).data;
    const { today, all } = myTasks(tasks, useMeId(), toYmd(new Date()));
    if (mentions > 0) return <MentionCount count={mentions} />;
    if (today > 0) return <EndWords>{t("mobile.menu.forToday", { count: today })}</EndWords>;
    return all > 0 ? <EndWords>{t("mobile.me.issuesWithMe", { count: all })}</EndWords> : null;
  },
  threads: function Threads() {
    const { t } = useTranslation();
    const { waiting, unread } = useThreadMarks();
    if (waiting > 0)
      return <MentionCount count={waiting} said={t("notifications.summaryWaiting", { count: waiting })} />;
    return unread > 0 ? <UnreadDot said={t("shell.unreadThreads", { count: unread })} /> : null;
  },
  calendar: function Calendar({ width }) {
    const { i18n } = useTranslation();
    const now = useNow(60_000);
    const today = toYmd(new Date(now));
    // The month the calendar opens on, as it asks for it: opened from here, it has its days at once.
    // biome-ignore lint/correctness/useExhaustiveDependencies: another month only when the day changes
    const { from, to } = useMemo(() => readRange(new Date(now)), [today]);
    const range = useCalendar(useOrg().orgId, from, to).data;
    const room = factRoom(width, Math.min(useFontScale(), CHROME_MAX_SCALE));
    const next = nextToday(range, new Date(now), i18n.language || "en", room);
    return next ? <EndWords>{next}</EndWords> : null;
  },
  members: function Members() {
    const count = useMembers(useOrg().orgId).data?.length ?? 0;
    return count > 1 ? <EndWords>{String(count)}</EndWords> : null;
  },
  archived: function Archived() {
    const count = useArchivedChannels(useOrg().orgId).data?.length ?? 0;
    return count > 0 ? <EndWords>{String(count)}</EndWords> : null;
  },
};

const styles = StyleSheet.create({
  between: { height: SPACE[4] },
});
