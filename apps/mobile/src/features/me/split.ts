import { createSplitStore, type SplitStore } from "../shared/split-store";

/**
 * Você in two panes (ADR 0212: the iPhone Duo's inner display, a large screen): which of its pages stands beside its
 * list, by its address, kept per workspace (`split-store.ts`). Pure but for the store, so the tests run it.
 */

/**
 * Você's own pages, each opened beside the list there: your status (from its bubble's menu), every preference a row
 * opens, About and Account (the bar's pencil too). What Aparência holds is pushed from it, and so is what isn't one of
 * them: the workspaces, the workspace's settings, its places, the AI accounts.
 */
export const ME_PAGES = [
  "/me/status",
  "/me/appearance",
  "/me/notifications",
  "/me/sounds",
  "/me/start",
  "/me/language",
  "/me/account",
  "/me/linked-accounts",
  "/me/about",
] as const;

export type MePageHref = (typeof ME_PAGES)[number];

/**
 * What stands beside the list while no page is chosen: Notifications, always listed, in either kind of workspace. Never
 * pushed when the device closes.
 */
export const ME_FALLBACK: MePageHref = "/me/notifications";

/** The page standing beside Você's list. */
export const meSplit: SplitStore<string> = createSplitStore((href: string) => href);
