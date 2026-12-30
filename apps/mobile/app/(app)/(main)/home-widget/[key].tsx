import { type Href, Redirect, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { openWidgetNext, useWidgetScope } from "@/features/home-widgets/HomeWidgetWork";
import { type Choice, openedChoice } from "@/features/home-widgets/logic";
import { homeWidgets } from "@/features/home-widgets/store";
import { linkHref } from "@/features/links/app-links";
import { widgetHref } from "@/features/links/logic";
import { openLink } from "@/features/links/open-link";
import { openWorkspace } from "@/features/server";
import { leaveHeldScreens, somethingHeld } from "@/features/shared/hold-screen";
import { goBack } from "@/ui/navigation";

/**
 * A Home Screen placement only knows its local key, whichever workspace the app is on: the widget opens in its own.
 * Old or withdrawn links open the dashboard list. Its button (`press=button`) opens the address its card's `open`
 * button keeps, over the widget (ADR 0324 §7).
 */
export default function HomeWidgetRoute() {
  const { key, press } = useLocalSearchParams<{ key: string; press?: string }>();
  const scope = useWidgetScope();
  const choice = scope && homeWidgets ? openedChoice(homeWidgets.choices(), scope, key) : null;
  const address = press === "button" && choice && homeWidgets ? homeWidgets.pressedAddress(key) : null;
  useEffect(() => {
    if (address) openLink(address);
  }, [address]);
  if (choice && choice.place !== scope?.place) return <AtItsPlace choice={choice} />;
  const to = widgetHref(choice?.widgetId);
  if (choice && choice.orgId !== scope?.orgId) return <Redirect href={linkHref({ org: choice.orgId, to }) as Href} />;
  return <Redirect href={to} />;
}

/** A widget of another account or server: the app goes there first, asking about anything not saved here. */
function AtItsPlace({ choice }: { choice: Choice }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, as it opens.
  useEffect(() => {
    if (somethingHeld()) goBack();
    leaveHeldScreens(() => {
      openWidgetNext(choice);
      void openWorkspace(choice.place, choice.orgId);
    });
  }, []);
  return null;
}
