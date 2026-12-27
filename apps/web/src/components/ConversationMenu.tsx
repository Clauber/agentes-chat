import { type Agent, type Member, useBlockedPeople, useSetPersonBlock, useTakesBlocks } from "@agenteschat/client";
import { Icon, Menu, MoreMenu } from "@agenteschat/ui";
import { type ReactNode, type RefObject, useState } from "react";
import { useTranslation } from "react-i18next";
import { MenuEntries } from "@/components/DesktopMenus";
import { useAgentMenu, usePersonMenu } from "@/components/entity-menus";
import { useOrg } from "@/components/org-context";
import { colorOf } from "@/components/Sky";
import { type WallpaperConversation, WallpaperDialog } from "@/components/WallpaperDialog";
import { useHeaderSearch } from "@/hooks/useWorkspaceSearch";
import type { MenuEntry } from "@/lib/context-menu";
import { lazyDialog } from "@/lib/lazy-dialog";

const BlockDialog = lazyDialog(() => import("@/components/moderation/BlockDialog").then((m) => m.BlockDialog));

/** In a DM's own header, what would only lead back to it: its DM, a mention of the one already here. */
const SELF_IN_DM = new Set(["dm", "mention"]);

/**
 * "Conversation background" for a conversation's menus (its header's ⋯ and right click), and the background
 * dialog it opens, for this conversation alone. Render `dialog` once beside the menus.
 */
export function useConversationWallpaperMenu(conversation: WallpaperConversation): {
  entry: MenuEntry;
  dialog: ReactNode;
} {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return {
    entry: {
      kind: "item",
      id: "wallpaper",
      label: t("settings.account.chat.wallpaper.menu"),
      icon: "image",
      run: () => setOpen(true),
    },
    dialog: <WallpaperDialog open={open} onOpenChange={setOpen} conversation={conversation} />,
  };
}

/** The entries as the menu opens: built then (who is working, what is unread), the name's heading left out. */
function Entries({ build }: { build: () => MenuEntry[] }) {
  return <MenuEntries entries={build().filter((e) => e.kind !== "header")} />;
}

/**
 * A conversation header's ⋯: the same list as its right click (`entity-menus.tsx`), without the name it is under,
 * built when it opens.
 */
export function ConversationMoreMenu({ build }: { build: () => MenuEntry[] }) {
  const { t } = useTranslation();
  const label = t("channel.header.more");
  return (
    <MoreMenu label={label} className="channel__icon">
      <Entries build={build} />
    </MoreMenu>
  );
}

/**
 * A channel header's name as the trigger of the same list (`children`: its # and its name), a chevron after it: a
 * press opens what a ⋯ held, and the right click on the name still does too.
 */
export function ConversationNameMenu({ build, children }: { build: () => MenuEntry[]; children: ReactNode }) {
  return (
    // Named by its trigger, the conversation's name (Radix labels the menu by it).
    <Menu
      trigger={
        <button type="button" className="channel__name-menu">
          {children}
          <Icon name="chevronDown" size={16} className="channel__name-caret" />
        </button>
      }
    >
      <Entries build={build} />
    </Menu>
  );
}

/** What a phone's header holds behind its ⋯: each button hands over how it opens, null while it has nothing to open. */
export interface HeaderOpeners {
  model: RefObject<(() => void) | null>;
  computer: RefObject<(() => void) | null>;
}

/**
 * A DM header's ⋯: the agent's or the person's own list, with "Conversation background" in it, after the header's own
 * buttons where a phone has no room for them (`header`, `side`). A person's ends in blocking them (ADR 0347).
 */
export function DmMoreMenu({
  channelId,
  name,
  agent,
  person,
  header,
  side,
}: {
  channelId: string;
  name: string;
  agent?: Agent;
  person?: Member;
  header?: HeaderOpeners | undefined;
  side?: { open: boolean; toggle: () => void } | null;
}) {
  const { t } = useTranslation();
  const search = useHeaderSearch();
  const agentEntries = useAgentMenu();
  const personEntries = usePersonMenu();
  const wallpaper = useConversationWallpaperMenu({
    channelId,
    dm: true,
    name,
    agentColor: agent ? colorOf(agent) : null,
  });
  const block = usePersonBlockMenu(person);
  const build = () => {
    const model = header?.model.current;
    const buttons: MenuEntry[] = header
      ? [
          {
            kind: "item",
            id: "search",
            label: t("searchPage.label"),
            icon: "search",
            run: () => {
              const place = search?.placeOf(channelId);
              if (!search || !place) return;
              search.setMode("search");
              search.setChips([{ op: "in", place }, ...search.chips.filter((chip) => chip.op !== "in")]);
              search.field.current?.focus();
            },
          },
          ...(model
            ? [
                {
                  kind: "item" as const,
                  id: "model",
                  label: t("brain.picker.open", { agent: name }),
                  icon: "brainAgent" as const,
                  run: model,
                },
              ]
            : []),
          ...(side
            ? [
                {
                  kind: "item" as const,
                  id: "details",
                  label: t(side.open ? "agentSide.hide" : "agentSide.show"),
                  icon: "sidebar" as const,
                  run: side.toggle,
                },
              ]
            : []),
          { kind: "separator" },
        ]
      : [];
    const entries = agent
      ? [...buttons, ...agentEntries(agent, [wallpaper.entry], header?.computer.current ?? undefined)]
      : person
        ? [...withEntry(personEntries(person), wallpaper.entry), ...block.entries]
        : [wallpaper.entry];
    return entries.filter((e) => !(e.kind === "item" && SELF_IN_DM.has(e.id)));
  };
  return (
    <>
      <ConversationMoreMenu build={build} />
      {wallpaper.dialog}
      {block.dialog}
    </>
  );
}

/** Blocking the person of a direct conversation, or undoing it: nothing for myself, nor on a server without it. */
function usePersonBlockMenu(person: Member | undefined): { entries: MenuEntry[]; dialog: ReactNode } {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const takes = useTakesBlocks();
  const blocked = useBlockedPeople(org.id);
  const block = useSetPersonBlock(org.id);
  const [asking, setAsking] = useState(false);
  if (!person || !takes || person.userId === me.user.id) return { entries: [], dialog: null };
  const { userId, name } = person;
  const undoes = blocked.has(userId);
  return {
    entries: [
      { kind: "separator" },
      {
        kind: "item",
        id: "block",
        label: t(undoes ? "moderation.block.undoName" : "moderation.block.action", { name }),
        icon: "block",
        danger: !undoes,
        run: () => (undoes ? block.mutate({ userId, on: false }) : setAsking(true)),
      },
    ],
    dialog: asking && <BlockDialog userId={userId} name={name} told onClose={() => setAsking(false)} />,
  };
}

/** `entry` at the end of a list's first group (before its first separator). */
function withEntry(entries: MenuEntry[], entry: MenuEntry): MenuEntry[] {
  const at = entries.findIndex((e) => e.kind === "separator");
  return at < 0 ? [...entries, entry] : [...entries.slice(0, at), entry, ...entries.slice(at)];
}
