import type { TFunction } from "i18next";
import type { AgentCopy } from "../api/types";
import { joinNames } from "./format";

/** The most characters an agent's name takes (`AgentFields` on the server). */
const NAME_MAX = 80;

/** What a copy may go without, as the app calls each. */
const PART = {
  group: "agentPage.fields.group",
  reports_to: "team.reportsTo.label",
  mailbox: "mail.routine.mailbox",
  database: "database.name",
  computer: "agentPage.fields.machine",
  ai: "rightHand.field.ai_account",
} as const satisfies Record<AgentCopy["left"][number], string>;

/** What an agent's copy is called until its person names it: the agent's own name, marked as a copy, within a name's room. */
export function agentCopyName(t: TFunction, name: string): string {
  const room = NAME_MAX - t("rolesPage.copyName", { name: "" }).length;
  return t("rolesPage.copyName", { name: name.slice(0, room).trimEnd() });
}

/** What the copy goes without because its person may not give it, in words; null when it took everything. */
export function agentCopyLeft(t: TFunction, left: AgentCopy["left"]): string | null {
  if (left.length === 0) return null;
  return t("agentPage.duplicateLeft", {
    what: joinNames(
      left.map((part) => t(PART[part])),
      t,
    ),
  });
}
