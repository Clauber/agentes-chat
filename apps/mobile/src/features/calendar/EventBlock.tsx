import type { Actor, CalendarProposal } from "@agenteschat/client";
import { type CalItem, clockRange, isOnNow, isOver, proposalConfirmText } from "@agenteschat/client/lib/calendar";
import { itemKind } from "@agenteschat/client/lib/calendar-kind";
import { formatTime, joinNames } from "@agenteschat/client/lib/format";
import type { TFunction } from "i18next";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, corners, FacePile, Icon, PressScale, Text, TOUCH, useTheme } from "@/ui";
import { solidOver } from "@/ui/palette";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { weights } from "@/ui/type-scale";
import { chooseAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { KIND_HUES } from "./kinds";
import { type CallPlace, type DayBlock, whereText } from "./logic";

/** Faces on a block, at most this many, and only on one wide enough for its words to stand beside them. */
const FACE = 24;
const FACES = 3;
const FACES_FROM = 200;
/** A block shorter than this has its words on one line. */
const LOW = 44;
/** The title's line and the place's under it. */
const TITLE_LINE = 19;
const PLACE_LINE = 17;
const PAD = { top: SPACE[2], end: SPACE[2], bottom: SPACE[2], start: SPACE[3] };
const LOW_PAD = SPACE[1];
/** The most lines a title takes, however tall its block. */
const TITLE_LINES = 3;
/** Between two that share an hour. */
const ABREAST = SPACE[1];
/** What is over stands back. */
const PAST = 0.55;

/** What the blocks of a day share, worked out once for all of them. */
export interface BlockContext {
  locale: string;
  now: Date;
  meId: string | null;
  t: TFunction;
  /** How much its letters grow, and where the hours' lines start. */
  scale: number;
  lines: number;
  nameOf: (who: Actor) => string;
  placeOf: (channelId: string | null | undefined) => CallPlace | null;
  whoIsIn: (item: CalItem) => Actor[];
  joinFor: (item: CalItem) => (() => void) | null;
  joining: boolean;
  onOpen: (item: CalItem) => void;
  busy: boolean;
  onAnswer: (proposal: CalendarProposal, decision: "confirm" | "dismiss") => void;
}

/** Where a block stands across a day's page this wide. */
function across(block: DayBlock, width: number, lines: number) {
  const room = width - lines - SCREEN_X;
  const end = block.left + block.width;
  return { left: lines + block.left * room, width: block.width * room - (end < 0.999 ? ABREAST : 0) };
}

/** Asks for the two answers of a time an agent proposes, where the block has no room for them. */
export function askProposal(p: CalendarProposal, ctx: BlockContext) {
  chooseAction(
    p.title,
    [
      { label: proposalConfirmText(ctx.t, p, ctx.meId), icon: "check", onPress: () => ctx.onAnswer(p, "confirm") },
      { label: ctx.t("calendar.otherTime"), icon: "clock", onPress: () => ctx.onAnswer(p, "dismiss") },
    ],
    ctx.t("common.cancel"),
  );
}

/** Something of the day on its hours. */
export const EventBlock = memo(function EventBlock({
  block,
  width,
  ctx,
}: {
  block: DayBlock;
  width: number;
  ctx: BlockContext;
}) {
  const at = { top: block.y, ...across(block, width, ctx.lines) };
  if (block.more) return <More block={block} at={at} ctx={ctx} />;
  if (block.proposal)
    return block.card ? (
      <ProposalCard proposal={block.proposal} at={at} ctx={ctx} />
    ) : (
      <ProposalBlock proposal={block.proposal} block={block} at={at} ctx={ctx} />
    );
  if (block.item.kind === "reminder") return <Reminder block={block} at={at} ctx={ctx} />;
  return <Event block={block} at={at} ctx={ctx} />;
});

interface At {
  top: number;
  left: number;
  width: number;
}
interface PartProps {
  block: DayBlock;
  at: At;
  ctx: BlockContext;
}

/** A ring of the page's own color around what lies over another. */
const useRing = (over: boolean) => {
  const { colors } = useTheme();
  return over ? { boxShadow: `0px 0px 0px 2px ${colors.bg}` } : null;
};

/**
 * An event, in the color of what it is: its title, where it is held (or its time, held nowhere) and who else goes. What
 * is on now and has a way in says so with its button; what is over stands back.
 */
function Event({ block, at, ctx }: PartProps) {
  const { colors, scheme } = useTheme();
  const { locale, now, t, scale } = ctx;
  const { item } = block;
  const ring = useRing(block.over);
  const google = item.source === "google";
  const kind = itemKind(item);
  const hue = KIND_HUES[scheme][kind];
  const [tint, word] = google ? [colors.tonal, colors.ink] : [hue.tint, hue.word];
  const past = isOver(item, now);
  const on = isOnNow(item, now);
  const run = on ? ctx.joinFor(item) : null;
  const tall = Math.max(block.tall, run ? LOW * scale : 0);
  const low = tall < LOW * scale;
  const place = ctx.placeOf(item.channelId);
  const held = kind !== "event" || Boolean(item.location?.trim());
  const where = held ? whereText(t, kind, item.location, place) : clockRange(t, locale, item.start, item.end);
  const inCall = on ? ctx.whoIsIn(item).length : 0;
  const sub =
    inCall > 0 ? t("mobile.calendar.line", { what: where, more: t("call.people", { count: inCall }) }) : where;
  const others = run || at.width < FACES_FROM ? [] : item.people.filter((p) => !isMe(p, ctx.meId)).slice(0, FACES);
  const lines = Math.floor((tall - PAD.top - PAD.bottom - PLACE_LINE * scale) / (TITLE_LINE * scale));
  // Held nowhere, the line under its title is its time already.
  const said = [held ? formatTime(locale, item.start.toISOString()) : null, item.title, sub].filter(Boolean).join(", ");
  return (
    <View style={[styles.at, at, { height: tall }, past ? styles.past : null]}>
      <PressScale
        haptic={false}
        to={0.985}
        onPress={() => ctx.onOpen(item)}
        accessibilityRole="button"
        accessibilityLabel={said}
        ripple={{ color: word }}
        style={[styles.fill, styles.block, ring, { backgroundColor: tint }]}
        contentStyle={[styles.in, low ? styles.low : null]}
      >
        <View style={[styles.words, low ? styles.line : null]}>
          <Text
            variant="cardTitle"
            numberOfLines={low ? 1 : Math.min(TITLE_LINES, Math.max(1, lines))}
            style={[styles.title, low ? styles.gives : null, { color: word }]}
          >
            {item.title}
          </Text>
          <View style={[styles.place, low ? styles.placeLow : null]}>
            {place?.voice && kind === "call" ? <Icon name="sound" size={14} color={word} /> : null}
            <Text variant="footnote" numberOfLines={1} style={[styles.where, { color: word }]}>
              {sub}
            </Text>
          </View>
        </View>
        {others.length > 0 ? (
          <FacePile size={FACE} ground={tint} style={low ? styles.facesLow : undefined}>
            {others.map((p) => (
              <Face key={`${p.type}:${p.id}`} who={p} size={FACE} live={false} />
            ))}
          </FacePile>
        ) : null}
        {run ? <View style={styles.joinRoom} /> : null}
      </PressScale>
      {run ? (
        <View style={styles.join} pointerEvents="box-none">
          <Button variant="primary" size="sm" centered label={t("call.join")} loading={ctx.joining} onPress={run} />
        </View>
      ) : null}
    </View>
  );
}

const isMe = (p: Actor, meId: string | null) => p.type === "person" && p.id === meId;

/** A reminder: whose it is, what it says, on the page's own ground. */
function Reminder({ block, at, ctx }: PartProps) {
  const { colors } = useTheme();
  const { item } = block;
  const past = isOver(item, ctx.now);
  return (
    <View style={[styles.at, at, { height: block.tall }, past ? styles.past : null]}>
      <PressScale
        haptic={false}
        fill={false}
        onPress={() => ctx.onOpen(item)}
        accessibilityRole="button"
        accessibilityLabel={[
          formatTime(ctx.locale, item.start.toISOString()),
          ctx.t("channel.reminder"),
          item.title,
          item.owner ? ctx.nameOf(item.owner) : null,
        ]
          .filter(Boolean)
          .join(", ")}
        hitSlop={{ top: (TOUCH - block.tall) / 2, bottom: (TOUCH - block.tall) / 2 }}
        style={styles.moment}
        contentStyle={[styles.momentIn, { backgroundColor: colors.bg, height: block.tall }]}
      >
        {item.owner ? <Face who={item.owner} size={FACE} live={false} /> : null}
        <Text variant="cardTitle" numberOfLines={1} style={[styles.title, styles.gives]}>
          {item.title}
        </Text>
        <Text variant="footnote" tone="muted" numberOfLines={1}>
          {ctx.t("channel.reminder")}
        </Text>
      </PressScale>
    </View>
  );
}

/** What an hour has no room to name, one touch away. */
function More({ block, at, ctx }: PartProps) {
  const { colors } = useTheme();
  const more = block.more ?? [];
  const label = ctx.t("calendar.more", { count: more.length });
  return (
    <View style={[styles.at, at, { height: Math.max(block.tall, 30 * ctx.scale) }]}>
      <PressScale
        haptic={false}
        onPress={() =>
          chooseAction(
            label,
            more.map((item) => ({ label: item.title, onPress: () => ctx.onOpen(item) })),
            ctx.t("common.cancel"),
          )
        }
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[styles.fill, styles.block, { backgroundColor: solidOver(colors.tonal, colors.bg) }]}
        contentStyle={[styles.in, styles.low]}
      >
        <Text variant="cardTitle" numberOfLines={1} style={styles.title}>
          {label}
        </Text>
      </PressScale>
    </View>
  );
}

/** What an agent says of the time it proposes: with whom it would be, when it isn't with the reader alone. */
function useSuggests(p: CalendarProposal, ctx: BlockContext) {
  const { t } = useTranslation();
  const name = ctx.nameOf({ type: "agent", id: p.agentId });
  const others = p.participants.filter((a) => !isMe(a, ctx.meId)).map(ctx.nameOf);
  return others.length > 0
    ? t("mobile.calendar.suggestsWith", { name, names: joinNames(others, t) })
    : t("mobile.calendar.suggests", { name });
}

/** A time an agent proposes, answered where it stands. */
function ProposalCard({ proposal: p, at, ctx }: { proposal: CalendarProposal; at: At; ctx: BlockContext }) {
  const { colors } = useTheme();
  const words = useSuggests(p, ctx);
  const half = (key: "dismiss" | "confirm") => {
    const yes = key === "confirm";
    const label = ctx.t(yes ? "calendar.confirmAlone" : "calendar.otherTime");
    return (
      <PressScale
        key={key}
        disabled={ctx.busy}
        onPress={() => ctx.onAnswer(p, key)}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${p.title}`}
        accessibilityState={{ disabled: ctx.busy }}
        hitSlop={{ top: (TOUCH - HALF) / 2, bottom: SPACE[2] }}
        {...(yes ? { ripple: { color: colors.bg } } : {})}
        style={[styles.half, { backgroundColor: yes ? colors.ink : colors.bg }]}
        contentStyle={styles.halfIn}
      >
        <Text variant="cardTitle" numberOfLines={1} style={[styles.title, { color: yes ? colors.bg : colors.ink }]}>
          {label}
        </Text>
      </PressScale>
    );
  };
  return (
    <View style={[styles.at, styles.card, at, { backgroundColor: solidOver(colors.tonal, colors.bg) }]}>
      <View
        accessible
        accessibilityLabel={`${formatTime(ctx.locale, p.start)}, ${p.title}, ${words}`}
        style={styles.asks}
      >
        <Face who={{ type: "agent", id: p.agentId }} size={FACE} live={false} />
        <View style={styles.words}>
          <Text variant="cardTitle" numberOfLines={1} style={styles.title}>
            {p.title}
          </Text>
          <Text variant="footnote" tone="muted" numberOfLines={1}>
            {words}
          </Text>
        </View>
      </View>
      <View style={styles.halves}>
        {half("dismiss")}
        {half("confirm")}
      </View>
    </View>
  );
}

/** The same with no room for its answers there: a touch asks for them. */
function ProposalBlock({ proposal: p, block, at, ctx }: PartProps & { proposal: CalendarProposal }) {
  const { colors } = useTheme();
  const ring = useRing(block.over);
  const words = useSuggests(p, ctx);
  return (
    <View style={[styles.at, at, { height: block.tall }]}>
      <PressScale
        haptic={false}
        onPress={() => askProposal(p, ctx)}
        accessibilityRole="button"
        accessibilityLabel={`${formatTime(ctx.locale, p.start)}, ${p.title}, ${words}`}
        style={[styles.fill, styles.block, ring, { backgroundColor: solidOver(colors.tonal, colors.bg) }]}
        contentStyle={[styles.in, styles.low, styles.asksLow]}
      >
        <Face who={{ type: "agent", id: p.agentId }} size={20} live={false} />
        <Text variant="cardTitle" numberOfLines={1} style={[styles.title, styles.gives]}>
          {p.title}
        </Text>
      </PressScale>
    </View>
  );
}

const HALF = 36;

const styles = StyleSheet.create({
  at: { position: "absolute" },
  fill: { flex: 1 },
  past: { opacity: PAST },
  block: { ...corners(16, 16, 16, 5), borderCurve: "continuous" },
  in: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACE[2],
    paddingTop: PAD.top,
    paddingBottom: PAD.bottom,
    paddingStart: PAD.start,
    paddingEnd: PAD.end,
  },
  low: { alignItems: "center", paddingTop: 0, paddingBottom: 0 },
  words: { flex: 1, minWidth: 0 },
  line: { flexDirection: "row", alignItems: "baseline", gap: SPACE[2] },
  title: { lineHeight: TITLE_LINE, letterSpacing: -0.23, fontWeight: weights.semibold },
  gives: { flexShrink: 1 },
  place: { flexDirection: "row", alignItems: "center", gap: SPACE[1], opacity: 0.82 },
  placeLow: { flexShrink: 100, minWidth: 0 },
  where: { flexShrink: 1, lineHeight: PLACE_LINE, letterSpacing: -0.08 },
  facesLow: { marginVertical: -LOW_PAD },
  joinRoom: { width: 72 },
  join: { position: "absolute", top: 0, bottom: 0, end: SPACE[2], justifyContent: "center" },
  moment: { alignSelf: "flex-start", maxWidth: "100%" },
  momentIn: { flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingEnd: SPACE[2] },
  card: { ...corners(20, 20, 20, 6), borderCurve: "continuous", padding: SPACE[2], gap: SPACE[2] },
  asks: { flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingHorizontal: SPACE[1] },
  asksLow: { paddingStart: SPACE[2] },
  halves: { flexDirection: "row", gap: SPACE[2] },
  half: { flex: 1, minHeight: HALF, borderRadius: HALF / 2 },
  halfIn: { flex: 1, minHeight: HALF, alignItems: "center", justifyContent: "center" },
});
