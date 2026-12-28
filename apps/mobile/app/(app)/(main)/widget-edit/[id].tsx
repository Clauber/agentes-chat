import { Redirect, useLocalSearchParams } from "expo-router";
import { WidgetEditScreen } from "@/features/dashboards/WidgetEditScreen";
import { isSafeId } from "@/features/shared/logic";

/** A widget's name, size, schedule and look (`/widget-edit/<id>`), from its page or its card's menu. */
export default function WidgetEditRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  if (!isSafeId(id)) return <Redirect href="/dashboards" />;
  return <WidgetEditScreen key={id} id={id} />;
}
