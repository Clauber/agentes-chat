import { useTranslation } from "react-i18next";
import type { RowMenuItem } from "@/ui";
import { NoneHere } from "../shared/FirstUse";
import { PlaceFilters } from "../shared/PlaceFilters";
import { LIST_FILTERS, type ListFilter } from "./filter";

/**
 * The words over the home's list of conversations: which of them show (all, the ones I haven't read, the ones waiting
 * on me), each with how many it holds, and at the row's end their `menu`: reading them all (`useReadAll`) and a team's
 * ways to see them (`useHomeViews`).
 */
export function ListFilters({
  value,
  onChange,
  counts,
  menu,
}: {
  value: ListFilter;
  onChange: (next: ListFilter) => void;
  counts?: Record<ListFilter, number> | undefined;
  menu: readonly RowMenuItem[];
}) {
  const { t } = useTranslation();
  return (
    <PlaceFilters
      label={t("mobile.chats.filter.label")}
      items={LIST_FILTERS.map((key) => ({ key, label: t(`mobile.chats.filter.${key}`), count: counts?.[key] ?? 0 }))}
      value={value}
      onChange={onChange}
      menu={{ icon: "filter", label: t("mobile.chats.view.title"), items: menu }}
    />
  );
}

/** What the list says when a filter keeps none: all is read, or nothing waits. */
export function NoneLeft({ filter }: { filter: Exclude<ListFilter, "all"> }) {
  const { t } = useTranslation();
  return <NoneHere title={t(filter === "unread" ? "mobile.chats.filter.noUnread" : "mobile.chats.filter.noWaiting")} />;
}
