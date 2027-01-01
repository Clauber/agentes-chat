import { TrueSheet } from "@lodev09/react-native-true-sheet";
import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Keyboard, type ScrollViewInstance } from "react-native";
import { createTray, type Tray, TrayBody, useSheetProps, useSheetTop, useTrayEdges } from "@/ui";

/**
 * One bottom sheet per screen, a tray (ADR 0339), opened from anywhere inside it (a card in a list row, a header
 * button): `open(content)` starts a sheet, `push(content)` puts the next step in its place with a way back in the head
 * (the conversation's options to its pins, a member's options), `back()` returns to the step before, and `close()`
 * takes the sheet away, as a flick down does from any step. Keeps sheets out of list cells, where they would be clipped
 * or recycled.
 */
export interface SheetHost {
  /** A new sheet, or the open one starting over with this content. `onClose`: once, when this sheet closes. */
  open: (content: ReactNode, options?: { onClose?: () => void }) => void;
  /** The next step, in the place of the one in view (a sheet of its own when none is open). */
  push: (content: ReactNode) => void;
  /** The step before; on the first, the sheet closes. */
  back: () => void;
  /**
   * `then`, when a function: once the sheet is gone from the screen (before presenting the photo library, the camera,
   * a picker). Anything else is ignored, so `close` can be a button's or the scrim's press handler as it is.
   */
  close: (then?: unknown) => void;
  /**
   * Hears the sheet open (before it does anything, the keyboard leaving included) and close: the screen under it
   * keeps still meanwhile (a conversation freezes its list). Returns the unsubscribe.
   */
  subscribe: (listener: (open: boolean) => void) => () => void;
}

/** The sheet that is up: `turn` counts the contents it started over with. */
interface Up {
  key: string;
  tray: Tray;
  turn: number;
  content: ReactNode;
}

const SheetContext = createContext<SheetHost | null>(null);

export function SheetHostProvider({ children }: { children: ReactNode }) {
  const [up, setUp] = useState<Up | null>(null);
  const [open, setOpen] = useState(false);
  const now = useRef(up);
  const seq = useRef(0);
  const isOpen = useRef(false);
  const onClosed = useRef<(() => void) | null>(null);
  const listeners = useRef(new Set<(open: boolean) => void>());
  // What waits for the sheet to be gone from the screen.
  const afterGone = useRef<(() => void)[]>([]);
  const show = useCallback((next: Up | null) => {
    now.current = next;
    setUp(next);
  }, []);
  const flush = useCallback(() => {
    const waiting = afterGone.current;
    afterGone.current = [];
    for (const then of waiting) then();
  }, []);
  const announceClosed = useCallback(() => {
    if (!isOpen.current) return;
    isOpen.current = false;
    setOpen(false);
    for (const l of listeners.current) l(false);
    const closed = onClosed.current;
    onClosed.current = null;
    closed?.();
  }, []);
  // `then` only when a function: the scrim's press passes its event here.
  const close = useCallback(
    (then?: unknown) => {
      if (typeof then === "function") {
        if (now.current) afterGone.current.push(then as () => void);
        else then();
      }
      // `open` turning false dismisses it.
      announceClosed();
    },
    [announceClosed],
  );
  // The sheet is off the screen (closed, flicked down, or making way for another).
  const gone = useCallback(
    (key: string) => {
      if (now.current?.key !== key) return;
      const { tray } = now.current;
      show(null);
      tray.clear();
      flush();
    },
    [flush, show],
  );
  const host = useMemo<SheetHost>(() => {
    const start = (content: ReactNode, options?: { onClose?: () => void }) => {
      for (const l of listeners.current) l(true);
      onClosed.current = options?.onClose ?? null;
      const last = now.current;
      if (isOpen.current && last) {
        // The open sheet starts over: its first step shows this, and the steps over it go.
        last.tray.clear();
        show({ ...last, turn: last.turn + 1, content });
      } else {
        // The screen's own field (the composer) lets go of the keyboard first, after the listeners (they read it still
        // up): a sheet presents as it mounts, so its own present no longer does it.
        Keyboard.dismiss();
        // A sheet still leaving makes way: what waited for it runs now.
        last?.tray.clear();
        flush();
        show({ key: `sheet-${++seq.current}`, tray: createTray(), turn: 0, content });
      }
      isOpen.current = true;
      setOpen(true);
    };
    return {
      open: start,
      push: (next) => {
        if (isOpen.current && now.current) now.current.tray.push(next);
        else start(next);
      },
      back: () => {
        if (!isOpen.current || !now.current?.tray.back()) close();
      },
      close,
      subscribe: (listener) => {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    };
  }, [close, flush, show]);
  return (
    <SheetContext.Provider value={host}>
      {children}
      {up ? <HostedSheet key={up.key} up={up} open={open} onClose={announceClosed} onGone={gone} /> : null}
    </SheetContext.Provider>
  );
}

/**
 * The sheet: the system's, sized to its content, which scrolls. It presents as it mounts: one opened while the last is
 * still sliding away gets that sheet's recycled native view, and a `present()` call then answers "already presented"
 * with nothing on the screen, leaving the host open for good (every sheet button dead, the conversation's list frozen).
 * Presenting on mount, the system waits for it to be gone.
 */
function HostedSheet({
  up,
  open,
  onClose,
  onGone,
}: {
  up: Up;
  open: boolean;
  onClose: () => void;
  onGone: (key: string) => void;
}) {
  const ref = useRef<TrueSheet>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const isOpen = useRef(open);
  isOpen.current = open;
  const { tray } = up;
  const close = () => tray.leave(onClose);
  const edges = useTrayEdges(tray, close);
  const held = useSyncExternalStore(tray.subscribe, tray.held, tray.held);
  const props = useSheetProps({ open, onClose, onGone: () => onGone(up.key), ref, presentOnMount: true });
  const top = useSheetTop(tray);
  return (
    <TrueSheet
      ref={ref}
      {...props}
      {...edges}
      {...top}
      scrollableRef={scroll}
      dismissible={!held}
      onDismissAttempt={close}
    >
      <TrayBody tray={tray} onClose={close} leaving={() => !isOpen.current} scroll={scroll}>
        <Fragment key={up.turn}>{up.content}</Fragment>
      </TrayBody>
    </TrueSheet>
  );
}

export function useSheet(): SheetHost {
  const host = useContext(SheetContext);
  if (!host) throw new Error("useSheet must be used inside SheetHostProvider");
  return host;
}

/** The screen's sheet host, or null on a screen without one (a text shown outside a conversation). */
export function useSheetIfAny(): SheetHost | null {
  return useContext(SheetContext);
}
