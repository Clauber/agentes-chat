import {
  useChannels,
  useDms,
  useDuplicateChannel,
  useMarkChannelRead,
  useMarkChannelUnread,
  useMuteChannel,
} from "@agenteschat/client";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { managesChannel } from "@agenteschat/client/lib/permissions";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { isPersonal, modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { ArchiveAgentSheet } from "../agents/ArchiveAgentSheet";
import { openAgentDelete } from "../agents/DeleteAgentScreen";
import { useAgentCopy } from "../agents/useAgentCopy";
import { channelMembersHrefs } from "../chat/members";
import { type ConversationRow, hasUnreadMark } from "../chats/logic";
import { usePins } from "../chats/pins";
import { useMyList } from "../chats/useMyList";
import { chatHref } from "../links/logic";
import { chooseAction } from "../settings/parts";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { readAction, sectorHref } from "./logic";

/** What is done with the row comes first; these start what is about the channel itself, and what takes an agent away. */
const KINDS_START: ReadonlySet<RowAction["key"]> = new Set(["members", "archive"]);

const NO_CHANNELS: never[] = [];
const NO_DMS: never[] = [];

/** One of a row's long press actions: the menu at the finger shows `icon`, the one under a preview the SF Symbol `symbol`. */
export interface RowAction {
  key: "read" | "pin" | "mute" | "members" | "move" | "hide" | "duplicate" | "archive" | "delete";
  icon:
    | "read"
    | "unread"
    | "star"
    | "mute"
    | "sound"
    | "members"
    | "list"
    | "eye"
    | "eyeoff"
    | "duplicate"
    | "archive"
    | "trash";
  symbol:
    | "checkmark.message"
    | "message.badge"
    | "star"
    | "star.slash"
    | "speaker.slash"
    | "speaker.wave.2"
    | "person.2"
    | "folder"
    | "eye"
    | "eye.slash"
    | "plus.square.on.square"
    | "archivebox"
    | "trash";
  label: string;
  /** Red, in both menus: Apagar agente. */
  danger?: boolean;
  run: () => void;
}

/**
 * The long press of a conversation on the home (its row, or its face on the strip of Favoritos), as a menu at the
 * finger: "Marcar como lida" while unread, "Marcar como não lida" once read when someone else wrote last, as the web's right
 * click; "Adicionar aos favoritos" or "Tirar dos favoritos" (a channel, an agent's or a person's DM), a channel's
 * "Mute" or "Unmute", who is in it ("Membros": its picture holds only four), its "Mover para a seção", the person's own
 * sections (ADR 0260), "Duplicar canal" for who manages it. An agent's, never the right hand's: its section in a team,
 * "Esconder desta lista" (or back on it once hidden), a copy of them for who may make one and, for who manages them,
 * "Arquivar agente" (with Desfazer) and "Apagar agente", as the web's right click. The same actions fill iOS's own menu under the conversation's preview.
 */
export function useRowMenus() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const sheet = useSheet();
  const channels = useChannels(orgId).data ?? NO_CHANNELS;
  // Every row asks for its channel: by id, made once per list.
  const channelsById = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);
  const dms = useDms(orgId).data ?? NO_DMS;
  const dmsById = useMemo(() => new Map(dms.map((d) => [d.channelId, d])), [dms]);
  const dir = useDirectory();
  const pins = usePins();
  const myList = useMyList();
  const { org } = useOrg();
  const meId = useMeId();
  const toast = useToast();
  const failed = useErrorToast();
  const duplicate = useDuplicateChannel(orgId);
  const copy = useAgentCopy();
  const { mutateAsync: muteChannel } = useMuteChannel(orgId);
  const { mutateAsync: markRead } = useMarkChannelRead(orgId);
  const { mutateAsync: markUnread } = useMarkChannelUnread(orgId);
  // An agent's DM: Arquivar agente asks first, in its sheet (what depends on the agent and who takes it over).
  const archiveAgent = (agent: { id: string; name: string }) =>
    sheet.open(<ArchiveAgentSheet agent={agent} onDone={() => sheet.close()} />);
  // What a row pins or takes off (a channel, an agent's or a person's DM); null for one that has no pin, or a channel
  // not in the list.
  const pinOf = (r: ConversationRow) => {
    if (r.kind === "channel")
      return channelsById.has(r.channelId) ? { kind: "channels" as const, id: r.channelId } : null;
    if (r.kind === "dm")
      return { kind: r.with.type === "agent" ? ("agents" as const) : ("people" as const), id: r.with.id };
    return null;
  };
  // What a row can be marked as, by the server's own last line of it.
  const markOf = (r: ConversationRow) => {
    if (r.kind !== "channel" && r.kind !== "dm") return null;
    const last = (r.kind === "dm" ? dmsById.get(r.channelId) : channelsById.get(r.channelId))?.lastMessage;
    return readAction(hasUnreadMark(r), last, meId, r.kind === "channel" && r.muted === true);
  };
  // What a row's long press offers: add it to Favoritos or take it off, mute a channel or move it to another
  // section. What the swipe's keys do is here too, for VoiceOver: a key under a closed row is not a focus stop.
  const rowActions = (r: ConversationRow): RowAction[] => {
    const channel = r.kind === "channel" ? channelsById.get(r.channelId) : undefined;
    // Who manages the agent takes it out of the team from here, as from its page; the right hand stays.
    const agent = r.kind === "dm" && r.with.type === "agent" ? dir.agentById.get(r.with.id) : undefined;
    const mate = isRightHand(agent) ? undefined : agent;
    const leaves = mate && managesAgent(mate) ? mate : undefined;
    const pin = pinOf(r);
    if (!pin) return [];
    const pinned = pins.isPinned(pin.kind, pin.id);
    const muted = r.kind === "channel" && r.muted === true;
    const marks = markOf(r);
    const read: RowAction[] =
      marks === "read"
        ? [
            {
              key: "read",
              icon: "read",
              symbol: "checkmark.message",
              label: t("contextMenu.markRead"),
              run: () => void markRead(r.channelId).catch(failed),
            },
          ]
        : marks === "unread"
          ? [
              {
                key: "read",
                icon: "unread",
                symbol: "message.badge",
                label: t("contextMenu.markUnread"),
                run: () => void markUnread(r.channelId).catch(failed),
              },
            ]
          : [];
    return [
      ...read,
      {
        key: "pin",
        icon: "star",
        symbol: pinned ? "star.slash" : "star",
        label: pinned ? t("sidebarFavorites.remove") : t("sidebarFavorites.add"),
        run: () => pins.toggle(pin.kind, pin.id),
      },
      ...(channel
        ? [
            {
              key: "mute" as const,
              icon: muted ? ("sound" as const) : ("mute" as const),
              symbol: muted ? ("speaker.wave.2" as const) : ("speaker.slash" as const),
              label: t(muted ? "mobile.chats.swipe.unmute" : "mobile.chats.swipe.mute"),
              run: () =>
                void muteChannel({ channelId: channel.id, muted: !muted })
                  .then(() => {
                    if (muted) return;
                    toast({
                      title: t("mobile.chat.muted", { channel: channel.name }),
                      subtitle: t("contextMenu.mutedNote"),
                      icon: "mute",
                    });
                  })
                  .catch(failed),
            },
            {
              key: "members" as const,
              icon: "members" as const,
              symbol: "person.2" as const,
              label: t("members.title"),
              run: () => router.push(channelMembersHrefs.list(channel.id)),
            },
            {
              key: "move" as const,
              icon: "list" as const,
              symbol: "folder" as const,
              label: t("sidebarSections.moveTo"),
              run: () => router.push(sectorHref({ channelId: channel.id })),
            },
          ]
        : []),
      // A personal workspace has no sections (ADR 0159).
      ...(mate && !isPersonal(org)
        ? [
            {
              key: "move" as const,
              icon: "list" as const,
              symbol: "folder" as const,
              label: t("sidebarSections.moveTo"),
              run: () => router.push(sectorHref({ agentId: mate.id })),
            },
          ]
        : []),
      ...(mate && myList.hidden.has(mate.id)
        ? [
            {
              key: "hide" as const,
              icon: "eye" as const,
              symbol: "eye" as const,
              label: t("contextMenu.showInList"),
              run: () => myList.show(mate.id),
            },
          ]
        : mate && myList.hides
          ? [
              {
                key: "hide" as const,
                icon: "eyeoff" as const,
                symbol: "eye.slash" as const,
                label: t("contextMenu.hideFromList"),
                run: () => myList.hide(mate.id),
              },
            ]
          : []),
      ...(channel && managesChannel(channel, meId, org)
        ? [
            {
              key: "duplicate" as const,
              icon: "duplicate" as const,
              symbol: "plus.square.on.square" as const,
              label: t("channel.duplicate"),
              run: () =>
                duplicate.mutate(channel.id, {
                  onSuccess: ({ channel: copy, left }) => {
                    toast({
                      title: t(modeKey(org, "channel.duplicated"), { channel: copy.name }),
                      ...(left > 0 ? { subtitle: t("channel.duplicatedLeft", { count: left }) } : {}),
                    });
                    router.push(chatHref(copy.id));
                  },
                  onError: failed,
                }),
            },
          ]
        : []),
      ...(agent && copy.allowed(agent)
        ? [
            {
              key: "duplicate" as const,
              icon: "duplicate" as const,
              symbol: "plus.square.on.square" as const,
              label: t("agentPage.duplicate", { name: agent.name }),
              run: () => copy.run(agent),
            },
          ]
        : []),
      ...(leaves
        ? [
            {
              key: "archive" as const,
              icon: "archive" as const,
              symbol: "archivebox" as const,
              label: t("contextMenu.archiveAgent"),
              run: () => archiveAgent(leaves),
            },
            {
              key: "delete" as const,
              icon: "trash" as const,
              symbol: "trash" as const,
              label: t("contextMenu.deleteAgent"),
              danger: true,
              run: () => openAgentDelete(leaves.id),
            },
          ]
        : []),
    ];
  };
  const rowMenu = (r: ConversationRow) => {
    const actions = rowActions(r);
    if (actions.length === 0) return;
    const channel = r.kind === "channel" ? channelsById.get(r.channelId) : undefined;
    chooseAction(
      channel ? `#${channel.name}` : r.kind === "dm" ? dir.nameOf(r.with) : "",
      actions.map(({ key, icon, label, danger = false, run }) => ({
        icon,
        label,
        destructive: danger,
        starts: KINDS_START.has(key),
        onPress: run,
      })),
      t("common.cancel"),
    );
  };
  // One function for every render (the rows are memoized), always running the latest menu.
  const latest = useRef({ rowMenu, rowActions });
  latest.current = { rowMenu, rowActions };
  const openRowMenu = useCallback((r: ConversationRow) => latest.current.rowMenu(r), []);
  const rowActionsOf = useCallback((r: ConversationRow) => latest.current.rowActions(r), []);
  // What the swipe's keys say of a row, without making its whole menu; null: it can't be a favorite.
  const favoriteOf = (r: ConversationRow) => {
    const pin = pinOf(r);
    return pin && pins.isPinned(pin.kind, pin.id);
  };
  return { openRowMenu, rowActionsOf, favoriteOf, markOf };
}

/** Whether I may change this channel (its ⋯ sheet shows "reply in threads" then): who manages it, its creator. */
export function useMovesChannel(channelId: string) {
  const orgId = useOrgId();
  const { org } = useOrg();
  const meId = useMeId();
  const channel = useChannels(orgId).data?.find((c) => c.id === channelId);
  return channel ? managesChannel(channel, meId, org) : false;
}
