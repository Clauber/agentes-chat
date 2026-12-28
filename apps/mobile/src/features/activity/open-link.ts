import { router } from "@/ui/navigation";
import { type AppHref, IMPROVEMENTS_HREF } from "../links/logic";
import { openWebPath } from "../links/open-web";

/** Opens what a notification is about. An agent's improvements are the inbox's own, in their filter. */
export function openActivityLink(href: AppHref | null, web: string | null) {
  if (href === IMPROVEMENTS_HREF) router.setParams({ filter: "proposals" });
  else if (href) router.push(href);
  else if (web) openWebPath(web);
}
