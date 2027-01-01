import type { Href, ImperativeRouter } from "expo-router";
import { landsOnRoot, stillHref } from "../links/landing";
import { leaveHeldScreens } from "../shared/hold-screen";
import { asksMore, hrefWords, opensWhole, pageAddress } from "./logic";
import { columns } from "./store";

/**
 * Something asked for in the list, with the window in columns (ADR 0212): the first is pushed on the page's side, with
 * the system's own slide, and the next one takes its place with none, as a tap on a row does in the system's own apps:
 * it comes over what is open, which goes with whatever stood over it, all in one change of the stack. What there holds
 * something not saved is asked first. The page already open stays as it is, back from whatever was opened over it. True:
 * it is open, or on its way. False on a phone, and for what the page itself opens, a sheet does, a place is or takes the
 * whole window: the router's own way.
 */
export function openBeside(router: Pick<ImperativeRouter, "push">, asked: Href): boolean {
  if (!columns.fromList()) return false;
  const href = hrefWords(asked);
  if (landsOnRoot(href) || opensWhole(href) || !columns.takes(href)) return false;
  const { page, pushed } = columns.get();
  if (!page) router.push(asked);
  else if (page.address === pageAddress(href) && !asksMore(href))
    columns.drops(pushed.filter((key) => key !== page.key));
  else
    leaveHeldScreens(() => {
      // As they are once they let go: one being saved took its time.
      const open = columns.get().pushed;
      router.push(stillHref(href) as Href);
      columns.drops(open);
    });
  return true;
}
