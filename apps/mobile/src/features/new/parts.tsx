import { router } from "@/ui/navigation";
import { columns } from "../columns/store";
import type { AppHref } from "../links/logic";

/**
 * Closes the sheets and screens over the tabs ("New" and its forms), then opens `href` (a new conversation) there. With
 * the window in columns and no sheet up, it takes the page's place as what is picked in the list does (`openBeside`).
 */
export function closeSheetsAndOpen(href: AppHref) {
  if (columns.get().kind !== "one" && columns.takes(href)) {
    columns.touched("list");
    router.push(href);
    return;
  }
  if (router.canDismiss()) router.dismissAll();
  setTimeout(() => router.push(href), 60);
}
