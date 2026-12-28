import { useTranslation } from "react-i18next";
import type { IconName, RowMenuItem } from "@/ui";
import { router } from "@/ui/navigation";
import { PlaceFilters } from "../shared/PlaceFilters";
import type { TeamFilter, TeamOrder } from "./team-list";

/** Each order's mark in the menu. */
const ORDER_ICON: Record<TeamOrder, IconName> = { sector: "grid", recent: "clock", name: "textTool" };

/**
 * The words over the team: all of it, who is at work (how many), who can take something new; and at the row's end the
 * menu of the list: the order it comes in, what is seen of the team elsewhere (what is under way, its org chart), to
 * pick several at once, and the archived ones, whose word stands over the list while they show.
 */
export function AgentsFilters({
  value,
  onChange,
  working,
  orders,
  order,
  onOrder,
  underWay,
  team,
  onPick,
  archived,
}: {
  value: TeamFilter;
  onChange: (next: TeamFilter) => void;
  /** How many are at work now. */
  working: number;
  /** The orders there are, and the one in effect. */
  orders: readonly TeamOrder[];
  order: TeamOrder;
  onOrder: (next: TeamOrder) => void;
  /** The server has a task manager. */
  underWay: boolean;
  /** The workspace has an Equipe to show (ADR 0148): one person's own has none. */
  team: boolean;
  /** Picks several to change at once; none where there is nobody I may change, or while it goes on. */
  onPick: (() => void) | null;
  /** There are archived ones I may bring back. */
  archived: boolean;
}) {
  const { t } = useTranslation();
  const item = (icon: IconName, label: string, section: string, onPress: () => void): RowMenuItem => ({
    icon,
    label,
    section,
    onPress,
  });
  const away = value === "archived";
  return (
    <PlaceFilters
      label={t("mobile.agents.filter.label")}
      items={[
        { key: "all" as const, label: t("mobile.agents.filter.all"), count: 0 },
        { key: "working" as const, label: t("mobile.agents.workingSection"), count: working },
        { key: "free" as const, label: t("mobile.agents.filter.free"), count: 0 },
      ]}
      asked={away ? { key: "archived", label: t("mobile.agents.filter.archived") } : null}
      value={value}
      onChange={onChange}
      menu={{
        icon: "filter",
        label: t("mobile.agents.order.title"),
        items: [
          ...orders.map((key) => ({
            ...item(ORDER_ICON[key], t(`mobile.agents.order.${key}`), "order", () => onOrder(key)),
            checked: key === order,
          })),
          ...(underWay
            ? [item("list", t("mobile.taskManager.title"), "elsewhere", () => router.push("/task-manager"))]
            : []),
          ...(team ? [item("members", t("team.title"), "elsewhere", () => router.push("/team"))] : []),
          ...(onPick ? [item("checkc", t("team.list.bulk.select"), "whole", onPick)] : []),
          ...(archived
            ? [
                {
                  // The one in effect, pressed again, gives the team back.
                  ...item("archive", t("mobile.agents.filter.archived"), "whole", () =>
                    onChange(away ? "all" : "archived"),
                  ),
                  checked: away,
                },
              ]
            : []),
        ],
      }}
    />
  );
}
