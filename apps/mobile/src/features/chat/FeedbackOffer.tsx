import { type Message, useAuthConfig, useFeedbackOffer, useSetChatPrefs } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { contactOfferFor, feedbackOfferFor } from "@agenteschat/client/lib/feedback-offer";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { SUPPORT_CHAT_ROUTE } from "@/features/me/support-chat";
import { useOrg } from "@/providers/org";
import {
  ACT_LINE,
  Button,
  Icon,
  LineIcon,
  PressScale,
  ROW_CARD_INSET,
  RowAction,
  Text,
  useTheme,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { boldRuns } from "./actions";
import { AskButtons } from "./asks";
import { useRowGrows } from "./ClippedMessage";
import { CUT_CARD, useCardTop, useMessageCardFrame } from "./look";
import { useRowMeId } from "./row-data";

/**
 * A report about the app the agent offered on its own (`meta.feedbackOffer`, ADR 0160 §12) on the phone: under its
 * reply, only for the person it goes in the name of. The receipts' card: the problem in a few words, where it goes,
 * and Send and Not now, a card's own buttons; a press on the words opens the agent's text in the card. Sent, the same
 * card says so, with Always send; one that went with the reply holds Ask before sending. Put away, it is gone.
 */
export function FeedbackOfferRow({ message: m }: { message: Message }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { orgId, org } = useOrg();
  const meId = useRowMeId();
  const auth = useAuthConfig().data;
  // Read by the agentes.chat team: on its own servers, and from one whose operator gave no address.
  const cloud = auth?.cloud === true || auth?.feedbackRelay === true;
  const offer = m.author.type === "agent" ? feedbackOfferFor(m.meta, meId) : null;
  const decide = useFeedbackOffer(orgId, { channelId: m.channelId, threadId: m.threadId, messageId: m.id });
  const prefs = useSetChatPrefs(orgId);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const grows = useRowGrows();
  // A card under the message's words: the body's card gap above it, as every card in a message.
  const cardTop = useCardTop();
  const card = useMessageCardFrame();
  if (!offer) return null;
  // A refusal says why: the card otherwise stayed as it was, as if the tap had done nothing.
  const failed = (error: unknown) => toast({ title: errorText(t, error), icon: "x" });
  const sent = offer.state === "sent";
  const always = org?.chatPrefs?.feedbackAuto === true;
  const words = sent
    ? offer.auto
      ? t("feedback.offer.sentAuto", { summary: offer.summary })
      : t(cloud ? "feedback.offer.sentCloud" : "feedback.offer.sentServer")
    : t("feedback.offer.ready", { summary: offer.summary });
  const under = sent
    ? always && !offer.auto
      ? t("feedback.offer.alwaysOn")
      : null
    : t(cloud ? "feedback.offer.goesCloud" : "feedback.offer.goesServer");
  const show = () => {
    grows?.(!open);
    setOpen(!open);
  };
  return (
    <View accessibilityLabel={t("feedback.offer.group")} style={[styles.one, cardTop, card.style]}>
      <View style={styles.tx}>
        <LineIcon name={sent ? "check" : "flag"} size={15} color={colors.muted} variant="small" />
      </View>
      <View style={styles.body}>
        <PressScale
          to={1}
          haptic={false}
          onPress={show}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityHint={t(open ? "feedback.offer.hide" : "feedback.offer.see")}
          style={styles.tx}
          contentStyle={styles.words}
        >
          <View style={styles.body}>
            <Text variant="small" tone={sent ? "ink2" : "ink"}>
              {boldRuns(words as string).map((r, i) =>
                r.bold ? (
                  <Text key={String(i)} variant="small" tone="ink" style={styles.bold}>
                    {r.text}
                  </Text>
                ) : (
                  r.text
                ),
              )}
            </Text>
            {under ? (
              <Text variant="footnote" tone="faint" style={styles.detail}>
                {under}
              </Text>
            ) : null}
          </View>
          <Icon name={open ? "up" : "down"} size={16} color={colors.muted} />
        </PressScale>
        {open ? (
          <View style={[styles.report, { borderTopColor: colors.line }]}>
            <Text variant="small" tone="ink2">
              {offer.text}
            </Text>
            <Text variant="footnote" tone="faint" style={styles.detail}>
              {t("feedback.offer.answer")}
            </Text>
          </View>
        ) : null}
        {sent ? (
          org && (
            <View style={styles.acts}>
              <RowAction
                label={t(always ? "feedback.offer.askFirst" : "feedback.offer.always")}
                disabled={prefs.isPending}
                onPress={() => prefs.mutate({ feedbackAuto: !always }, { onError: failed })}
              />
            </View>
          )
        ) : (
          <View style={styles.ask}>
            <AskButtons
              primary={
                <Button
                  variant="primary"
                  size="ask"
                  label={t("feedback.offer.send")}
                  disabled={decide.isPending}
                  onPress={() => decide.mutate("send", { onError: failed })}
                />
              }
              secondary={
                <Button
                  variant="secondary"
                  size="ask"
                  label={t("feedback.offer.notNow")}
                  disabled={decide.isPending}
                  onPress={() => decide.mutate("dismiss", { onError: failed })}
                />
              }
            />
          </View>
        )}
      </View>
    </View>
  );
}

/**
 * The Contact us button an agent put under its reply (`meta.contactOffer`) on the phone, for the person the run worked
 * for: the feedback offer's card, one sentence and Contact us beside it (under it when they don't fit on one line),
 * opening the support chat. None where this server has no chat.
 */
export function ContactOfferRow({ message: m }: { message: Message }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const meId = useRowMeId();
  const chat = useAuthConfig().data?.supportChat;
  const cardTop = useCardTop();
  const card = useMessageCardFrame();
  if (!chat || m.author.type !== "agent" || !contactOfferFor(m.meta, meId)) return null;
  return (
    <View accessibilityLabel={t("supportChat.open")} style={[styles.one, styles.contact, cardTop, card.style]}>
      <View style={styles.tx}>
        <LineIcon name="comment" size={15} color={colors.muted} variant="small" />
      </View>
      <View style={styles.body}>
        <View style={[ACT_LINE.row, styles.line]}>
          <View style={[ACT_LINE.text, styles.tx]}>
            <Text variant="small" tone="ink2">
              {t("supportChat.offer")}
            </Text>
          </View>
          <View style={styles.act}>
            <RowAction strong label={t("supportChat.open")} onPress={() => router.push(SUPPORT_CHAT_ROUTE)} />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bold: { fontWeight: "600" },
  // The receipts' card (TeamChecks.tsx): a hairline, the cut corner, the icon on the first line's middle. The column's
  // width from the start, as a request's: the report opening inside never widens it.
  one: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingTop: (50 - 32) / 2,
    paddingBottom: 4,
    ...ROW_CARD_INSET,
    ...CUT_CARD,
  },
  // The "small" line (20) on a 32 row's middle, as the other cards' first line.
  tx: { paddingTop: (32 - 20) / 2 },
  body: { flex: 1, minWidth: 0 },
  words: { flexDirection: "row", alignItems: "center", gap: 8 },
  detail: { marginTop: 2 },
  report: { marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  // The words of the actions start on the sentence's edge: the first one's own padding taken back.
  acts: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, marginTop: 2, marginLeft: -4 },
  ask: { marginTop: SPACE[3], marginBottom: SPACE[2] },
  // As much under its one line as over it.
  contact: { paddingBottom: (50 - 32) / 2 },
  line: { columnGap: 12 },
  act: { marginLeft: -4 },
});
