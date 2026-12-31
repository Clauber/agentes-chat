import type { TFunction } from "i18next";
import { confirmAction } from "@/ui";

/** Before a slide goes (ADR 0196 §9): it goes for everyone in the file. */
export function confirmDelete(t: TFunction, n: number, go: () => void) {
  confirmAction({
    title: t("mobile.live.slides.deleteTitle", { n }),
    text: t("mobile.live.slides.deleteText"),
    action: t("live.slides.rail.delete"),
    onConfirm: go,
  });
}
