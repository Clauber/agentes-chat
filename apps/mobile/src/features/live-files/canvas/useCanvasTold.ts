import { boundsOf, type CanvasView } from "@agenteschat/live/canvas";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { AccessibilityActionEvent } from "react-native";
import { scheduleOnUI } from "react-native-worklets";
import { useScreenReaderOn } from "@/lib/screen-reader";
import { chosenSays, shapesOf } from "./acts";
import { brings, type PlaneCamera } from "./plane-camera";
import { nextInOrder, readingOrder } from "./reading";

/**
 * A canvas as a screen reader finds it (ADR 0339): one value, gone through thing by thing with a swipe up or down in
 * the order one reads, each brought in sight. A double tap does what a second tap does: it goes into what holds
 * together, writes in a thing or opens its file. Null while no reader is on.
 */
export function useCanvasTold({
  view,
  chosen,
  camera,
  edits,
  onChoose,
  onInto,
  onMenu,
}: {
  view: CanvasView;
  chosen: readonly string[];
  camera: PlaneCamera;
  edits: boolean;
  onChoose: (ids: readonly string[]) => void;
  onInto: (id: string) => void;
  onMenu: (ids: readonly string[]) => void;
}) {
  const { t } = useTranslation();
  const on = useScreenReaderOn();
  const order = useMemo(() => (on ? readingOrder(view) : []), [on, view]);
  if (!on) return null;
  const says = (ids: readonly string[]) => {
    const words = chosenSays(t, shapesOf(ids, view.byId), view, edits);
    return words ? [words.over, words.shown].filter(Boolean).join(", ") : "";
  };
  const step = (by: 1 | -1) => {
    const next = nextInOrder(order, chosen, by);
    const box = next && boundsOf(next, view.byId);
    if (!box) return;
    onChoose(next);
    scheduleOnUI(brings, camera, box);
  };
  const [first] = chosen;
  return {
    accessible: true,
    accessibilityRole: "adjustable",
    accessibilityLabel: t("live.kinds.canvas"),
    accessibilityValue: {
      text: chosen.length > 0 ? says(chosen) : t("live.canvas.count.items", { count: order.length }),
    },
    accessibilityActions: [
      { name: "increment" },
      { name: "decrement" },
      ...(first ? [{ name: "activate" }, { name: "menu", label: t("common.more") }] : []),
    ],
    onAccessibilityAction: ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
      if (actionName === "increment") step(1);
      else if (actionName === "decrement") step(-1);
      else if (first && actionName === "menu") onMenu(chosen);
      else if (first && actionName === "activate") onInto(first);
    },
  } as const;
}
