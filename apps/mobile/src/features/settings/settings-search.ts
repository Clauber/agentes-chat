import type { OrgSummary } from "@agenteschat/client";
import { settingsSectionNameKey } from "@agenteschat/client/lib/personal-view";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import type { IconName } from "@/ui";
import { SUPPORT_CHAT_ROUTE } from "../me/support-chat";
import { fold } from "../search/logic";
import {
  groupLabel,
  PERSONAL_ICON,
  personalSections,
  SECTION_SHORT,
  type SettingsEntry,
  visibleSections,
} from "./logic";

/*
 * Every setting the phone has, found by its name (the search of the workspace's settings and of the whole app): the
 * person's own, as Você lists them, and the workspace's, as its settings list them for this person (ADR 0085: what the
 * person may open, nothing more). Each with where it lives ("Você › Aparência"), the words it also answers to, and
 * where a tap goes: its screen, or the menu it changes in (the theme, which has none). Pure, so the tests run it; the
 * screens hand it the workspace and what this phone offers.
 */

/** Whose setting: the person's own (Você) or the workspace's (its settings). */
export type SettingScope = "me" | "workspace";

/** A setting that changes in a menu, with no screen of its own. */
export type SettingPick = "theme";

export interface SettingEntry {
  id: string;
  scope: SettingScope;
  icon: IconName;
  /** The i18n key of its name. */
  label: string;
  /** The i18n keys of where it lives, from the top. */
  path: readonly string[];
  /** Its screen. */
  href?: string;
  /** Or the menu it changes in. */
  pick?: SettingPick;
  /** The i18n key of the other words it answers to, comma-separated ("senha, foto"). */
  words?: string;
}

/** What decides which settings this person has here. */
export interface SettingsReach {
  org: OrgSummary | null | undefined;
  /** People other than me in a personal workspace (its People row), unknown while loading. */
  others?: number | undefined;
  /** Plan and billing is on this phone (`useBillingShown`). */
  billing?: boolean;
  /** This build carries other app icons (ADR 0179). */
  appIcon?: boolean;
  /** The server has an About page. */
  about?: boolean;
  /** The server has a support chat (Contact us) and takes feedback (Send feedback): Você's Help sheets. */
  contact?: boolean;
  feedback?: boolean;
  /** They have anything in Você's Linked accounts (`useLinksShown`). */
  links?: boolean;
  /** The server knows the choice about AI and blocks (`useTakesBlocks`): their rows in Conta. */
  takesBlocks?: boolean;
  /** The server has two-step sign-in (ADR 0352). */
  twoStep?: boolean;
  /** The server lists the person's own sign-ins (ADR 0353). */
  recentSignIns?: boolean;
}

const ME = "mobile.me.title";
const LOOKS = "mobile.me.appearance";
const ACCOUNT = "mobile.me.account.title";
const SETTINGS = "settings.title";
const ADVANCED = "settings.advanced";
const WORDS = "mobile.settingsSearch.words";
const HELP = "mobile.me.help";

/** The person's own settings, in Você's order, with the rows Você shows only here and now. */
function mine(reach: SettingsReach): SettingEntry[] {
  const org = reach.org;
  const looks = [ME, LOOKS];
  const rows: (SettingEntry | false)[] = [
    {
      id: "status",
      scope: "me",
      icon: "smile",
      label: "presence.setStatus",
      path: [ME],
      href: "/me/status",
      words: `${WORDS}.status`,
    },
    {
      id: "account",
      scope: "me",
      icon: "person",
      label: ACCOUNT,
      path: [ME],
      href: "/me/account",
      words: `${WORDS}.account`,
    },
    reach.takesBlocks === true && {
      id: "aiSharing",
      scope: "me",
      icon: "send",
      label: "mobile.aiSharing.allowed",
      path: [ME, ACCOUNT],
      href: "/me/account",
    },
    reach.twoStep === true && {
      id: "twoStep",
      scope: "me",
      icon: "lock",
      label: "twoStep.title",
      path: [ME, ACCOUNT],
      href: "/me/two-step",
    },
    reach.recentSignIns === true && {
      id: "recentSignIns",
      scope: "me",
      icon: "clock",
      label: "signIns.recent.title",
      path: [ME, ACCOUNT],
      href: "/me/sign-ins",
    },
    reach.takesBlocks === true && {
      id: "blockedPeople",
      scope: "me",
      icon: "hand",
      label: "moderation.block.list",
      path: [ME, ACCOUNT],
      href: "/me/blocked",
    },
    {
      id: "deleteAccount",
      scope: "me",
      icon: "trash",
      label: "mobile.me.deleteAccount",
      path: [ME, ACCOUNT],
      href: "/account-delete",
      words: `${WORDS}.deleteAccount`,
    },
    {
      id: "workspaces",
      scope: "me",
      icon: "home",
      label: "mobile.me.workspaces",
      path: [ME],
      href: "/me/workspaces",
      words: `${WORDS}.workspaces`,
    },
    {
      id: "notifications",
      scope: "me",
      icon: "bell",
      label: "mobile.me.notifications",
      path: [ME],
      href: "/me/notifications",
      words: `${WORDS}.notifications`,
    },
    reach.links === true && {
      id: "links",
      scope: "me",
      icon: "link",
      label: "settings.section.links",
      path: [ME],
      href: "/me/linked-accounts",
      words: "meetingGoogle.none",
    },
    !!org && {
      id: "start",
      scope: "me",
      icon: "home",
      label: "mobile.me.start",
      path: [ME],
      href: "/me/start",
      words: `${WORDS}.start`,
    },
    {
      id: "homeLayout",
      scope: "me",
      icon: "filter",
      label: "mobile.homeLayout.title",
      path: looks,
      href: "/me/home-layout",
      words: `${WORDS}.homeLayout`,
    },
    !!org && {
      id: "activity",
      scope: "me",
      icon: "eye",
      label: "mobile.me.activity",
      path: looks,
      href: "/me/activity",
      words: `${WORDS}.activity`,
    },
    !!org && {
      id: "chatLook",
      scope: "me",
      icon: "text",
      label: "settings.account.chat.title",
      path: looks,
      href: "/me/chat-look",
      words: `${WORDS}.chatLook`,
    },
    !!org && {
      id: "wallpaper",
      scope: "me",
      icon: "image",
      label: "settings.account.chat.wallpaper.title",
      path: [...looks, "settings.account.chat.title"],
      href: "/me/chat-wallpaper",
      words: `${WORDS}.wallpaper`,
    },
    !!org && {
      id: "agentStyle",
      scope: "me",
      icon: "agent",
      label: "mobile.me.agentStyle",
      path: looks,
      href: "/me/agent-style",
      words: `${WORDS}.agentStyle`,
    },
    {
      id: "sounds",
      scope: "me",
      icon: "sound",
      label: "mobile.me.sounds",
      path: [ME],
      href: "/me/sounds",
      words: `${WORDS}.sounds`,
    },
    {
      id: "appearance",
      scope: "me",
      icon: "sun",
      label: "shell.theme",
      path: [ME],
      pick: "theme",
      words: `${WORDS}.appearance`,
    },
    reach.appIcon === true && {
      id: "appIcon",
      scope: "me",
      icon: "image",
      label: "appIcon.title",
      path: looks,
      href: "/me/app-icon",
      words: `${WORDS}.appIcon`,
    },
    {
      id: "language",
      scope: "me",
      icon: "globe",
      label: "mobile.me.language",
      path: [ME],
      href: "/me/language",
      words: `${WORDS}.language`,
    },
    reach.about === true && {
      id: "about",
      scope: "me",
      icon: "info",
      label: "settings.section.about",
      path: [ME],
      href: "/me/about",
      words: `${WORDS}.about`,
    },
    reach.contact === true && {
      id: "contact",
      scope: "me",
      icon: "comment",
      label: "supportChat.open",
      path: [ME, HELP],
      href: SUPPORT_CHAT_ROUTE,
      words: `${WORDS}.contact`,
    },
    reach.feedback === true && {
      id: "feedback",
      scope: "me",
      icon: "message",
      label: "feedback.open",
      path: [ME, HELP],
      href: "/feedback",
      words: `${WORDS}.feedback`,
    },
  ];
  return rows.filter((r): r is SettingEntry => r !== false);
}

/**
 * The workspace's settings this person opens, named as its settings list them: a team's by group ("Configurações ›
 * Avançado"), a personal workspace's short list straight under Configurações and the rest under Avançado (ADR 0159 §3);
 * and, under IA e uso, the AI accounts and how much was used, each on its tab.
 */
function workspace(reach: SettingsReach): SettingEntry[] {
  const org = reach.org;
  const personal = isPersonal(org);
  const entry = (s: SettingsEntry, path: readonly string[]): SettingEntry => ({
    id: s.id,
    scope: "workspace",
    icon: (personal ? PERSONAL_ICON[s.id] : undefined) ?? s.icon,
    label: (personal ? undefined : SECTION_SHORT[s.id]) ?? settingsSectionNameKey(org, s.id),
    path,
    href: s.href,
    // IA e uso is found by its name; what people call its tabs finds the tab.
    ...(s.id === "usage" ? {} : { words: `${WORDS}.${s.id}` }),
  });
  const sections = personal
    ? (() => {
        const { main, advanced } = personalSections(org, reach.others, reach.billing);
        return [...main.map((s) => entry(s, [SETTINGS])), ...advanced.map((s) => entry(s, [SETTINGS, ADVANCED]))];
      })()
    : visibleSections(org, reach.billing).map((s) => {
        const group = groupLabel(s.group);
        return entry(s, group ? [SETTINGS, group] : [SETTINGS]);
      });
  const usage = sections.find((s) => s.id === "usage");
  if (!usage) return sections;
  const underUsage = [...usage.path, usage.label];
  return [
    ...sections,
    {
      id: "aiAccounts",
      scope: "workspace",
      icon: "brain",
      label: "mobile.ai.row",
      path: underUsage,
      href: "/ai-accounts",
      words: `${WORDS}.aiAccounts`,
    },
    {
      id: "aiUsage",
      scope: "workspace",
      icon: "chart",
      label: "aiFlow.tabs.usage",
      path: underUsage,
      href: "/usage",
      words: `${WORDS}.usage`,
    },
  ];
}

/** Every setting this person has here: their own first, then the workspace's. */
export const settingsIndex = (reach: SettingsReach): SettingEntry[] => [...mine(reach), ...workspace(reach)];

/** A setting found: its entry, its name and where it lives in the person's language. */
export interface FoundSetting {
  entry: SettingEntry;
  name: string;
  where: string[];
}

interface PreparedSetting {
  hit: FoundSetting;
  name: string;
  parts: string[];
  words: string;
  where: string;
}

/** One index per language and set of reachable settings. Rows often share the same path. */
export function prepareSettings(entries: readonly SettingEntry[], t: (key: string) => string): PreparedSetting[] {
  const labels = new Map<string, string>();
  const translate = (key: string) => {
    let label = labels.get(key);
    if (label === undefined) {
      label = t(key);
      labels.set(key, label);
    }
    return label;
  };
  return entries.map((entry) => {
    const hit = { entry, name: translate(entry.label), where: entry.path.map(translate) };
    const name = fold(hit.name);
    return {
      hit,
      name,
      parts: name.split(/[\s/-]+/),
      words: entry.words ? fold(translate(entry.words)) : "",
      where: fold(hit.where.join(" ")),
    };
  });
}

/** How well a setting answers: its name first (from its start, a word's start, inside), then its words, then where. */
function rank(term: string, { name, parts, words, where }: PreparedSetting): number | null {
  if (name.startsWith(term)) return 0;
  if (parts.some((w) => w.startsWith(term))) return 1;
  if (name.includes(term)) return 2;
  if (words.includes(term)) return 3;
  if (where.includes(term)) return 4;
  return null;
}

/**
 * The settings `q` finds, best first (each of its words must be in the name, the other words or the path, accents and
 * case aside), in the index's order within the same rank.
 */
export function findSettings(q: string, entries: readonly PreparedSetting[]): FoundSetting[] {
  const terms = fold(q).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const found: { at: number; score: number; hit: FoundSetting }[] = [];
  entries.forEach((entry, at) => {
    let score = 0;
    for (const term of terms) {
      const r = rank(term, entry);
      if (r === null) return;
      score = Math.max(score, r);
    }
    found.push({ at, score, hit: entry.hit });
  });
  return found.sort((a, b) => a.score - b.score || a.at - b.at).map((f) => f.hit);
}
