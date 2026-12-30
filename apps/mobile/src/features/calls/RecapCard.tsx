import { type CallRecapCard, type CallRecapItem, type Message, useAiStatus } from "@agenteschat/client";
import { recapWhy } from "@agenteschat/client/lib/call-ai";
import {
  callRecapOf,
  recapPeople,
  recapRowsShown,
  recapStateOf,
  recapSteps,
  recapStepsLeft,
} from "@agenteschat/client/lib/call-card";
import { dueLabel } from "@agenteschat/client/lib/format";
import { aiStateOf } from "@agenteschat/client/lib/no-ai";
import { can } from "@agenteschat/client/lib/permissions";
import { useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, FacePile, ItemRows, PersonAvatar, PixelOrbit, Pressable, Text, textLineOf, useTheme } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { useFontScale } from "@/ui/text-scale";
import { listTextLayout, weights } from "@/ui/type-scale";
import { openConnectAi } from "../ai/NoAiCard";
import { AskButtons } from "../chat/asks";
import { useRowGrows } from "../chat/ClippedMessage";
import { keepSize, keptSize } from "../chat/kept-sizes";
import { Face } from "../shared/Face";
import { useDirectory, useMeId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { callMinutes } from "./logic";
import { MeetingGoogleOffer } from "./MeetingGoogle";
import { DontCall } from "./MissedCall";
import { RecapTasksSheet, useUnaskedAgents } from "./RecapTasksSheet";
import { beginChoice, keepDrawnRecap, keepRecap, useRecap } from "./recap-now";

/** Whose an action item is: one of the call's, or somebody an outside meeting showed by name. Null: nobody's. */
function useWhose(card: CallRecapCard, { owner, ownerName }: CallRecapItem) {
  const dir = useDirectory();
  if (owner) {
    const seated = card.participants.find((p) => p.kind === owner.kind && p.id === owner.id);
    return { id: owner.id, type: owner.kind, name: seated?.name || dir.nameOf({ type: owner.kind, id: owner.id }) };
  }
  if (!ownerName) return null;
  const pictured = recapPeople(card).find((p) => p.kind === "person" && p.name === ownerName);
  return { id: pictured?.id ?? null, type: "person" as const, name: ownerName };
}

/**
 * An action item: its words (its task and due date under them, muted), and whose it is in a column at the row's end,
 * on the words' first line, never on a line of its own under them (the web's `.ac-itemrow`). One that became a task
 * opens it. On the card, as narrow as a phone, an owner is a face alone, its name said to VoiceOver; somebody the
 * meeting only showed by name keeps the name beside it, which no face says. On the full recap the face and the name
 * start one column every row shares, so the faces line up. Nobody's says nothing: a task made of it may have somebody.
 * At accessibility text sizes the face and the name go under the words.
 */
export function ActionItemRow({ card, item, big }: { card: CallRecapCard; item: CallRecapItem; big?: boolean }) {
  const { t, i18n } = useTranslation();
  const fontScale = useFontScale();
  const { stacked } = listTextLayout(fontScale);
  const variant = "subhead";
  const line = textLineOf(variant, fontScale).height;
  const small = textLineOf("footnote", fontScale).height;
  const who = useWhose(card, item);
  const number = item.taskNumber;
  const task = number === null ? null : t("mobile.phoneCall.recap.task", { number });
  const due = item.due ? t("callRecap.due", { date: dueLabel(t, i18n.language, item.due) }) : null;
  const row = (
    <>
      <View style={[styles.itemText, stacked ? null : styles.itemBeside]}>
        <Text variant={variant}>{item.text}</Text>
        {task || due ? (
          <Text variant="footnote" tone="muted">
            {task ? (
              <Text variant="footnote" tone="muted" style={styles.link}>
                {task}
              </Text>
            ) : null}
            {task && due ? ` · ${due}` : due}
          </Text>
        ) : null}
      </View>
      {who ? (
        <View
          style={[styles.by, stacked ? styles.byUnder : [big && styles.byColumn, { paddingTop: (line - small) / 2 }]]}
          accessible={!big}
          accessibilityLabel={who.name}
        >
          {/* On the name's first line, however many it takes. */}
          <View style={[styles.face, { height: small }]}>
            {who.id ? (
              <Face who={{ type: who.type, id: who.id }} size={18} live={false} />
            ) : (
              <PersonAvatar name={who.name} size={18} />
            )}
          </View>
          {big || stacked || !item.owner ? (
            <Text variant="footnote" tone="muted" style={styles.byName}>
              {who.name}
            </Text>
          ) : null}
        </View>
      ) : big && !stacked ? (
        <View style={styles.byColumn} />
      ) : null}
    </>
  );
  const shape = [styles.item, stacked && styles.itemStacked];
  if (number === null) return <View style={shape}>{row}</View>;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[task, item.text, due, who?.name].filter(Boolean).join(", ")}
      onPress={() => router.push(`/issues/${number}`)}
      style={({ pressed }) => [shape, pressed && styles.pressed]}
    >
      {row}
    </Pressable>
  );
}

/** The card's action items: the first ones, then ten more at each press, in place. */
function CardItems({ card }: { card: CallRecapCard }) {
  const { t } = useTranslation();
  const grows = useRowGrows();
  // Kept as the row's sizes are: scrolled away and back, it is as tall as it was left.
  const kept = `recap:${card.callId}`;
  const [presses, setPresses] = useState(() => keptSize(kept) ?? 0);
  const steps = recapSteps(card);
  if (steps.length === 0) return null;
  const shown = recapRowsShown(steps.length, presses);
  const hidden = steps.length - shown;
  const title = t("mobile.phoneCall.recap.actionItems");
  const more = hidden > 0 ? t("format.andMore", { count: hidden }) : t("folded.less");
  const press = () => {
    const next = hidden > 0 ? presses + 1 : 0;
    // Its rows open down from the finger, at the conversation's end too.
    grows?.(next > 0);
    keepSize(kept, next);
    setPresses(next);
  };
  return (
    <View style={styles.items}>
      <Text variant="label" tone="muted">
        {title}
      </Text>
      <ItemRows>
        {steps.slice(0, shown).map((item) => (
          <ActionItemRow key={item.id} card={card} item={item} />
        ))}
      </ItemRows>
      {recapRowsShown(steps.length, 0) < steps.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: hidden === 0 }}
          accessibilityLabel={`${title}: ${more}`}
          onPress={press}
          style={({ pressed }) => [styles.more, pressed && styles.pressed]}
        >
          <Text variant="footnote" style={styles.moreWords}>
            {more}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Faces the card's head shows before "+N". */
const FACES_ON_CARD = 5;

/** Who was in the call, as a face pile on `ground` (what is under them). */
export function RecapFaces({
  card,
  ground,
  size = 22,
  max = FACES_ON_CARD,
}: {
  card: CallRecapCard;
  ground: string;
  size?: number;
  max?: number;
}) {
  const people = recapPeople(card);
  const shown = people.slice(0, max);
  return (
    <FacePile size={size} ground={ground} more={people.length - shown.length}>
      {shown.map((p) =>
        p.id === null ? (
          <PersonAvatar key={`outside:${p.name}`} name={p.name} size={size} />
        ) : (
          <Face key={`${p.kind}:${p.id}`} who={{ type: p.kind, id: p.id }} size={size} live={false} />
        ),
      )}
    </FacePile>
  );
}

/** The full recap, which reads it as it is now (`useRecap`): it opens from a conversation, never on its own. */
export function openRecap(card: CallRecapCard) {
  keepRecap(card);
  router.push(`/call-recap/${card.callId}`);
}

/**
 * A call's recap in its conversation (ADR 0297), posted with no sender (`isSystemLine`): there the moment the call
 * ends, writing, then its title wrapping whole, when, the call's length and who was in it, their faces under that line,
 * the first action items with who they are for, "Create tasks" and the whole recap with its transcript a tap away, side
 * by side. Create tasks opens the choice of which become tasks, for who may write here, until every one has its own. A
 * recap that couldn't be written says why, with an AI to connect while that is what it lacks, and opens on the
 * transcript.
 */
export function RecapCard({ message, time }: { message: Message; time?: string }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const sheet = useSheet();
  const { meta } = message;
  const held = useMemo(() => callRecapOf(meta), [meta]);
  // What was opened from it follows it, and it follows what was heard of it since.
  useLayoutEffect(() => {
    if (meta && held) keepDrawnRecap(meta, held);
  }, [meta, held]);
  const card = useRecap(held?.callId ?? "") ?? held;
  useUnaskedAgents(card);
  const dir = useDirectory();
  const { org } = useOrg();
  const meId = useMeId() ?? "";
  const status = useAiStatus(org?.id ?? "", card?.ai?.code === "no_ai").data;
  if (!card) return null;
  const state = recapStateOf(card);
  const agent = dir.agentById.get(card.ai?.agentId ?? "");
  const why =
    state === "failed" ? recapWhy(t, card, agent, meId, org, aiStateOf(status, card.ai?.agentId ?? "")) : null;
  const makes = can(org, "post") && recapStepsLeft(card).length > 0;
  const choose = () => {
    beginChoice(card);
    sheet.open(<RecapTasksSheet callId={card.callId} message={{ id: message.id, channelId: message.channelId }} />);
  };
  const open = () => openRecap(card);
  const readIt = (
    <Button
      variant="secondary"
      size="card"
      wide
      label={state === "failed" ? t("mobile.phoneCall.recap.readTranscript") : t("mobile.phoneCall.recap.open")}
      disabled={state === "writing"}
      onPress={open}
    />
  );
  return (
    <View style={[styles.card, { backgroundColor: colors.raised, borderColor: colors.line }]}>
      <View style={styles.head}>
        <Text variant="cardTitle">{card.title || t("mobile.phoneCall.recap.title")}</Text>
        <Text variant="footnote" tone="muted">
          {[
            time,
            card.outside ? t("mobile.phoneCall.recap.outside") : "",
            t("mobile.phoneCall.recap.meta", { count: callMinutes(card.durationMs), people: recapPeople(card).length }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <RecapFaces card={card} ground={colors.raised} />
      </View>
      {state === "writing" ? (
        <View style={styles.state} accessibilityRole="progressbar" accessibilityLiveRegion="polite">
          <PixelOrbit color="sky" size={14} />
          <Text variant="subhead" tone="muted">
            {t("mobile.phoneCall.recap.writing")}
          </Text>
        </View>
      ) : why ? (
        <Text variant="subhead" tone="muted" accessibilityLiveRegion="polite">
          {why.text}
        </Text>
      ) : null}
      <CardItems card={card} />
      <MeetingGoogleOffer card={card} />
      {makes ? (
        <AskButtons
          primary={
            <Button
              variant="primary"
              size="card"
              wide
              label={t(
                card.actionItems.some((item) => item.taskNumber !== null)
                  ? "callRecap.makeMore"
                  : "callRecap.makeTasks",
              )}
              onPress={choose}
            />
          }
          secondary={readIt}
        />
      ) : why?.connect && agent ? (
        <AskButtons
          primary={
            <Button
              variant="primary"
              size="card"
              wide
              label={t("connectAi.title.any")}
              onPress={() => openConnectAi({ agentId: agent.id })}
            />
          }
          secondary={readIt}
        />
      ) : (
        readIt
      )}
      <DontCall message={message} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: SPACE[3],
    borderWidth: StyleSheet.hairlineWidth,
    padding: SPACE[4],
    gap: SPACE[3],
  },
  head: { gap: SPACE[1] },
  items: { gap: SPACE[2] },
  state: { flexDirection: "row", alignItems: "center", gap: SPACE[2] },
  item: { flexDirection: "row", gap: SPACE[3], alignItems: "flex-start" },
  itemStacked: { flexDirection: "column", alignItems: "stretch", gap: SPACE[1] },
  itemText: { gap: SPACE[1] },
  itemBeside: { flex: 1, minWidth: 0 },
  by: { flexDirection: "row", alignItems: "flex-start", gap: SPACE[1], maxWidth: "45%" },
  face: { justifyContent: "center" },
  byColumn: { width: "35%" },
  byUnder: { maxWidth: "100%" },
  byName: { flexShrink: 1 },
  link: { textDecorationLine: "underline" },
  pressed: { opacity: 0.6 },
  more: { minHeight: TOUCH, marginVertical: -SPACE[2], justifyContent: "center", alignSelf: "flex-start" },
  moreWords: { fontWeight: weights.semibold },
});
