import { router } from "@/ui/navigation";
import type { AppHref } from "../links/logic";

/** Closes the sheets and screens over the tabs ("New" and its forms), then opens `href` (a new conversation) there. */
export function closeSheetsAndOpen(href: AppHref) {
  if (router.canDismiss()) router.dismissAll();
  setTimeout(() => router.push(href), 60);
}
