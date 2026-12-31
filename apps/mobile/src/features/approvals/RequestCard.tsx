import { type Approval, useChannels } from "@agenteschat/client";
import { planAskOf } from "@agenteschat/client/lib/approval-kind";
import { approvalWords, writtenWhy } from "@agenteschat/client/lib/approval-origin";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, DecisionRow, Text, useDecisionMade, useFontScale } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { WHERE_MARK, WhereLine } from "../chat/asks";
import { PlanAskButtons, useApprovalAnswer } from "../chat/cards";
import { parseAfter } from "../chat/logic";
import { Spans } from "../chat/MessageSpans";
import { useDirectory, useOrgId, useSince } from "../shared/hooks";
import { WaitingCard } from "../shared/WaitingCard";
import { CUT_LINES, fitsStrip, STRIP_LINES } from "../shared/waiting-fit";
import { ApprovalDecision, decisionMenu, useApprovalEntries } from "./ApprovalDecision";
import { EmailFileLines, filesApart, useEmailFileLines } from "./EmailFiles";
import { writtenWords } from "./logic";
import {
  ApprovalMark,
  approvalHeadline,
  decisionLabels,
  useAheadWords,
  useApprovalWhere,
  useApproveNow,
  useRefuseApproval,
} from "./parts";
import { RequestLines } from "./RequestLines";
import { RequestOutcome } from "./RequestOutcome";

/**
 * A request waiting on me, decided where it stands in the inbox (ADR 0273, ADR 0339): its agent with where and when it
 * asked, what it would do, where it acts and why, then the conversation's two keys, with "Always approve" and the
 * details in its ⋯. A touch on its words opens it whole in its tray. Decided here, the key that did it says how it
 * went, and whoever holds the card takes it away after that (`DECISION_STAYS`).
 *
 * Under the why, the first lines of what it would send or write (`RequestLines`). It is decided only with the whole
 * reason and those in sight. In a strip (`width`) with more, the why's first lines show and its main key opens it
 * instead, as one to read first does anywhere (`Approval.readFirst`).
 */
export function RequestCard({
  approval: a,
  width,
  onOpen,
}: {
  approval: Approval;
  /** How wide it stands in a strip. None in a column, where it is as tall as what it says. */
  width?: number | undefined;
  /** As its tray opens. */
  onOpen?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const scale = useFontScale();
  const since = useSince();
  const channel = useChannels(useOrgId()).data?.find((x) => x.id === a.channelId)?.name;
  const name = useDirectory().agentById.get(a.agentId)?.name ?? t("channel.unknownAgent");
  const { approve, pending, high } = useApproveNow(a, undefined, true);
  const { refuse, pending: refusing } = useRefuseApproval(a, undefined, true);
  // It says what it said while it waited until it leaves: decided, some of a request's words are no longer its own.
  const waited = useRef(a);
  if (a.status === "pending") waited.current = a;
  const asking = waited.current;
  const named = approvalHeadline(t, asking, i18n.language);
  // What its title says once the files its email carries have lines of their own.
  const short = approvalHeadline(t, filesApart(asking), i18n.language);
  const files = useEmailFileLines(asking.email?.files).map((file) => `${file.name} · ${file.meta}`);
  const where = useApprovalWhere(asking, named);
  const ahead = useAheadWords(asking);
  const why = approvalWords(asking);
  const plan = planAskOf(asking);
  const writes = writtenWords(asking);
  // What fits is told from its words alone, so a request never shows one way and then the other. A plan's ask has its
  // own answers, which only its card holds: it is always whole.
  const whole =
    !width ||
    Boolean(plan) ||
    (!writes?.more &&
      fitsStrip(
        { title: short, words: [where.card, why, ahead, writes?.subject, writes?.files, writes?.text, ...files] },
        width,
        scale,
        os,
      ));
  const title = whole ? short : named;
  const reads = !whole || a.readFirst === true;
  const open = () => {
    onOpen?.();
    router.push(`/approval/${a.id}`);
  };
  const entries = useApprovalEntries(a, name, () => (reads ? open() : approve(true)));
  const answer = useApprovalAnswer(a);
  const made = useDecisionMade(
    answer?.made ? { done: answer.done, words: answer.made, tone: answer.celebrate } : null,
    true,
  );
  const busy = pending || refusing;
  const labels = decisionLabels(t, asking, high);
  const mine = a.status !== "pending" || a.canDecide === true;
  return (
    <WaitingCard
      agentId={a.agentId}
      name={name}
      from={[channel ? `#${channel}` : null, since(a.createdAt)].filter(Boolean).join(" · ")}
      title={title}
      titleLines={whole ? 0 : STRIP_LINES.title}
      menu={mine && !plan ? decisionMenu(t, title, entries, { details: open, disabled: busy }) : null}
      made={made}
      onPress={open}
      decision={
        answer && !made ? (
          <RequestOutcome answer={answer} />
        ) : !mine ? (
          // Someone else's to decide by now: its tray says whose.
          <DecisionRow
            main={<Button variant="primary" size="ask" wide label={t("mobile.activityNow.review")} onPress={open} />}
          />
        ) : plan ? (
          <PlanAskButtons approval={a} ask={plan} />
        ) : (
          <ApprovalDecision
            high={high && !reads}
            label={reads ? t("approval.readIt") : labels.label}
            refuseLabel={labels.refuseLabel}
            onApprove={() => (reads ? open() : approve())}
            onRefuse={refuse}
            disabled={busy}
          />
        )
      }
    >
      {where.card && !where.terms ? (
        <WhereLine
          where={where.card}
          mark={where.marked ? <ApprovalMark approval={a} size={WHERE_MARK} bare /> : null}
        />
      ) : null}
      {why ? (
        <Text variant="subhead" tone="muted" numberOfLines={whole ? undefined : CUT_LINES}>
          <Spans inline={parseAfter(writtenWhy(asking), why)} line="subhead" />
        </Text>
      ) : null}
      {/* What a yes covers, for an access or a link: a sentence of its own, not a place. */}
      {whole && where.card && where.terms ? (
        <View style={why ? styles.apart : null}>
          <Text variant="subhead" tone="muted">
            {where.card}
          </Text>
        </View>
      ) : null}
      {whole && ahead ? (
        <View style={why || where.card ? styles.apart : null}>
          <Text variant="subhead">{ahead}</Text>
        </View>
      ) : null}
      {whole && writes ? (
        <View style={styles.writes}>
          <RequestLines approval={asking} />
        </View>
      ) : null}
      {whole ? <EmailFileLines files={asking.email?.files} /> : null}
    </WaitingCard>
  );
}

const styles = StyleSheet.create({
  // Two paragraphs, never read as one.
  apart: { marginTop: SPACE[1] },
  // What goes out, apart from the agent's own words over it.
  writes: { marginTop: SPACE[2], marginBottom: SPACE[1] },
});
