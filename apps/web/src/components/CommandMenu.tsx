import {
  useAgentGroups,
  useAuthConfig,
  useChannels,
  useLinksShown,
  useOverview,
  useRecents,
  useSidebarItems,
  useWikiTree,
} from "@agenteschat/client";
import { AGENT_SECTIONS, AGENT_TABS, agentSectionKey } from "@agenteschat/client/lib/agent-edit";
import { groupOf } from "@agenteschat/client/lib/agent-groups";
import { ownsAgentAs } from "@agenteschat/client/lib/agent-owner";
import {
  canTalk,
  listsAgent,
  managesAgent,
  readsAgentEmail,
  startsDm,
  writesDm,
} from "@agenteschat/client/lib/audience";
import { joinable } from "@agenteschat/client/lib/channel-access";
import { setDraftFor } from "@agenteschat/client/lib/drafts";
import { listTime } from "@agenteschat/client/lib/format";
import { hitText } from "@agenteschat/client/lib/media";
import { can, makesAgents } from "@agenteschat/client/lib/permissions";
import { settingsSectionNameKey } from "@agenteschat/client/lib/personal-view";
import { recentFace, recentName, recentTarget, recentWhere } from "@agenteschat/client/lib/recents";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import type { SearchChip } from "@agenteschat/client/lib/search-filters";
import { offersCode } from "@agenteschat/client/lib/sidebar-items";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { Avatar, Button, filterPalette, Icon, Kbd, modKey, type PaletteItem } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useCalls } from "@/calls/CallProvider";
import { ActorAvatar, AgentAvatar } from "@/components/AgentAvatar";
import { useAppStore } from "@/components/app-store-context";
import { useHelpItems } from "@/components/Help";
import { useInviteDialog } from "@/components/invite/InviteDialog";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useNavDrawer } from "@/components/NavDrawer";
import { NewChannelDialog } from "@/components/NewChannelDialog";
import { goToTarget } from "@/components/NotificationOpen";
import { useNewAgent } from "@/components/new-agent/new-agent-context";
import { useOrg } from "@/components/org-context";
import { MyFace } from "@/components/ProfilePhoto";
import { SearchBox, type SearchOption } from "@/components/search/SearchBox";
import { useDirectory } from "@/hooks/useDirectory";
import { hitLink, useHeaderSearch, useHeaderSearchNow } from "@/hooks/useWorkspaceSearch";
import { RECENT_ICON } from "@/lib/recents";
import { type ThemePreference, useTheme } from "@/lib/theme";
import { SETTINGS_SECTIONS } from "@/pages/settings-sections";
import { isPaletteShortcut } from "./palette";
import "./search/search.css";

/** The places ⌘K opens on, before everything else (the concept's eight). */
const PALETTE_RECENTS = 8;
type DestinationKind = "recent" | "person" | "agent" | "channel" | "page";
type LauncherItem = PaletteItem & { kind: DestinationKind | "command" };
interface CommandCatalog {
  items: LauncherItem[];
  extra: (query: string) => LauncherItem[];
}
const DESTINATION_ORDER: Record<DestinationKind | "command", number> = {
  recent: 0,
  person: 1,
  agent: 2,
  channel: 3,
  page: 4,
  command: 5,
};

/**
 * The ⌘K palette: where I was on any device first (⌘K ↵ takes me back), then go to any channel, agent, person, page
 * or settings section,
 * change something (the theme, a new channel or agent), or ask an agent (opens
 * its DM with the text in the composer). Typing also finds each agent's own
 * options: its tabs, its settings and "Change AI model".
 */
export function CommandMenu({ focused = false }: { focused?: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const ws = useHeaderSearch();
  const now = useHeaderSearchNow();
  const drawer = useNavDrawer();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [layer, setLayer] = useState<"bar" | "sheet" | null>(null);
  const open = layer !== null;
  const setOpen = (show: boolean) => setLayer((current) => (show ? (current ?? "bar") : null));
  const catalog = useCommandCatalog(open, setCreatingChannel);
  useEffect(() => {
    now()?.setShown(open);
    return () => now()?.setShown(false);
  }, [open, now]);
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };

  useEffect(() => {
    const focus = () => {
      if (document.activeElement !== input.current) opener.current = document.activeElement as HTMLElement;
      // A thread or member sheet makes the shell inert. Keep that sheet and its draft in place under search.
      if (!drawer?.open && input.current?.closest("[inert]")) {
        setLayer("sheet");
        return;
      }
      setLayer((current) => current ?? "bar");
      if (drawer?.open && input.current) drawer.close({ restoreFocus: input.current });
      else input.current?.focus();
    };
    const onOpen = () => {
      const current = now();
      current?.setMode("search");
      current?.setChips((chips) => chips.filter((chip) => chip.op !== "in"));
      focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (isPaletteShortcut(e) || (key === "f" && e.shiftKey)) {
        e.preventDefault();
        onOpen();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("agentes:palette", onOpen);
    const current = now();
    if (current) current.field.current = { focus };
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("agentes:palette", onOpen);
      if (current) current.field.current = null;
    };
  }, [now, drawer]);

  if (!ws || (focused && !open && !creatingChannel)) return null;
  const commands = ws.mode === "commands";
  const query = ws.input;
  const list = catalog.items;
  const destinations = list.filter((item) => item.kind !== "command");
  const matched = new Set(filterPalette(commands ? list : destinations, query).map((item) => item.key));
  const selected = (commands ? list : destinations).filter(
    (item) => (commands && !query.trim()) || matched.has(item.key),
  );
  if (!commands) selected.sort((a, b) => DESTINATION_ORDER[a.kind] - DESTINATION_ORDER[b.kind]);
  const headings = {
    person: t("drive.people"),
    agent: t("palette.agents"),
    channel: t("shell.channels"),
    page: t("palette.page"),
  };
  const group = (item: LauncherItem) =>
    commands || item.kind === "recent" || item.kind === "command" ? item.group : headings[item.kind];
  const pick = (item: PaletteItem) => {
    setOpen(false);
    item.onSelect();
  };
  const suggestions: SearchOption[] = [...selected, ...(commands ? catalog.extra(query) : [])].map((item) => ({
    key: item.key,
    recent: item.kind === "recent",
    label: item.label,
    description: item.sub,
    leading: item.mark,
    group: group(item),
    pick: () => pick(item),
  }));
  if (!commands && query.trim()) {
    for (const hit of ws.hits.filter((hit) => hit.kind === "message").slice(0, 5)) {
      const place = ws.placeOf(hit.channelIds[0]);
      const link = hitLink(org.id, hit, hit.channelIds[0], ws.dmWith(hit.channelIds[0]));
      if (!link) continue;
      suggestions.push({
        key: `message:${hit.sourceId}`,
        label: hitText(t, hit),
        description: [hit.author?.name, place ? (place.dm ? place.name : `#${place.name}`) : undefined]
          .filter(Boolean)
          .join(" · "),
        leading: <Icon name="message" size={16} />,
        group: t("searchPage.kinds.message"),
        pick: () => {
          ws.remember();
          setOpen(false);
          void navigate(link);
        },
      });
    }
  }
  const submit = (value: { chips: SearchChip[]; text: string }) => {
    if (commands) {
      const item = [...selected, ...catalog.extra(query)][0];
      if (item) pick(item);
      return;
    }
    if (!value.chips.length && !value.text.trim()) {
      const last = destinations.find((item) => item.kind === "recent");
      if (last) pick(last);
      return;
    }
    ws.setChips(value.chips);
    ws.setInput(value.text);
    ws.remember(value);
    ws.commit({ ...ws.snapshot(), input: value.text, chips: value.chips });
    setOpen(false);
    void navigate({
      to: "/org/$orgId/search",
      params: { orgId: org.id },
      search: {},
      state: { workspaceSearch: { ...ws.snapshot(), input: value.text, chips: value.chips } },
    });
  };
  const toolbar = (
    <div className="workspace-search__modes">
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={!commands}
        onClick={() => {
          ws.setMode("search");
          input.current?.focus();
        }}
      >
        {t("searchPage.label")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={commands}
        onClick={() => {
          ws.setMode("commands");
          input.current?.focus();
        }}
      >
        {t("composer.commands")}
      </Button>
      {!commands && <span className="small muted">{t("searchPage.hint")}</span>}
      {!commands && ws.active && !ws.debouncing && (ws.search.isFetching || ws.search.isError) && (
        <div className="workspace-search__feedback">
          {ws.search.isFetching ? (
            <LoadingList count={2} avatar={false} />
          ) : (
            <ErrorState error={ws.search.error} onRetry={() => void ws.search.refetch()} />
          )}
        </div>
      )}
      {query.trim() &&
        !suggestions.length &&
        (commands || !ws.debouncing) &&
        !ws.search.isFetching &&
        !ws.search.isError && (
          <p className="small muted" role="status">
            {t("common.noMatch", { q: query })}
          </p>
        )}
    </div>
  );
  const bar = (
    <header
      className="workspace-search"
      data-open={open || undefined}
      onFocusCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          opener.current = e.relatedTarget instanceof HTMLElement ? e.relatedTarget : null;
      }}
    >
      <span className="workspace-search__label">{t("shell.searchWorkspace")}</span>
      <SearchBox
        className="workspace-search__box"
        autoFocus={focused || layer === "sheet"}
        inputRef={input}
        placeholder={t(commands ? "palette.placeholder" : "searchPage.placeholder")}
        chips={commands ? [] : ws.chips}
        onChipsChange={ws.setChips}
        text={query}
        onTextChange={(value) => {
          if (value.startsWith(">")) {
            ws.setMode("commands");
            ws.setInput(value.slice(1));
          } else ws.setInput(value);
        }}
        onSubmit={submit}
        onClear={ws.clear}
        directory={ws.directory}
        words={ws.words}
        recent={commands ? [] : ws.recent}
        onPickRecent={ws.pickRecent}
        onClearRecent={() => ws.saveRecent([])}
        suggestions={suggestions}
        menuOpen={open}
        onMenuOpenChange={setOpen}
        menuHeader={toolbar}
        commands={commands}
        onEscape={close}
      />
      <span className="workspace-search__keys" aria-hidden="true">
        <Kbd>{modKey()}</Kbd>
        <Kbd>K</Kbd>
      </span>
      {creatingChannel && <NewChannelDialog open onOpenChange={setCreatingChannel} />}
    </header>
  );
  return layer === "sheet" ? createPortal(bar, document.body) : bar;
}

function useCommandCatalog(open: boolean, setCreatingChannel: (open: boolean) => void): CommandCatalog {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const calls = useCalls()?.available;
  const dir = useDirectory(org.id);
  const channels = useChannels(org.id);
  const sectors = useAgentGroups(org.id).data;
  const server = useAuthConfig().data;
  // Linked accounts only for who has anything there, as in the settings list.
  const links = useLinksShown(open) === true;
  // Code only where it has anything for me, as in the sidebar (ADR 0215 §12).
  const code = offersCode(useOverview(org.id).data?.code, useSidebarItems(org.id).data);
  const navigate = useNavigate();
  const invite = useInviteDialog();
  const newAgent = useNewAgent();
  const appStore = useAppStore();
  const theme = useTheme();
  const wiki = useWikiTree(org.id, open);
  const recents = useRecents(org.id, open);
  const help = useHelpItems();

  const goTo = t("palette.goTo");
  const items = useMemo<LauncherItem[]>(() => {
    if (!open) return [];
    const orgId = org.id;
    const list: LauncherItem[] = [];
    const wereGroup = t("recents.palette");
    const now = new Date();
    for (const p of (recents.data ?? []).slice(0, PALETTE_RECENTS)) {
      const face = recentFace(p);
      const name = face ? dir.authorName(face) : "";
      list.push({
        kind: "recent",
        key: `r:${p.channelId}:${p.threadId ?? ""}`,
        group: wereGroup,
        label: recentName(p),
        sub: recentWhere(t, p),
        trail: listTime(t, i18n.language, p.at, now),
        mark: face ? <ActorAvatar actor={face} name={name} size="sm" /> : <Icon name={RECENT_ICON[p.kind]} size={16} />,
        onSelect: () => goToTarget(navigate, orgId, recentTarget(p)),
      });
    }
    for (const c of channels.data ?? []) {
      if (!c.isMember && !joinable(c)) continue;
      list.push({
        kind: "channel",
        key: `c:${c.id}`,
        group: goTo,
        label: `#${c.name}`,
        // A personal workspace calls its channels group conversations (ADR 0159).
        sub: t(modeKey(org, "palette.channel")),
        mark: <Icon name="channel" size={16} />,
        onSelect: () => void navigate({ to: "/org/$orgId/c/$channelId", params: { orgId, channelId: c.id } }),
      });
    }
    // An agent goes to its DM: only one whose DM opens for me to write (`startsDm`, ADR 0085 addendum of 2026-11-17).
    // One I only edit is among its own options below, on its page.
    for (const a of dir.agents) {
      if (!startsDm(org, a)) continue;
      list.push({
        kind: "agent",
        key: `a:${a.id}`,
        group: goTo,
        label: a.name,
        // Its department is among its words: typing one finds its agents.
        sub: [a.role ? t("palette.agentRole", { role: a.role }) : t("palette.agent"), groupOf(sectors, a.id)?.name]
          .filter(Boolean)
          .join(" · "),
        keywords: a.handle,
        mark: <AgentAvatar agentId={a.id} size="sm" name={a.name} />,
        onSelect: () => void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId, agentId: a.id } }),
      });
    }
    for (const m of dir.members) {
      if (m.userId === me.user.id) continue;
      list.push({
        kind: "person",
        key: `p:${m.userId}`,
        group: goTo,
        label: m.name,
        sub: t("palette.person"),
        keywords: `${m.handle} ${m.email}`,
        mark: <Avatar size="sm" name={m.name} imageUrl={m.image} />,
        onSelect: () => void navigate({ to: "/org/$orgId/dm/person/$userId", params: { orgId, userId: m.userId } }),
      });
    }
    const pages = [
      { key: "home", to: "/org/$orgId/home", icon: "home", label: t("shell.home") },
      { key: "dashboards", to: "/org/$orgId/dashboards", icon: "chart", label: t("dashboards.title") },
      { key: "waiting", to: "/org/$orgId/notifications", icon: "inbox", label: t("shell.waiting") },
      { key: "unreads", to: "/org/$orgId/unreads", icon: "unreads", label: t("unreads.title") },
      { key: "threads", to: "/org/$orgId/threads", icon: "thread", label: t("shell.threads") },
      { key: "issues", to: "/org/$orgId/issues", icon: "issues", label: t("shell.issues") },
      { key: "routines", to: "/org/$orgId/routines", icon: "routines", label: t("shell.routines") },
      {
        key: "task-manager",
        to: "/org/$orgId/task-manager",
        icon: "stageProgress",
        label: t("taskManager.title"),
      },
      { key: "code", to: "/org/$orgId/code", icon: "code", label: t("shell.code") },
      { key: "calendar", to: "/org/$orgId/calendar", icon: "calendar", label: t("shell.calendar") },
      { key: "wiki", to: "/org/$orgId/wiki", icon: "book", label: t("shell.wiki") },
      { key: "drive", to: "/org/$orgId/drive", icon: "drive", label: t("shell.drive") },
      { key: "team", to: "/org/$orgId/team", icon: "agent", label: t("shell.team") },
      // Skills is a page of its own (ADR 0020, amendment of 2026-11-25), no longer a settings section to find here.
      { key: "skills", to: "/org/$orgId/skills", icon: "bolt", label: t("shell.skills") },
      {
        key: "members",
        to: "/org/$orgId/members",
        icon: "members",
        label: t("settings.section.membersPersonal"),
      },
      { key: "search", to: "/org/$orgId/search", icon: "search", label: t("shell.searchWorkspace") },
    ] as const;
    for (const p of pages) {
      if (p.key === "code" && !code) continue;
      list.push({
        kind: "page",
        key: `g:${p.key}`,
        group: goTo,
        label: p.label,
        sub: t("palette.page"),
        mark: <Icon name={p.icon} size={16} />,
        // Every page here takes only the org id.
        onSelect: () =>
          p.key === "search"
            ? window.dispatchEvent(new Event("agentes:palette"))
            : void navigate({ to: p.to as "/org/$orgId/issues", params: { orgId } }),
      });
    }
    for (const p of wiki.data ?? []) {
      list.push({
        kind: "page",
        key: `w:${p.slug}`,
        group: goTo,
        label: p.title,
        sub: p.folder ? `${t("palette.wikiPage")} · ${p.folder}` : t("palette.wikiPage"),
        keywords: p.tags.join(" "),
        mark: <Icon name="book" size={16} />,
        onSelect: () => void navigate({ to: "/org/$orgId/wiki/$slug", params: { orgId, slug: p.slug } }),
      });
    }
    if (can(org, "edit_wiki"))
      list.push({
        kind: "command",
        key: "w:new",
        group: goTo,
        label: t("palette.wikiNew"),
        sub: t("shell.wiki"),
        keywords: t("palette.newWikiKeywords"),
        mark: <Icon name="plus" size={16} />,
        onSelect: () => void navigate({ to: "/org/$orgId/wiki", params: { orgId }, search: { new: "" } }),
      });
    // Before the agents' options: a section's name an agent's tab shares ("Aplicativos") finds the section first.
    const settingsGroup = t("palette.settingsGroup");
    for (const s of SETTINGS_SECTIONS) {
      if (!s.allowed(org, server) || (s.id === "links" && !links)) continue;
      // Every section, by the name its settings list shows (a personal workspace's About you, ADR 0159), found by its
      // usual name too, and by what it holds ("time zone", "key").
      const label = t(settingsSectionNameKey(org, s.id));
      const usual = t(`settings.section.${s.id}`);
      list.push({
        kind: "command",
        key: `s:${s.id}`,
        group: settingsGroup,
        label,
        keywords: [
          s.id,
          label === usual ? "" : usual,
          t("palette.settingsKeywords"),
          t(`settings.sectionText.${s.id}`, { defaultValue: "" }),
          s.id === "usage" ? t("palette.keysKeywords") : "",
          s.id === "account" ? t("palette.accountKeywords") : "",
          s.id === "vault" ? t("palette.vaultKeywords") : "",
          s.id === "links" ? t("meetingGoogle.none") : "",
          s.id === "devices" || s.id === "apps" ? t("palette.extensionKeywords") : "",
        ].join(" "),
        mark: s.id === "account" ? <MyFace size="xs" /> : <Icon name={s.icon} size={16} />,
        onSelect: () => void navigate({ to: "/org/$orgId/settings/$section", params: { orgId, section: s.id } }),
      });
    }
    // The theme, changed right here (the one not in use now).
    const themes: [ThemePreference, string][] = [
      ["system", t("shell.themeSystem")],
      ["light", t("shell.themeLight")],
      ["dark", t("shell.themeDark")],
    ];
    for (const [value, name] of themes) {
      if (value === theme.preference) continue;
      list.push({
        kind: "command",
        key: `th:${value}`,
        group: settingsGroup,
        label: t("palette.themeOption", { theme: name }),
        keywords: [t("palette.themeKeywords"), t("palette.settingsKeywords")].join(" "),
        mark: <Icon name="bulb" size={16} />,
        onSelect: () => theme.setPreference(value),
      });
    }
    // Each agent's own options, only for a typed query ("ada model", "instructions").
    const agentsGroup = t("palette.agents");
    // "advanced" is an older address, not a place to name.
    const tabs = AGENT_TABS.filter((tab) => tab !== "advanced");
    // The roles I hold: an agent one of them answers for is mine too (ADR 0085, addendum of 2026-11-21).
    const myRoleIds = dir.members.find((m) => m.userId === me.user.id)?.roleIds ?? [];
    for (const a of dir.agents) {
      if (!listsAgent(org, a)) continue;
      const mark = <AgentAvatar agentId={a.id} size="sm" name={a.name} />;
      const keywords = [a.handle, t("palette.agentKeywords")].join(" ");
      // The agent's name alone finds its conversation; a word past it finds the rest, never a dozen "Ada ·" rows.
      const subject = `${a.name} ${a.handle}`;
      const params = { orgId, agentId: a.id };
      // Who manages the agent changes everything; its owner who thinks, its look, audience and computer (the server's
      // rules, per agent: ADR 0085 addendum of 2026-11-17).
      const manages = managesAgent(a);
      const edits = manages || ownsAgentAs(a, me.user.id, myRoleIds);
      if (edits)
        list.push({
          kind: "command",
          key: `am:${a.id}`,
          group: agentsGroup,
          label: t("palette.agentOption", { name: a.name, what: t("palette.changeModel") }),
          keywords: [keywords, t("palette.changeModelKeywords")].join(" "),
          mark,
          searchOnly: true,
          subject,
          // "Quem pensa" opens from the address (`?sec=brain`).
          onSelect: () => void navigate({ to: "/org/$orgId/agents/$agentId", params, search: { sec: "brain" } }),
        });
      for (const tab of tabs) {
        if (tab === "email" && !readsAgentEmail(a)) continue;
        list.push({
          kind: tab === "overview" ? "agent" : "command",
          key: `at:${a.id}:${tab}`,
          group: agentsGroup,
          label: t("palette.agentOption", {
            name: a.name,
            what: tab === "overview" ? t("palette.agentPage") : t(`agentPage.tabs.${tab}`),
          }),
          // Someone it can't be written to has no conversation row: the page is then what its name and its department
          // find.
          ...(tab === "overview" && !startsDm(org, a)
            ? { keywords: [keywords, groupOf(sectors, a.id)?.name].filter(Boolean).join(" ") }
            : { keywords, subject }),
          mark,
          searchOnly: true,
          onSelect: () =>
            void navigate({
              to: "/org/$orgId/agents/$agentId",
              params,
              search: { tab: tab === "overview" ? undefined : tab },
            }),
        });
      }
      if (!edits) continue;
      for (const sec of AGENT_SECTIONS) {
        // "Quem pensa" is the model item above; archiving is for who manages the agent; the right hand's page has no
        // "Quem pode editar": who manages agents edits it (ADR 0137). Its voice and camera, where calls are on.
        if (
          (sec === "calls" && !calls) ||
          sec === "brain" ||
          (sec === "danger" && !manages) ||
          (sec === "editors" && isRightHand(a))
        )
          continue;
        list.push({
          kind: "command",
          key: `as:${a.id}:${sec}`,
          group: agentsGroup,
          label: t("palette.agentOption", { name: a.name, what: t(agentSectionKey(sec)) }),
          keywords,
          mark,
          searchOnly: true,
          subject,
          onSelect: () =>
            void navigate({ to: "/org/$orgId/agents/$agentId", params, search: { tab: "settings", sec } }),
        });
      }
    }
    // Things to make: a channel, an agent.
    if (can(org, "create_channels"))
      list.push({
        kind: "command",
        key: "do:channel",
        group: t("palette.actions"),
        label: t("palette.newChannel"),
        keywords: [t(modeKey(org, "palette.channel")), t("palette.createKeywords")].join(" "),
        mark: <Icon name="plus" size={16} />,
        onSelect: () => setCreatingChannel(true),
      });
    if (makesAgents(org))
      list.push({
        kind: "command",
        key: "do:agent",
        group: t("palette.actions"),
        label: t("shell.createAgent"),
        keywords: [t("palette.agent"), t("palette.createKeywords")].join(" "),
        mark: <Icon name="plus" size={16} />,
        // One dialog for every way in (ADR 0164); outside the shell, the full form.
        onSelect: () =>
          newAgent ? newAgent.open() : void navigate({ to: "/org/$orgId/agents/new", params: { orgId } }),
      });
    // The app store over the page (ADR 0016 addendum of 2026-12-13): an app to find and connect.
    if (appStore)
      list.push({
        kind: "command",
        key: "do:apps",
        group: t("palette.actions"),
        label: t("appStore.title"),
        keywords: t("palette.appsKeywords"),
        mark: <Icon name="apps" size={16} />,
        onSelect: () => appStore(),
      });
    // Things to do, not places: the workspace's invite dialog (ADR 0090).
    if (invite && can(org, "invite_people"))
      list.push({
        kind: "command",
        key: "do:invite",
        group: t("palette.actions"),
        label: t("shell.invite"),
        sub: t("palette.inviteSub"),
        keywords: t("palette.inviteKeywords"),
        mark: <Icon name="plus" size={16} />,
        onSelect: () => invite.open(),
      });
    // Cargos' "Criar cargo" (ADR 0085), for who manages them.
    if (can(org, "manage_roles"))
      list.push({
        kind: "command",
        key: "do:role",
        group: t("palette.actions"),
        label: t("rolesPage.create"),
        sub: t("settings.section.roles"),
        keywords: t("palette.roleKeywords"),
        mark: <Icon name="plus" size={16} />,
        onSelect: () =>
          void navigate({
            to: "/org/$orgId/settings/$section",
            params: { orgId, section: "roles" },
            search: { create: 1 },
          }),
      });
    // The Help menu's ways to reach us and the docs, found by "help", "support", "contact"…
    for (const a of help)
      list.push({
        kind: "command",
        key: `help:${a.key}`,
        group: t("help.title"),
        label: a.label,
        keywords: t("help.keywords"),
        mark: <Icon name={a.icon} size={16} />,
        searchOnly: true,
        onSelect: a.run,
      });
    return list;
  }, [
    open,
    help,
    calls,
    channels.data,
    sectors,
    recents.data,
    dir.authorName,
    wiki.data,
    dir.agents,
    dir.members,
    me.user.id,
    org,
    server,
    links,
    code,
    navigate,
    t,
    goTo,
    i18n.language,
    invite,
    newAgent,
    appStore,
    theme,
    setCreatingChannel,
  ]);

  // "Pedir a um agente": the agents I can talk to, with what was typed.
  const askable = useMemo(() => dir.agents.filter((a) => canTalk(a) && writesDm(org, a)), [dir.agents, org]);
  const extra = useCallback(
    (q: string): LauncherItem[] => {
      const text = q.trim();
      if (!text) return [];
      // "theo, resume a semana" → just Theo, whose name alone is its conversation's row; otherwise the first three.
      const named = askable.filter((a) => text.toLowerCase().startsWith(a.name.toLowerCase()));
      const targets = (named.length > 0 ? named : askable).slice(0, 3);
      return targets.flatMap((a) => {
        const body = named.length > 0 ? text.slice(a.name.length).replace(/^[\s,:]+/, "") : text;
        if (!body) return [];
        return {
          kind: "command",
          key: `ask:${a.id}`,
          group: t("palette.ask"),
          label: t("palette.askLabel", { name: a.name, text: body }),
          sub: t("palette.newConversation"),
          mark: <AgentAvatar agentId={a.id} size="sm" name={a.name} />,
          onSelect: () => {
            setDraftFor(`agent:${a.id}`, body);
            void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId: a.id } });
          },
        };
      });
    },
    [askable, navigate, org.id, t],
  );

  return { items, extra };
}
