import type { OrgSummary } from "@agenteschat/client";
import { billingHoldOf } from "@agenteschat/client/lib/billing";
import { can } from "@agenteschat/client/lib/permissions";
import { Platform } from "react-native";
import { planNextKey, planPriceShows, webPathOpens } from "./store-rules";

/** `store-rules.ts` on this phone. */
export const planNextHere = (org: OrgSummary | null | undefined) =>
  planNextKey(can(org, "manage_billing"), billingHoldOf(org?.standing), Platform.OS);
export const planPriceShowsHere = () => planPriceShows(Platform.OS);
export const webPathOpensHere = (path: string) => webPathOpens(path, Platform.OS);
