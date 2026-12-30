import type { Agent } from "@agenteschat/client";
import { editsAgent, managesAgent } from "@agenteschat/client/lib/audience";
import { useTranslation } from "react-i18next";
import { serverUrl } from "@/lib/server";
import { type HeaderAction, type HeaderMenuItem, useToast } from "@/ui";
import { useCallsAvailable } from "../../calls/queries";
import { useMyList } from "../../chats/useMyList";
import { openRightHandSettings } from "../../right-hand/SettingsScreen";
import { moreAction } from "../../settings/parts";
import { useOrgId } from "../../shared/hooks";
import { copyText, goBack } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { openAgentEdit } from "../AgentEditScreen";
import { ArchiveAgentSheet } from "../ArchiveAgentSheet";
import { openAgentMore } from "../more-link";
import { useAgentRights } from "../rights";
import { useAgentCopy } from "../useAgentCopy";
import { openAgentView } from "../view-link";

/**
 * The "…" of an agent's page: what changes them as a whole, for whoever may (their form, their look, their voice, a
 * copy of them, their Advanced, taking them out of the team), and for everyone their link and, for a person who hid them
 * from their own list, the way back there. What changes one thing of an agent stands on the page, on that thing. The
 * right hand's opens for everyone: each person has their own settings there (ADR 0137). `dress`: opens their looks, over
 * the page they show on.
 */
export function useAgentPageMenu(id: string, dress: (agent: Agent) => void): HeaderAction[] {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const toast = useToast();
  const calls = useCallsAvailable();
  const copy = useAgentCopy();
  const myList = useMyList();
  const { agent, details, decides, fields, rightHand } = useAgentRights(id);
  if (!agent) return [];
  const manages = managesAgent(agent);
  const edits = decides || editsAgent(agent);
  const items: HeaderMenuItem[] = [];
  if (rightHand)
    items.push({
      icon: "gear",
      sf: "gearshape",
      label: t("rightHand.profile.configure"),
      section: "its",
      onPress: openRightHandSettings,
    });
  else if (edits)
    items.push({ icon: "pen", sf: "pencil", label: t("agent.edit"), section: "its", onPress: () => openAgentEdit(id) });
  if (fields.has("look"))
    items.push({
      icon: "palette",
      sf: "paintpalette",
      label: t("newAgentCard.look"),
      section: "its",
      onPress: () => dress(agent),
    });
  if (details && calls)
    items.push({
      icon: "sound",
      sf: "speaker.wave.2",
      label: t("mobile.phoneCall.voice.title"),
      section: "its",
      onPress: () => openAgentView(id, "voice"),
    });
  items.push({
    icon: "link",
    sf: "link",
    label: t("contextMenu.copyLink"),
    section: "out",
    onPress: () =>
      void copyText(`${serverUrl()}/org/${orgId}/agents/${id}`, {
        confirm: () => toast({ title: t("contextMenu.linkCopied") }),
      }),
  });
  if (myList.hidden.has(id))
    items.push({
      icon: "eye",
      sf: "eye",
      label: t("contextMenu.showInList"),
      section: "out",
      onPress: () => myList.show(id),
    });
  if (copy.allowed(agent))
    items.push({
      icon: "duplicate",
      sf: "plus.square.on.square",
      label: t("rolesPage.duplicate"),
      section: "out",
      onPress: () => copy.run(agent),
    });
  if (edits && !rightHand)
    items.push({
      icon: "cog",
      sf: "slider.horizontal.3",
      label: t("agentPage.tabs.advanced"),
      section: "rest",
      onPress: () => openAgentMore(id),
    });
  if (manages && !rightHand)
    items.push({
      icon: "archive",
      sf: "archivebox",
      label: t("contextMenu.archiveAgent"),
      section: "rest",
      destructive: true,
      // An agent out of the team has no page: back to where this one was opened from.
      onPress: () =>
        sheet.open(<ArchiveAgentSheet agent={agent} onDone={() => sheet.close(() => goBack("/agents"))} />),
    });
  const more = moreAction(agent.name, items, { label: t("common.more"), cancel: t("common.cancel") });
  return more ? [more] : [];
}
