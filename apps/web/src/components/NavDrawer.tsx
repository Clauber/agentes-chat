import { badgeCount } from "@agenteschat/client/lib/unread";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { Button, CountBadge, OPEN_LAYER, PHONE_QUERY } from "@agenteschat/ui";
import { useRouterState } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { useWaitingTotal } from "@/hooks/useInboxWaiting";
import { droppedCount, useArrivals } from "./lodi-cursor/arrivals";
import { useOrg } from "./org-context";
import { MyFace, OrgMark } from "./ProfilePhoto";
import { openPalette } from "./palette";

/**
 * Breakpoints (layout.css keeps the same numbers):
 * phone ≤ 640px · compact ≤ 760px (sidebar = drawer, panels = full-screen sheets)
 * · tablet 761–1199px (sidebar = icon rail) · desktop ≥ 1200px.
 */
export { PHONE_QUERY };
export const COMPACT_QUERY = "(max-width: 760px)";
export const DESKTOP_QUERY = "(min-width: 1200px)";
/** The sidebar's id: the menu buttons control it. */
export const NAV_ID = "app-nav";

/** A CSS media query, live (false where `matchMedia` is missing). */
export function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
      const list = window.matchMedia(query);
      list.addEventListener?.("change", onChange);
      return () => list.removeEventListener?.("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches,
    () => false,
  );
}

interface RightPanel {
  open: boolean;
  toggle: () => void;
}

interface NavDrawer {
  rightPanel: RefObject<RightPanel | null>;
  /** The sidebar is a drawer (narrow screen). */
  compact: boolean;
  open: boolean;
  show: () => void;
  /** `restoreFocus`: back to the button that opened it (Esc, the scrim), not after navigating. */
  close: (options?: { restoreFocus?: boolean }) => void;
  toggle: () => void;
  /** A link followed inside the sidebar closes the drawer. */
  navProps: {
    id: string;
    "data-open": boolean;
    tabIndex: -1;
    onClick: (e: { target: EventTarget }) => void;
  };
}

const NavDrawerContext = createContext<NavDrawer | null>(null);

/** The drawer state, or null outside the workspace shell. */
export const useNavDrawer = () => useContext(NavDrawerContext);

/** The current conversation owns the right swipe target, even when its toggle lives in a menu. */
export function useSwipePanel(panel: RightPanel | null) {
  const rightPanel = useNavDrawer()?.rightPanel;
  useLayoutEffect(() => {
    if (!rightPanel || !panel) return;
    rightPanel.current = panel;
    return () => {
      if (rightPanel.current === panel) rightPanel.current = null;
    };
  }, [rightPanel, panel]);
}

/** How far a finger must move horizontally to open or close a sidebar. */
const SWIPE = 48;

/**
 * The workspace navigation on narrow screens: the sidebar slides in over the
 * page. Closes on Esc, on the scrim, on a swipe to the left and whenever the
 * page changes; the page behind is inert while it's open.
 */
export function NavDrawerProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const compact = useMediaQuery(COMPACT_QUERY);
  const [open, setOpen] = useState(false);
  const rightPanel = useRef<RightPanel | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // Where focus goes once the page behind is reachable again.
  const restore = useRef<HTMLElement | null>(null);
  const close = useCallback((options?: { restoreFocus?: boolean }) => {
    restore.current = options?.restoreFocus ? opener.current : null;
    opener.current = null;
    setOpen(false);
  }, []);
  const show = useCallback(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, []);
  const toggle = useCallback(() => (open ? close({ restoreFocus: true }) : show()), [open, close, show]);

  // A new page closes it (links, the palette, redirects).
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    setOpen(false);
    opener.current = null;
  }, [pathname]);

  // Wide again: the sidebar is back in the layout.
  useEffect(() => {
    if (!compact || !enabled) setOpen(false);
  }, [compact, enabled]);

  // One gesture per swipe. An open drawer owns the whole screen, including its scrim.
  // Leave native scrolling, text selection, horizontal strips and modal gestures alone.
  useEffect(() => {
    if (!compact || !enabled) return;
    const shell = document.getElementById(NAV_ID)?.parentElement;
    if (!shell) return;
    let start: { x: number; y: number; id: number } | null = null;
    const cancel = () => {
      start = null;
    };
    // The members sheet handles swipes inside it. Its scrim and the portaled agent sidebar need the drawer's listener.
    const blocked = () =>
      Array.from(document.querySelectorAll(OPEN_LAYER)).some((layer) => !layer.matches(".members-sheet")) ||
      window.getSelection()?.toString();
    const begin = (e: globalThis.TouchEvent) => {
      cancel();
      const point = e.touches[0];
      const target = e.target;
      if (!point || e.touches.length !== 1 || e.defaultPrevented || !(target instanceof Element) || blocked()) return;
      if (target.closest(".members-sheet")) return;
      if (!shell.contains(target) && !target.closest(".dm-side--float, .thread-panel__scrim:has(+ .dm-side--float)")) {
        return;
      }
      if (
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], video, canvas, [inert]',
        )
      )
        return;
      for (let el: Element | null = target; el && el !== shell; el = el.parentElement) {
        const style = window.getComputedStyle(el);
        if (style.touchAction === "none") return;
        if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(style.overflowX)) return;
      }
      start = { x: point.clientX, y: point.clientY, id: point.identifier };
    };
    const move = (e: globalThis.TouchEvent) => {
      const p = e.touches[0];
      if (!start || !p) return;
      const dx = p.clientX - start.x;
      const dy = Math.abs(p.clientY - start.y);
      if (e.touches.length !== 1 || e.defaultPrevented || (open && dx > 12) || (dy > 12 && dy > Math.abs(dx))) cancel();
    };
    const end = (e: globalThis.TouchEvent) => {
      const from = start;
      cancel();
      const p = e.changedTouches[0];
      if (
        pathname !== lastPath.current ||
        !from ||
        !p ||
        p.identifier !== from.id ||
        e.touches.length ||
        e.defaultPrevented ||
        blocked()
      )
        return;
      const dx = p.clientX - from.x;
      if (Math.abs(dx) < SWIPE || Math.abs(dx) <= (open ? 1 : 1.5) * Math.abs(p.clientY - from.y)) return;
      if (open) {
        if (dx < 0) close({ restoreFocus: true });
        return;
      }
      const panel = rightPanel.current;
      if (dx > 0 && !panel?.open) return show();
      if (panel && (dx > 0 || !panel.open)) panel.toggle();
    };
    document.addEventListener("touchstart", begin, { passive: true });
    document.addEventListener("touchmove", move, { passive: true });
    document.addEventListener("touchcancel", cancel);
    document.addEventListener("touchend", end, { passive: true });
    return () => {
      document.removeEventListener("touchstart", begin);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchcancel", cancel);
      document.removeEventListener("touchend", end);
    };
  }, [compact, enabled, open, show, close, pathname]);

  // Esc closes it, before the page sees the key (Esc in a channel would stop an agent). A menu or
  // dialog opened from the drawer closes first.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector(OPEN_LAYER)) return;
      e.preventDefault();
      close({ restoreFocus: true });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, close]);

  // Open: focus moves into the navigation, and (as a drawer) the page behind can't be reached.
  useEffect(() => {
    if (!open) return;
    const nav = document.getElementById(NAV_ID);
    nav?.focus({ preventScroll: true });
    const behind =
      compact && nav?.parentElement
        ? Array.from(nav.parentElement.children).filter(
            (el): el is HTMLElement =>
              el !== nav && el instanceof HTMLElement && !el.classList.contains("shell__scrim"),
          )
        : [];
    for (const el of behind) el.inert = true;
    return () => {
      for (const el of behind) el.inert = false;
      const back = restore.current;
      restore.current = null;
      if (back?.isConnected) back.focus();
    };
  }, [open, compact]);

  const value = useMemo<NavDrawer>(
    () => ({
      rightPanel,
      compact,
      open,
      show,
      close,
      toggle,
      navProps: {
        id: NAV_ID,
        "data-open": open,
        tabIndex: -1,
        onClick: (e) => {
          // Following a link closes it even when the page doesn't change (the current channel).
          if (open && e.target instanceof Element && e.target.closest("a[href]")) close();
        },
      },
    }),
    [compact, open, show, close, toggle],
  );
  return <NavDrawerContext.Provider value={value}>{children}</NavDrawerContext.Provider>;
}

/**
 * "Abrir menu": only on narrow screens (the sidebar is always there otherwise). Its count is what waits for me behind
 * it (the inbox, unread DMs and mentions) plus what Lodi's cursor dropped into the closed menu, so a phone knows when
 * to open it.
 */
export function NavToggle() {
  const { t } = useTranslation();
  const drawer = useNavDrawer();
  // What Lodi's cursor dropped into the closed menu (a new team at phone width), counted until it opens.
  const dropped = droppedCount(useArrivals().inDrawer);
  if (!drawer?.compact) return null;
  return (
    <span className="nav-toggle">
      <Button
        variant="ghost"
        iconOnly
        icon="menu"
        aria-label={t("shell.openNav")}
        aria-controls={NAV_ID}
        aria-expanded={drawer.open}
        onClick={drawer.toggle}
      />
      <NavCount dropped={dropped} />
    </span>
  );
}

/** The menu button's count: only inside the workspace's drawer, so its queries are the sidebar's, already loaded. */
function NavCount({ dropped }: { dropped: number }) {
  const { t } = useTranslation();
  const waiting = useWaitingTotal(useOrg().org.id);
  const count = waiting + dropped;
  if (count === 0) return null;
  return (
    <CountBadge
      role="img"
      aria-label={waiting > 0 ? t("shell.navWaiting", { count }) : t("lodiCursor.inMenu", { count })}
    >
      {badgeCount(count)}
    </CountBadge>
  );
}

/** Behind the open drawer: dims the page; a tap closes the drawer. */
export function NavScrim() {
  const { t } = useTranslation();
  const drawer = useNavDrawer();
  if (!drawer?.compact || !drawer.open) return null;
  return (
    <button
      type="button"
      className="shell__scrim"
      tabIndex={-1}
      data-no-tip=""
      aria-label={t("shell.closeNav")}
      onClick={() => drawer.close({ restoreFocus: true })}
    />
  );
}

/**
 * The top bar on narrow screens: menu, workspace, search. Chat pages hide it
 * (their header carries the menu button instead; see layout.css). A personal
 * workspace shows the person, as its sidebar does on top (ADR 0159).
 */
export function ShellBar() {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const drawer = useNavDrawer();
  if (!drawer?.compact) return null;
  return (
    <header className="shell__bar">
      <NavToggle />
      <span className="shell__bar-org">
        {isPersonal(org) ? <MyFace size="sm" /> : <OrgMark logo={org.logo} size={22} />}
        <span className="shell__bar-name">{isPersonal(org) ? me.user.name : org.name}</span>
      </span>
      <Button variant="ghost" iconOnly icon="search" aria-label={t("palette.jump")} onClick={openPalette} />
    </header>
  );
}
