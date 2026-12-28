import type { Agent } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { RIGHT_HAND_DEFAULT } from "@agenteschat/client/lib/right-hand";
import { useIsFocused } from "expo-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { drafts } from "@/lib/drafts";
import { DOCK, type DockShape, IconButton, PressScale, Text, useTheme, useToast, useTransitionDone } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { openConnectAi } from "../ai/NoAiCard";
import { useFailed } from "../routines/hooks";
import { AskField, AskMark, AskRests } from "../shared/AskGlass";
import { FIELD_LEAST } from "../shared/GlassField";
import { errorHaptic, successHaptic, useLatest } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { useWriting, writings } from "./writings";

/** No AI here to write it, or the plan that would have didn't answer: what there is to do is connect one. */
const NO_AI = new Set(["skill.draft_no_ai", "skill.draft_plan_failed"]);

/** They wrote, with nothing in it to read: what is said of that. */
class Nothing extends Error {}

export interface WritesGlass {
  /** The glass while one writes what to ask, while it is written and once it is; null: the page's own, or `rest`. */
  shape: DockShape | null;
  /** The glass with nothing in one's hands. `end`: the page's own button at its end. */
  rest: (end?: ReactNode) => DockShape;
  /** To the place to write. */
  write: () => void;
}

/**
 * A page's glass (`Dock`, ADR 0339) as the way to have an agent write something: pressed, it is the place to say what,
 * over the keyboard; then it says they are writing, for as long as it takes; and then that they wrote, a touch from
 * reading it. If the page is being looked at, what they wrote opens by itself. If one went on to something else, a
 * toast says it is there and leads back.
 *
 * The words asked with stay in the glass until what came of them is saved: refused, stopped or let go, they are there
 * to be said another way.
 */
export function useWritesGlass<T>({
  agent,
  hint,
  short = hint,
  over,
  keep: key,
  busy = false,
  page,
  send,
  nothing,
  wrote,
  tray,
}: {
  /** Who writes. */
  agent: Pick<Agent, "id" | "name"> | undefined;
  hint: string;
  /** In less room. */
  short?: string;
  /** What is asked, over the words. */
  over?: ReactNode;
  /** What this is, on this phone: where the words and what came of them are kept. */
  keep: string;
  /** The page's glass is something else now (its search). */
  busy?: boolean;
  /** The page's address, to lead back to it. */
  page: string;
  send: (words: string) => Promise<T>;
  /** What is said of a result with nothing in it to read: the words are left in the glass, to be said another way. */
  nothing?: (result: T) => string | null;
  /** What the glass says once it is written. */
  wrote: string;
  /** Where it is read. */
  tray: () => ReactNode;
}): WritesGlass {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const sheet = useSheet();
  const toast = useToast();
  const failed = useFailed();
  const focused = useIsFocused();
  const slid = useTransitionDone();
  const writing = useWriting<T>(key);
  const left = useSyncExternalStore(drafts.subscribe, () => drafts.get(key));
  const [now, setNow] = useState<{ words: string; opened: number } | null>(null);
  const [tall, setTall] = useState<number>(FIELD_LEAST);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const sheetUp = useRef(false);
  useEffect(() => sheet.subscribe((up) => (sheetUp.current = up)), [sheet]);

  const show = useLatest(() => {
    writings.due(key, false);
    sheet.open(tray());
  });
  const looking = useLatest(() => here.current && focused && !sheetUp.current && !busy && now === null);
  const goThere = useLatest(() => {
    if (here.current && focused) return show();
    writings.due(key, true);
    if (here.current) router.dismissTo(page as never);
    else router.push(page as never);
  });
  // One came back to read it: once the page has slid in, as a tray over a page on its way isn't shown.
  const due = writing?.at === "written" && writing.due === true;
  useEffect(() => {
    if (due && focused && slid) show();
  }, [due, focused, slid, show]);

  const write = useLatest(() => setNow({ words: drafts.get(key), opened: Date.now() }));
  const close = useCallback(() => {
    drafts.left();
    setNow(null);
  }, []);
  const sends = useLatest((typed: string) => {
    close();
    setTall(FIELD_LEAST);
    const words = typed.trim();
    if (!words) return;
    const came = send(words).then((result) => {
      const none = nothing?.(result);
      if (none) throw new Nothing(none);
      return result;
    });
    writings.begin(key, came).then(
      (kept) => {
        if (!kept) return;
        successHaptic();
        if (looking()) show();
        else
          toast({
            title: wrote,
            icon: "check",
            ...(agent ? { agentId: agent.id } : {}),
            action: { label: t("island.open"), onPress: goThere },
          });
      },
      (error) => {
        if (error instanceof Nothing) {
          errorHaptic();
          return toast({ title: error.message, icon: "info" });
        }
        const code = (error as { code?: unknown } | null)?.code;
        if (typeof code !== "string" || !NO_AI.has(code)) return failed(error);
        errorHaptic();
        toast({
          title: errorText(t, error),
          icon: "info",
          action: { label: t("aiAccounts.page.connect"), onPress: () => openConnectAi() },
        });
      },
    );
  });

  const agentId = agent?.id ?? null;
  const name = agent?.name ?? RIGHT_HAND_DEFAULT.name;
  const step = now ? "write" : writing?.at;
  const shape = useMemo<DockShape | null>(() => {
    if (step === "write" && now)
      return {
        key: "write",
        height: Math.max(FIELD_LEAST, tall),
        side: DOCK.keys.side,
        content: (
          <AskField
            key={now.opened}
            agentId={agentId}
            hint={hint}
            words={now.words}
            over={over}
            onWords={(words) => drafts.set(key, words)}
            onHeight={setTall}
            onSend={sends}
            onClose={close}
          />
        ),
      };
    const stop = (label: string) => <IconButton soft icon="x" label={label} onPress={() => writings.drop(key)} />;
    if (step === "writing")
      return {
        key: "writing",
        height: DOCK.height,
        content: (
          <View style={styles.row} accessibilityLiveRegion="polite">
            <Says agentId={agentId} works words={t("skills.teach.writing", agentGrammar(name))} />
            {stop(t("common.cancel"))}
          </View>
        ),
      };
    if (step === "written")
      return {
        key: "wrote",
        height: DOCK.height,
        content: (
          <View style={styles.row}>
            <PressScale
              haptic={false}
              onPress={show}
              accessibilityRole="button"
              accessibilityLabel={`${wrote}, ${t("island.open")}`}
              style={styles.fill}
            >
              <Says agentId={agentId} words={wrote} strong />
            </PressScale>
            {stop(t("edit.discard"))}
          </View>
        ),
      };
    return null;
  }, [step, now, tall, agentId, name, hint, over, key, wrote, sends, close, show, t]);
  const mine = left.replace(/\s+/g, " ").trim();
  const rest = useCallback(
    (end?: ReactNode): DockShape => ({
      key: "rest",
      height: DOCK.height,
      content: (
        <AskRests
          agentId={agentId}
          words={mine || hint}
          short={mine || short}
          said={mine ? `${t("mobile.chats.draft")} ${mine}` : hint}
          color={mine ? colors.ink : colors.muted}
          onPress={write}
          end={end}
        />
      ),
    }),
    [agentId, mine, hint, short, t, colors, write],
  );
  return { shape, rest, write };
}

/** Whoever writes, and how it stands: on two lines at most, as tall as the glass at rest. */
function Says({
  agentId,
  works = false,
  words,
  strong = false,
}: {
  agentId: string | null;
  works?: boolean;
  words: string;
  strong?: boolean;
}) {
  return (
    <View style={styles.says}>
      <AskMark agentId={agentId} works={works} />
      <Text
        variant={strong ? "cardTitle" : "body"}
        tone={strong ? "ink" : "muted"}
        numberOfLines={strong ? 2 : 1}
        maxFontSizeMultiplier={CHROME_MAX_SCALE}
        style={styles.fill}
      >
        {words}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingEnd: SPACE[2] },
  says: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    paddingStart: SPACE[2],
    height: DOCK.height,
  },
  fill: { flex: 1, minWidth: 0 },
});
