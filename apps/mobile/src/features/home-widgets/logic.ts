import { ApiError, noRoute, type Widget } from "@agenteschat/client";
import { base64url } from "@agenteschat/client/lib/base64url";
import { safeOpenUrl } from "@agenteschat/ui/widgets/custom";
import { sha256 } from "@noble/hashes/sha2.js";
import { movePlace, serverOf } from "@/lib/server-choice";
import { isSafeId } from "../shared/logic";
import type { HomeCard } from "./card";

/** A place is one account on a server (ADR 0183). A different person can sign in there later. */
export interface WidgetScope {
  place: string;
  userId: string;
  orgId: string;
}

export interface Choice extends WidgetScope {
  key: string;
  widgetId: string;
  dashboardId: string;
}

export function inScope(choice: WidgetScope, scope: WidgetScope | null): boolean {
  return (
    scope !== null && choice.place === scope.place && choice.userId === scope.userId && choice.orgId === scope.orgId
  );
}

export function readChoices(value: string | null): Choice[] {
  try {
    const rows = JSON.parse(value ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter(
      (r) =>
        typeof r?.place === "string" &&
        r.place &&
        isSafeId(r.userId) &&
        isSafeId(r.orgId) &&
        isSafeId(r.key) &&
        isSafeId(r.widgetId) &&
        isSafeId(r.dashboardId),
    );
  } catch {
    return [];
  }
}

/**
 * The key a choice is known by outside the app. The same widget chosen again gets the key it had, so a placement that
 * went empty shows it again. It says nothing of whose it is.
 */
export const keyOf = ({ place, userId, orgId }: WidgetScope, widgetId: string) =>
  `w-${base64url(sha256(new TextEncoder().encode([serverOf(place), userId, orgId, widgetId].join("\n"))))}`;

/** The choice behind a pressed card, in any workspace; none of whoever was signed in at this place before. */
export function openedChoice(choices: Choice[], scope: WidgetScope, key: unknown): Choice | null {
  const choice = choices.find((c) => c.key === key);
  return choice && (choice.place !== scope.place || choice.userId === scope.userId) ? choice : null;
}

/**
 * What a failed read does to its card. A session that ended hides every card of its account, a closed workspace hides
 * its own until it opens again, and a missing or forbidden widget leaves the choices too. Only our server's word
 * counts: what stands before it answers a 404 of its own while it restarts.
 */
export function onWidgetError(error: unknown): "signed-out" | "hide" | "forget" | "keep" {
  if (!(error instanceof ApiError) || error.code.startsWith("http_") || noRoute(error)) return "keep";
  if (error.status === 401) return "signed-out";
  if (error.code.startsWith("org.")) return "hide";
  return [403, 404, 410].includes(error.status) ? "forget" : "keep";
}

export interface WidgetDisplay {
  read(): string | null;
  replace(json: string): boolean;
  /** Android only. True means that the launcher took the request. The person can still decline. */
  requestPin?(key: string): boolean;
  /** Where the widget reads the person's agents by itself; null takes them away. */
  team?(json: string | null): boolean;
}

interface Storage {
  read: () => string | null;
  save: (json: string) => void;
  /** The place whose agents the widget reads: the app may open on another, signed out there. */
  team: { read: () => string | null; save: (place: string | null) => void };
  display: WidgetDisplay;
}

type Source = Pick<Widget, "id" | "dashboardId" | "draft">;
export type Change =
  | { key: string; card: HomeCard; dashboardId: string }
  | { key: string; action: "signed-out" | "hide" | "forget" };

/** A choice and the card the system shows for it, none while it is hidden. */
export interface Placed {
  choice: Choice;
  card: HomeCard | null;
}

function readCards(display: WidgetDisplay) {
  let raw: string | null = null;
  const saved = new Map<string, HomeCard>();
  try {
    raw = display.read();
    const cards: HomeCard[] = JSON.parse(raw ?? "[]");
    for (const card of cards) saved.set(card.key, card);
  } catch {
    // An unreadable file is rebuilt from authorized data only.
    saved.clear();
  }
  return { raw, saved };
}

export type HomeStore = ReturnType<typeof createHomeStore>;

/**
 * Keep the private choices and the native display separate. The latter holds the compact card of every choice whose
 * account is signed in on this phone: the person put it on their Home Screen, and the workspace, account or server the
 * app is on changes nothing there. `active`, the workspace on screen, is only where a widget is chosen or withdrawn.
 */
export function createHomeStore({ read, save, team, display }: Storage) {
  let choices = readChoices(read());
  let active: WidgetScope | null = null;
  /** The display was written since the app opened. */
  let drawn = false;
  /** The place whose agents the widget reads, null while none is known. */
  let told = team.read();
  const listeners = new Set<() => void>();

  function remember(place: string | null) {
    told = place;
    team.save(place);
  }

  function showTeam(place: string, way: { key: string; language: string } | null) {
    // A place takes away its own agents, never those of an account still signed in at another.
    if (!way && told && told !== place) return;
    try {
      if (display.team?.(way && JSON.stringify({ url: serverOf(place), ...way }))) remember(way && place);
    } catch {
      // As with the cards: it must never prevent signing out.
    }
  }

  function commit(next: Choice[], changes: Change[] = [], interactive = false): boolean {
    const updates = new Map(changes.map((change) => [change.key, change]));
    const remaining = next
      .filter((c) => {
        const change = updates.get(c.key);
        return !change || !("action" in change) || change.action !== "forget";
      })
      .map((c) => {
        const change = updates.get(c.key);
        return change && "card" in change && change.dashboardId !== c.dashboardId
          ? { ...c, dashboardId: change.dashboardId }
          : c;
      });
    // One session is behind every card of its account. Another read in the same batch may already have succeeded.
    const ended = new Set(
      next.flatMap((c) => {
        const change = updates.get(c.key);
        return change && "action" in change && change.action === "signed-out" ? [c.place] : [];
      }),
    );
    const { raw, saved } = readCards(display);
    const shown: HomeCard[] = [];
    for (const choice of remaining) {
      if (ended.has(choice.place)) continue;
      const change = updates.get(choice.key);
      const card = change ? ("card" in change ? change.card : null) : saved.get(choice.key);
      if (card?.key === choice.key) shown.push(card);
    }
    const json = JSON.stringify(shown);
    // A status event may carry the same data. Don't spend another WidgetKit reload on it, but for the first since the
    // app opened: the system may have drawn a widget empty meanwhile. A file that can't be read is left as it is.
    let written = json === (raw ?? "[]") && (drawn || raw === null);
    try {
      if (!written) written = display.replace(json);
      drawn = drawn || (written && raw !== null);
    } catch {
      // A launcher or extension failure must never prevent signing out.
    }
    // Keep the previous setting on a failed user action so the person can retry. Revocations always take effect.
    if (!written && interactive) return false;
    if (remaining.length !== choices.length || remaining.some((c, i) => choices[i] !== c)) {
      choices = remaining;
      save(JSON.stringify(choices));
      for (const listener of listeners) listener();
    }
    return written;
  }

  function placed(): Placed[] {
    const { saved } = readCards(display);
    return choices.map((choice) => ({ choice, card: saved.get(choice.key) ?? null }));
  }

  return {
    choices: () => choices,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** The workspace on screen, null while none is known. */
    activate(scope: WidgetScope | null) {
      active = scope;
      // The same local place signed in as another person. Old choices must not return after a later sign-in.
      const retained = scope ? choices.filter((c) => c.place !== scope.place || c.userId === scope.userId) : choices;
      commit(retained.length === choices.length ? choices : retained);
    },
    signOut(place: string) {
      if (active?.place === place) active = null;
      commit(choices.filter((c) => c.place !== place));
      showTeam(place, null);
    },
    /**
     * With no dashboard widget on it, the one on the Home Screen shows the person's agents, which the system reads with
     * the app closed: the key that opens them and nothing else, and the app's language. Null: this server has none.
     */
    showTeam,
    /** The server answers at another port of its name now: its choices follow, as its sessions do. */
    moved(old: string, server: string) {
      if (told) remember(movePlace(told, old, server));
      commit(
        choices.map((c) => {
          const place = movePlace(c.place, old, server);
          return place === c.place ? c : { ...c, place };
        }),
      );
    },
    choose(scope: WidgetScope, w: Source, makeCard: (key: string) => HomeCard): string | null {
      if (!inScope(scope, active) || w.draft || !isSafeId(w.id) || !isSafeId(w.dashboardId)) return null;
      const current = choices.find((c) => inScope(c, scope) && c.widgetId === w.id);
      const key = current?.key ?? keyOf(scope, w.id);
      const choice = { ...scope, key, widgetId: w.id, dashboardId: w.dashboardId };
      const ok = commit(
        [choice, ...choices.filter((c) => c !== current)],
        [{ key, card: makeCard(key), dashboardId: w.dashboardId }],
        true,
      );
      return ok ? key : null;
    },
    /**
     * Where a press on a card's button on the Home Screen goes (ADR 0324 §7): the address its `open` button opens.
     * Null: the widget opens in the app, where a change counts.
     */
    pressedAddress(key: unknown): string | null {
      const url = placed().find(({ choice }) => choice.key === key)?.card?.button?.url;
      return url ? safeOpenUrl(url) : null;
    },
    withdraw(scope: WidgetScope, key: string) {
      if (!inScope(scope, active) || !choices.some((c) => c.key === key && inScope(c, scope))) return false;
      return commit(choices, [{ key, action: "forget" }], true);
    },
    update(scope: WidgetScope, changes: Change[]) {
      const keys = new Set(choices.filter((c) => inScope(c, scope)).map((c) => c.key));
      return commit(
        choices,
        changes.filter((c) => keys.has(c.key)),
      );
    },
    placed,
    /** What was read again of the cards in `asked`: one that changed or went meanwhile is left as it is. */
    settle(asked: Placed[], changes: Change[]) {
      const now = new Map(placed().map(({ choice, card }) => [choice.key, { choice, card: JSON.stringify(card) }]));
      const same = new Set(
        asked.flatMap(({ choice, card }) => {
          const found = now.get(choice.key);
          return found && inScope(found.choice, choice) && found.card === JSON.stringify(card) ? [choice.key] : [];
        }),
      );
      return commit(
        choices,
        changes.filter((c) => same.has(c.key)),
      );
    },
    requestPin(key: string) {
      if (!choices.some((c) => c.key === key && inScope(c, active))) return false;
      try {
        return display.requestPin?.(key) ?? false;
      } catch {
        return false;
      }
    },
  };
}
