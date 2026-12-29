import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { drafts } from "@/lib/drafts";
import { DOCK, type DockShape } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { useFailed } from "../routines/hooks";
import { GlassSaid, SAID_MS } from "../shared/AskGlass";
import { useOrgId } from "../shared/hooks";
import { successHaptic, useLatest } from "../shared/parts";
import type { BarControl } from "../tabs/control";
import type { BarMotion } from "../tabs/use-bar-motion";
import type { Made } from "./WriteFoot";
import { WRITE_LEAST, WriteGlass } from "./WriteGlass";
import type { Begun, WriteBase, WriteKind } from "./write";
import { leave, leftOf } from "./written";

/** What the glass holds: what is being written, then what was made of it. */
type Now = { id: number } & ({ at: "write"; begun: Begun } | { at: "said"; made: Made });

/** One line of what was made, with what it is under it. */
const SAID_LEAST = 38;

export interface Writing {
  /** Null: the glass is the page's own. */
  shape: DockShape | null;
  /** Begins a task, an event or a routine where one is, `base` what is in sight there. */
  write: (kind: WriteKind, base?: WriteBase) => void;
  /** Its place is wanted for something else: its words wait. */
  quit: () => void;
}

/**
 * A page's glass, or the bar's, as the place where a task, an event or a routine is written in one line (`WriteGlass`,
 * ADR 0339). Then it says what was made, at once, with the way to it. If the server refuses it the words are back in the
 * glass with what was picked, and the reason is said.
 *
 * `onWrite`, `onEnd`: writing begins, and is over. `keys` and `door`: `WriteGlass`'s, for the bar.
 */
export function useWriting({
  onWrite,
  onEnd,
  keys,
  door,
}: {
  onWrite?: () => void;
  onEnd?: () => void;
  keys?: Pick<BarMotion, "rides" | "writeTag">;
  door?: BarControl["writing"];
} = {}): Writing {
  const orgId = useOrgId();
  const failed = useFailed();
  const [now, setNow] = useState<Now | null>(null);
  const [tall, setTall] = useState({ write: WRITE_LEAST, said: SAID_LEAST });
  const count = useRef(0);
  const shown = useRef<Now | null>(null);
  const show = useLatest(
    (next: Omit<Extract<Now, { at: "write" }>, "id"> | Omit<Extract<Now, { at: "said" }>, "id">) => {
      count.current += 1;
      const it = { ...next, id: count.current };
      shown.current = it;
      setNow(it);
      return it;
    },
  );
  const gone = useCallback((what: Now) => {
    if (shown.current === what) shown.current = null;
    setNow((n) => (n === what ? null : n));
  }, []);

  const begin = useLatest((begun: Begun) => {
    show({ at: "write", begun });
    onWrite?.();
  });
  const end = useLatest(() => onEnd?.());
  const quit = useCallback(() => {
    const it = shown.current;
    if (it?.at !== "write") return;
    drafts.left();
    gone(it);
  }, [gone]);
  const close = useCallback(() => {
    quit();
    end();
  }, [quit, end]);
  // The words are of the workspace they were begun in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another workspace, or the page is gone
  useEffect(() => close, [orgId, close]);

  // A refusal that comes once one is elsewhere, or is writing another, is only said: the words wait where they are kept.
  const front = useRef(false);
  const focused = useIsFocused();
  useEffect(() => {
    front.current = focused;
    return () => {
      front.current = false;
    };
  }, [focused]);

  const made = useLatest((made: Made, from: Begun) => {
    leave(from.kind, orgId);
    successHaptic();
    const it = show({ at: "said", made });
    end();
    made.went.catch((error: unknown) => {
      if (front.current && (shown.current === it || shown.current === null)) begin(from);
      else if (!leftOf(from.kind, orgId).words) {
        leave(from.kind, orgId, from.words, from.picked);
        drafts.left();
      }
      failed(error);
    });
  });
  useEffect(() => {
    if (now?.at !== "said") return;
    const id = setTimeout(() => gone(now), SAID_MS);
    return () => clearTimeout(id);
  }, [now, gone]);

  const shape = useMemo<DockShape | null>(() => {
    if (!now) return null;
    if (now.at === "said") {
      const { words, sub, went } = now.made;
      return {
        key: `made-${now.id}`,
        height: Math.max(DOCK.height, tall.said + SPACE[4]),
        content: (
          <GlassSaid
            how="sent"
            words={words}
            sub={sub}
            onTall={(said) => setTall((was) => (was.said === said ? was : { ...was, said }))}
            onOpen={() => {
              gone(now);
              void went.then(
                (open) => open(),
                () => {},
              );
            }}
          />
        ),
      };
    }
    return {
      key: "new",
      height: Math.max(WRITE_LEAST, tall.write),
      side: DOCK.keys.side,
      veiled: true,
      content: (
        <WriteGlass
          key={now.id}
          begun={now.begun}
          {...(keys ? { keys } : {})}
          {...(door ? { door } : {})}
          onHeight={(write) => setTall((was) => (was.write === write ? was : { ...was, write }))}
          onMade={made}
          onClose={close}
        />
      ),
    };
  }, [now, tall, keys, door, made, close, gone]);
  const write = useCallback(
    (kind: WriteKind, base: WriteBase = {}) => begin({ kind, ...leftOf(kind, orgId), base }),
    [begin, orgId],
  );
  return { shape, write, quit };
}
