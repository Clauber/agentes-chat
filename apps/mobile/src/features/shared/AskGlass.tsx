import type { Agent } from "@agenteschat/client";
import { looksLikeApiKey } from "@agenteschat/client/lib/api-key-text";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { tooLongToSend } from "@agenteschat/client/lib/message-length";
import { can } from "@agenteschat/client/lib/permissions";
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, type ColorValue, StyleSheet, type TextInputInstance, View } from "react-native";
import { drafts } from "@/lib/drafts";
import { useOrg } from "@/providers/org";
import {
  Button,
  Count,
  corners,
  DOCK,
  type DockShape,
  Icon,
  type IconName,
  PressScale,
  SOFT_BUTTON,
  Text,
  TOUCH,
  useTheme,
  useToast,
} from "@/ui";
import { FIELD_COLUMNS } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { CHROME_MAX_SCALE, weights } from "@/ui/type-scale";
import { FitText } from "@/ui/WordCutText";
import { ComposerQuote } from "../chat/QuoteLine";
import { useKeyGuard } from "../chat/useKeyGuard";
import { AgentFace } from "./Face";
import { FIELD_LEAST, GlassField } from "./GlassField";
import { useErrorToast } from "./hooks";
import { letKeysGo } from "./KeepsKeys";
import { MentionCount, useLatest } from "./parts";
import { useSheet } from "./SheetHost";

/** The agent's face in the glass, in each of its shapes. */
export const ASK_FACE = 32;
/** How long it says that the words went, and what didn't go, which one reads and may want to look into. */
export const SAID_MS = 3200;
export const MISSED_MS = 8000;

/** What became of the words: they went, they wait for the internet to come back, or the server refused them. */
export type AskEnd = "sent" | "waits" | "refused";

/** Who is asked, at the start of the glass: the agent's face, in its aura while it works, or the conversation's mark. */
export function AskMark({ agentId, works = false }: { agentId: string | null; works?: boolean }) {
  const { colors } = useTheme();
  if (agentId)
    return (
      <AgentFace agentId={agentId} size={ASK_FACE} live={false} mode={works ? "run" : "idle"} auraSize={DOCK.height} />
    );
  return (
    <View style={styles.mark}>
      <Icon name="chat" size={22} color={colors.muted} />
    </View>
  );
}

/**
 * The glass with nothing in one's hands: a face and what may be asked of it, or what is going on there, then what was
 * said there already (`talk`), and the page's own button at its end.
 */
export function AskRests({
  agentId,
  works = false,
  words,
  short = words,
  strong = false,
  color,
  said = words,
  reads = false,
  onPress,
  talk,
  end,
}: {
  agentId: string | null;
  works?: boolean;
  words: string;
  /** In less room. */
  short?: string;
  strong?: boolean;
  color: ColorValue;
  /** What a screen reader says, when it isn't the words alone. */
  said?: string;
  /** A press opens the conversation instead of the place to write. */
  reads?: boolean;
  onPress: () => void;
  talk?: { count: number; mentions: number; onOpen: () => void } | null;
  end?: ReactNode;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <View style={styles.rest}>
      <PressScale
        haptic={false}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={said}
        {...(reads ? { accessibilityHint: t("mobile.live.talk.openHint") } : {})}
        style={styles.fill}
        contentStyle={styles.ask}
      >
        <AskMark agentId={agentId} works={works} />
        <FitText
          variant="body"
          whole={words}
          short={short}
          maxFontSizeMultiplier={CHROME_MAX_SCALE}
          style={[strong ? styles.strong : null, { color }]}
        />
      </PressScale>
      {talk && (talk.count > 0 || talk.mentions > 0) ? (
        <PressScale
          onPress={talk.onOpen}
          accessibilityRole="button"
          accessibilityLabel={[
            t("live.conversation.toggle", { count: talk.count }),
            talk.mentions > 0 ? t("shell.unreadMentions", { count: talk.mentions }) : null,
          ]
            .filter(Boolean)
            .join(", ")}
          hitSlop={{ top: SLOP, bottom: SLOP }}
          style={[styles.talk, { backgroundColor: colors.tonal }]}
          contentStyle={styles.talkIn}
        >
          <Icon name="chat" size={18} color={colors.ink2} />
          {talk.mentions > 0 ? (
            <MentionCount count={talk.mentions} />
          ) : (
            <Count value={talk.count} max={99} color={colors.ink2} />
          )}
        </PressScale>
      ) : null}
      {end}
    </View>
  );
}

/** What sends the words a glass holds: in ink once there are any. */
export function GlassSend({ ready, onPress }: { ready: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <PressScale
      to={0.9}
      unstable_pressDelay={0}
      disabled={!ready}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t("mobile.a11y.send")}
      accessibilityState={{ disabled: !ready }}
      hitSlop={FIELD_COLUMNS.inset}
      {...(ready ? { ripple: { color: colors.bg } } : {})}
      style={[styles.send, { backgroundColor: ready ? colors.ink : colors.tonal }]}
      contentStyle={styles.middle}
    >
      <Icon name="send" size={os === "ios" ? 18 : 24} color={ready ? colors.bg : colors.muted} />
    </PressScale>
  );
}

/** The place to write, over the keyboard: the conversation's own field, the face of who hears it before the words. */
export function AskField({
  agentId,
  hint,
  words,
  most,
  over,
  onWords,
  onHeight,
  onSend,
  onClose,
}: {
  agentId: string | null;
  hint: string;
  words: string;
  /** How many letters it takes, where that is fewer than a message's. */
  most?: number | undefined;
  /** What the words are about, over them. */
  over?: ReactNode;
  onWords: (words: string) => void;
  onHeight: (height: number) => void;
  onSend: (words: string) => void;
  onClose: () => void;
}) {
  const input = useRef<TextInputInstance | null>(null);
  const [text, setText] = useState(words);
  const typed = text.trim().length > 0;
  // The words go as the keyboard does, once.
  const sends = useRef(false);
  const ended = useRef(false);
  const ends = useLatest(() => {
    if (ended.current) return;
    ended.current = true;
    if (sends.current) onSend(text);
    else onClose();
  });
  return (
    <GlassField
      input={input}
      value={text}
      onChangeText={(next) => {
        setText(next);
        onWords(next);
      }}
      hint={hint}
      maxLength={most}
      onHeight={onHeight}
      onClose={ends}
      over={over}
      start={<AskMark agentId={agentId} />}
      end={
        <GlassSend
          ready={typed}
          onPress={() => {
            sends.current = true;
            letKeysGo(input, ends);
          }}
        />
      }
    />
  );
}

/** The same about something the page has (`about`), said over the words, which the × there takes off. */
function AskAbout({
  about,
  onSend,
  ...field
}: Omit<ComponentProps<typeof AskField>, "over" | "onSend"> & {
  about: string | null;
  onSend: (words: string, about: string | null) => void;
}) {
  const { t } = useTranslation();
  const [on, setOn] = useState(about);
  return (
    <AskField
      {...field}
      onSend={(words) => onSend(words, on)}
      over={
        on ? (
          <ComposerQuote title={on} cancelLabel={t("common.removeName", { name: on })} onCancel={() => setOn(null)} />
        ) : null
      }
    />
  );
}

/** What is said of words that didn't go. */
export const ASK_MISSED = { waits: "voice.waiting", refused: "mobile.live.dock.notSent" } as const;
const MARKS: Record<AskEnd, IconName> = { sent: "check", waits: "clock", refused: "info" };

/** What became of the words, with where they went a touch away. */
export function AskSaid({ how, to, onOpen }: { how: AskEnd; to: string | null; onOpen: () => void }) {
  const { t } = useTranslation();
  const words =
    how !== "sent"
      ? t(ASK_MISSED[how])
      : to
        ? t("mobile.live.dock.sentTo", agentGrammar(to))
        : t("mobile.live.dock.sent");
  return <GlassSaid how={how} words={words} onOpen={onOpen} />;
}

/**
 * What a glass says once something went from it, what else there is to know under the words, and the way to it, where
 * there is one.
 */
export function GlassSaid({
  how,
  words,
  sub = null,
  onOpen,
  onTall,
}: {
  how: AskEnd;
  words: string;
  sub?: string | null;
  onOpen?: () => void;
  /** How tall its words are, for a glass that follows them. */
  onTall?: (height: number) => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const said = sub ? `${words}, ${sub}` : words;
  useEffect(() => AccessibilityInfo.announceForAccessibility(said), [said]);
  const fill = how === "sent" ? colors.ink : how === "waits" ? colors.tonal : colors.danger;
  return (
    <View style={styles.said}>
      <View style={[styles.done, { backgroundColor: fill }]}>
        <Icon name={MARKS[how]} size={14} color={how === "waits" ? colors.ink2 : colors.bg} weight="semibold" />
      </View>
      <View style={styles.fill} onLayout={onTall && ((e) => onTall(Math.round(e.nativeEvent.layout.height)))}>
        <Text variant="cardTitle" numberOfLines={2} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.strong}>
          {words}
        </Text>
        {sub ? (
          <Text variant="footnote" tone="muted" numberOfLines={2} maxFontSizeMultiplier={CHROME_MAX_SCALE}>
            {sub}
          </Text>
        ) : null}
      </View>
      {onOpen ? <Button variant="secondary" size="sm" centered label={t("island.open")} onPress={onOpen} /> : null}
    </View>
  );
}

/** What became of the words, once they are there, and the way to where they went, when it isn't the page itself. */
export interface AskSent {
  how: AskEnd;
  open?: () => void;
}

export interface AskGlass {
  /** The glass while one writes and right after; null: the page's own shape, or `rest`. */
  shape: DockShape | null;
  /** The glass with nothing in one's hands. `end`: the page's own button at its end. */
  rest: (end?: ReactNode) => DockShape;
  /** The place to write, with `words` in it unless some were left there. */
  write: (words?: string) => void;
  /** Out of the place to write, the words kept for the next time: the page's glass is for something else for a moment. */
  close: () => void;
}

/** What the glass holds over the page's own: the place to write, then what became of the words. */
type Now = { at: "write"; words: string; opened: number } | { at: "said"; how: AskEnd; went: Promise<AskSent | null> };

/**
 * A page's glass (`Dock`, ADR 0339) as the way to ask an agent about what the page shows: it says what may be asked,
 * pressed it is the place to write over the keyboard, and then it says that the words went, with where they went a touch
 * away. So one asks without leaving the page. Null where nobody may be asked: the page has no glass, or one of its own.
 *
 * `send` puts the words where the agent hears them, and answers what became of them. If it can't (it throws), they are
 * back in the glass and the reason is said.
 */
export function useAskGlass({
  agent,
  alone = false,
  hint,
  short = hint,
  about = null,
  keep: key,
  send,
  said,
  allowed,
  most,
  long,
}: {
  agent: Pick<Agent, "id" | "name"> | null | undefined;
  /** It stands with no agent to ask too: people read what is said there (a task's conversation). */
  alone?: boolean;
  hint: string;
  short?: string;
  /** What the page shows now that the words are about (a day of the calendar), unless they are of all of it. */
  about?: string | null;
  /**
   * Where the words not sent yet are kept (`drafts`): a key of the page's own in this workspace (who is asked is of it
   * alone), or that of the conversation they go to.
   */
  keep: string;
  send: (words: string, about: string | null) => Promise<AskSent>;
  /** Said once the words went, where what comes of them shows on the page itself: there is nowhere to go then. */
  said?: string;
  /** Whether this person may ask here, when it isn't who may write in a conversation. */
  allowed?: boolean;
  /** How many letters it takes, where that is fewer than a message's. */
  most?: number;
  /** Words too long for one message, left where they are kept: opens the field that says so and takes them as a file. */
  long?: () => void;
}): AskGlass | null {
  const { org } = useOrg();
  const { colors } = useTheme();
  const toast = useToast();
  const { t } = useTranslation();
  const failed = useErrorToast();
  const askAboutKey = useKeyGuard(useSheet());
  const [now, setNow] = useState<Now | null>(null);
  const [tall, setTall] = useState<number>(FIELD_LEAST);
  const left = useSyncExternalStore(drafts.subscribe, () => drafts.get(key));
  const isWriting = useRef(false);
  isWriting.current = now?.at === "write";

  const write = useLatest((words?: string) =>
    setNow({ at: "write", words: drafts.get(key) || (words ?? ""), opened: Date.now() }),
  );
  const close = useCallback(() => {
    drafts.left();
    setNow((n) => (n?.at === "write" ? null : n));
  }, []);
  const sends = useLatest((typed: string, of: string | null, sure: boolean) => {
    const words = typed.trim();
    if (!words) return;
    if (long && tooLongToSend(words)) {
      setNow(null);
      long();
      return;
    }
    drafts.set(key, "");
    const found = sure ? null : looksLikeApiKey(words);
    if (found) {
      setNow(null);
      askAboutKey(words, found, {
        back: (kept) => {
          if (!kept) return;
          drafts.set(key, kept);
          write();
        },
        send: () => sends(words, of, true),
      });
      return;
    }
    setTall(FIELD_LEAST);
    const went = send(words, of).then(
      (sent) => {
        if (sent.how !== "sent") {
          // Unless they are already writing others: then it is said over the page.
          if (isWriting.current) toast({ title: t(ASK_MISSED[sent.how]), icon: sent.how === "waits" ? "clock" : "x" });
          else setNow({ at: "said", how: sent.how, went: Promise.resolve(sent) });
        }
        return sent;
      },
      (error) => {
        // Said nowhere: they are back in the glass, unless others are being written there by now.
        if (!drafts.get(key)) drafts.set(key, words);
        drafts.left();
        setNow((n) => (n?.at === "write" ? n : null));
        failed(error);
        return null;
      },
    );
    setNow({ at: "said", how: "sent", went });
  });

  useEffect(() => {
    if (now?.at !== "said") return;
    const id = setTimeout(() => setNow((n) => (n === now ? null : n)), now.how === "sent" ? SAID_MS : MISSED_MS);
    return () => clearTimeout(id);
  }, [now]);

  const writes = (allowed ?? can(org, "post")) && !org?.deletion;
  const agentId = agent?.id ?? null;
  const to = agent?.name ?? null;
  const shape = useMemo<DockShape | null>(() => {
    if (!now) return null;
    if (now.at === "said")
      return {
        key: `said-${now.how}`,
        height: DOCK.height,
        content:
          said && now.how === "sent" ? (
            <GlassSaid how="sent" words={said} />
          ) : (
            <AskSaid
              how={now.how}
              to={to}
              onOpen={() => {
                setNow(null);
                void now.went.then((sent) => sent?.open?.());
              }}
            />
          ),
      };
    return {
      key: "write",
      height: Math.max(FIELD_LEAST, tall),
      side: DOCK.keys.side,
      content: (
        <AskAbout
          key={now.opened}
          agentId={agentId}
          hint={hint}
          about={about}
          words={now.words}
          most={most}
          onWords={(words) => drafts.set(key, words)}
          onHeight={setTall}
          onSend={(words, of) => sends(words, of, false)}
          onClose={close}
        />
      ),
    };
  }, [now, tall, agentId, to, said, hint, about, most, key, sends, close]);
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
          onPress={() => write()}
          end={end}
        />
      ),
    }),
    [agentId, mine, hint, short, t, colors, write],
  );
  return writes && (agent || alone) ? { shape, rest, write, close } : null;
}

/** What a soft button in the glass reaches past itself, up and down. */
const SLOP = (TOUCH - SOFT_BUTTON) / 2;
const styles = StyleSheet.create({
  rest: { flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingEnd: SPACE[2] },
  fill: { flex: 1, minWidth: 0 },
  ask: { flexDirection: "row", alignItems: "center", gap: SPACE[3], paddingStart: SPACE[2], height: DOCK.height },
  strong: { fontWeight: weights.medium },
  mark: { width: ASK_FACE, height: ASK_FACE, alignItems: "center", justifyContent: "center" },
  talk: { height: SOFT_BUTTON, borderRadius: SOFT_BUTTON / 2 },
  talkIn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACE[1],
    paddingHorizontal: SPACE[3],
  },
  send: { width: FIELD_COLUMNS.button, height: FIELD_COLUMNS.button, borderRadius: FIELD_COLUMNS.button / 2 },
  middle: { alignItems: "center", justifyContent: "center" },
  said: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    paddingStart: SPACE[3],
    paddingEnd: SPACE[2],
  },
  done: { width: 26, height: 26, ...corners(13, 13, 13, 4), alignItems: "center", justifyContent: "center" },
});
