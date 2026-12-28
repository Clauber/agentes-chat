import {
  type AppNotification,
  type NotificationCounts,
  type NotificationFilter,
  useNotificationAction,
} from "@agenteschat/client";
import { canClearAll, inboxFilterKey, inboxListFilter, isHistoryFilter } from "@agenteschat/client/lib/notifications";
import { useTranslation } from "react-i18next";
import { type IconName, type RowMenuItem, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useErrorToast, useOrgId } from "../shared/hooks";
import { PlaceFilters } from "../shared/PlaceFilters";
import { ACTIVITY_FILTERS, type ActivityFilter } from "./logic";

/** The filters whose word always stands over the list. The others are in the menu at its end, and stand there while on. */
const IN_ROW: ReadonlySet<ActivityFilter> = new Set<ActivityFilter>(["all", "mentions", "done"]);

/** Each of the others' mark in the menu. */
const MARKS: Partial<Record<ActivityFilter, Pick<RowMenuItem, "icon" | "sf">>> = {
  waiting: { icon: "clock", sf: "hourglass" },
  unread: { icon: "unread" },
  requests: { icon: "shield" },
  proposals: { icon: "bulb" },
};

/**
 * The words over the inbox: all of it, who talks to you, what is done; and at the row's end the menu with the filters
 * asked for less often, today's summary, what acts on the whole list ("Mark all as read", "Clear all") and what
 * notifies you.
 */
export function InboxFilters({
  value,
  onChange,
  mentions,
  counts,
  loaded,
  busy,
  summary,
}: {
  value: ActivityFilter;
  onChange: (next: ActivityFilter) => void;
  /** How many times somebody talks to you that you haven't read. */
  mentions: number;
  /** The list under them: how many each filter holds, as the server counts, and what came of it so far. */
  counts: NotificationCounts | undefined;
  loaded: readonly AppNotification[];
  /** "Clear all" or its undo is under way. */
  busy: boolean;
  /** Today in a few lines; none with nothing to sum up. */
  summary: { line: string; onPress: () => void } | null;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { mutateAsync: act } = useNotificationAction(orgId);
  const refused = useErrorToast();
  const list = inboxListFilter(value);
  const clear = useClearAll(list);
  const lists = !isHistoryFilter(value);
  const item = (icon: IconName, label: string, onPress: () => void, more: Partial<RowMenuItem>): RowMenuItem => ({
    icon,
    label,
    onPress,
    ...more,
  });
  const others = ACTIVITY_FILTERS.filter((filter) => !IN_ROW.has(filter)).map((filter) =>
    // The one in effect, pressed again, gives the whole list back.
    item("filter", t(inboxFilterKey(filter)), () => onChange(filter === value ? "all" : filter), {
      ...MARKS[filter],
      checked: filter === value,
      section: "filters",
    }),
  );
  const whole = [
    ...(lists && value !== "done" && (counts?.unread ?? 0) > 0
      ? [
          item("checks", t("notifications.readAll"), () => void act({ type: "readAll", filter: list }).catch(refused), {
            sf: "envelope.open",
            section: "whole",
          }),
        ]
      : []),
    ...(lists && canClearAll(list, counts, loaded)
      ? [item("archive", t("notifications.doneAll"), clear, { disabled: busy, section: "whole" })]
      : []),
  ];
  return (
    <PlaceFilters
      label={t("notifications.filters")}
      items={ACTIVITY_FILTERS.filter((filter) => IN_ROW.has(filter)).map((key) => ({
        key,
        label: t(inboxFilterKey(key)),
        count: key === "mentions" ? mentions : 0,
      }))}
      asked={IN_ROW.has(value) ? null : { key: value, label: t(inboxFilterKey(value)) }}
      value={value}
      onChange={onChange}
      menu={{
        icon: "more",
        label: t("common.more"),
        items: [
          ...others,
          ...(summary
            ? [
                item("list", t("notifications.brief.title"), summary.onPress, {
                  sub: summary.line,
                  section: "summary",
                }),
              ]
            : []),
          ...whole,
          item("bell", t("mobile.activityNow.prefs"), () => router.push("/me/notifications"), { section: "prefs" }),
        ],
      }}
    />
  );
}

/** "Clear all", as the web's: what the list shows goes to Done but what waits on you, and a toast offers the way back. */
function useClearAll(filter: NotificationFilter) {
  const { t } = useTranslation();
  const { mutateAsync: act } = useNotificationAction(useOrgId());
  const toast = useToast();
  const refused = useErrorToast();
  return () =>
    void act({ type: "doneAll", filter }).then((res) => {
      if (!res.ids.length) return;
      toast({
        title: t("mobile.activity.doneAllToast", { count: res.ids.length }),
        action: {
          label: t("mobile.activity.undo"),
          onPress: () => void act({ type: "undoneMany", ids: res.ids }).catch(refused),
        },
      });
    }, refused);
}
