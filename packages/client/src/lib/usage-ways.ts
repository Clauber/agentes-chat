/**
 * The ways to look at a period's use, in the order the apps offer them. Apart from `usage-parts.ts`: a page's address is
 * read on the app's first load, and that module is too heavy for it.
 */
export const USAGE_WAYS = ["agents", "departments", "models", "accounts"] as const;
export type UsageWay = (typeof USAGE_WAYS)[number];
