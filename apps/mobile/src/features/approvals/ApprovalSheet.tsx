import { type Approval, useApproval, useApprovalTrigger, useChannels } from "@agenteschat/client";
import { asOfNow } from "@agenteschat/client/lib/approval-card";
import { approvalWords, writtenWhy } from "@agenteschat/client/lib/approval-origin";
import { approvalPlace } from "@agenteschat/client/lib/approval-review";
import { approvalWaitsFor } from "@agenteschat/client/lib/approval-words";
import { relativeTime, whenAt } from "@agenteschat/client/lib/format";
import { plainLine } from "@agenteschat/client/lib/markdown";
import { sentText, visibleText } from "@agenteschat/client/lib/text";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  DECISION_STAYS,
  DecisionMade,
  DecisionRow,
  Excerpt,
  FACT_MARK,
  Fact,
  Facts,
  IconButton,
  Locked,
  SHEET_PICTURE,
  SheetFoot,
  SheetScreen,
  SheetTitle,
  Text,
  useDecisionMade,
  useSheetWay,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import type { AskAnswer } from "../chat/asks";
import { useApprovalAnswer } from "../chat/cards";
import { parseAfter } from "../chat/logic";
import { Spans } from "../chat/MessageSpans";
import { chatHref } from "../links/logic";
import { AgentFace } from "../shared/Face";
import { useDirectory, useMeId, useNow, useOrgId, useOwnerRoles } from "../shared/hooks";
import { useKeptText } from "../shared/kept-text";
import { approvalOwnerOf, ownerNameIn } from "../shared/owner";
import { showActionSheet } from "../shared/PickerSheet";
import { TextArea } from "../shared/TextArea";
import { ApprovalDecision, useApprovalEntries } from "./ApprovalDecision";
import { EmailFiles, filesApart } from "./EmailFiles";
import {
  ApprovalMark,
  approvalHeadline,
  decisionLabels,
  refusalHelp,
  useAheadWords,
  useApprovalSource,
  useApprovalWarning,
  useApprovalWhere,
  useApproveNow,
  useRefuseApproval,
} from "./parts";
import { NoRequest, RequestDetailsPage } from "./RequestDetails";
import { RequestOutcome } from "./RequestOutcome";
import { PlainWords, RequestPaper } from "./RequestPaper";

/**
 * A request, from anywhere (deep link `approval/<id>`: the inbox, a card's "See the whole request", a push), in a tray
 * as tall as what it holds (ADR 0273, ADR 0339). It reads as someone asking: who and where from at its head; what they
 * will do, large, and why; what they are about to write, on its own paper; then a line for each thing to know before
 * saying yes, what can't be undone the last, over the two buttons. The rest is one touch away and comes back: the
 * values it runs with ("See details"), and in the ⋯ "Always approve" and when its agent asks. Nothing counts down here.
 *
 * One to read first (`Approval.readFirst`) is whole here, never cut: the email it answers, that it may hold something
 * from inside, then all it would send, and its decision under it, at the end of the words instead of held at the foot.
 * It is the one place of the phone that approves it.
 *
 * Refuse is a page of the tray, for the reason, on both systems; `refuse` (Android's cards) opens on it, the keyboard
 * down until the person taps the field. Decided here, the button that did it says so and the tray goes. Opened once
 * decided, it says how it ended where the buttons were.
 */
export function ApprovalSheet({ id, refuse = false }: { id: string; refuse?: boolean }) {
  return (
    <SheetScreen fit>
      <Page id={id} refuse={refuse} />
    </SheetScreen>
  );
}

function Page({ id, refuse }: { id: string; refuse: boolean }) {
  const query = useApproval(useOrgId(), id);
  const now = useNow();
  const a = query.data ? asOfNow(query.data, now) : undefined;
  // Settled once, as the request comes: refused there, the tray leaves on that page.
  const [refusing, setRefusing] = useState(refuse ? null : false);
  if (a && refusing === null) setRefusing(a.status === "pending" && a.canDecide === true);
  if (!a)
    return (
      <>
        <SheetTitle />
        <NoRequest query={query} rows={2} />
      </>
    );
  return refusing ? <Refusal approval={a} first /> : <Request approval={a} />;
}

type Trigger = NonNullable<Approval["trigger"]>;
type Directory = ReturnType<typeof useDirectory>;

/** "In reply to Ana": who wrote the message a request's run answers, by name when there is one to show. */
function triggerHead(t: TFunction, trigger: Trigger, dir: Directory) {
  const { type, id } = trigger.author;
  const name = !id
    ? undefined
    : type === "person"
      ? dir.memberById.get(id)?.name
      : type === "agent"
        ? dir.agentById.get(id)?.name
        : undefined;
  return name ? t("approval.trigger.from", { name }) : t("approval.trigger.plain");
}

/**
 * A decision made in the tray: once pressed, the button says how it went for as long as the tray stays (`made`), and
 * the tray goes when it has been read, or when the server has it if that takes longer (`settled`). `up`: whether the
 * tray is still there to say it.
 */
function useDecidedHere(answer: AskAnswer | null) {
  const { close } = useSheetWay();
  const [pressed, setPressed] = useState(0);
  const at = useRef(0);
  const up = useRef(false);
  const goes = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    up.current = true;
    return () => {
      up.current = false;
      clearTimeout(goes.current);
    };
  }, []);
  const made = useDecisionMade(
    answer?.made ? { done: answer.done, words: answer.made, tone: answer.celebrate } : null,
    pressed > 0,
  );
  return {
    made,
    up: () => up.current,
    press: () => {
      at.current = Date.now();
      setPressed(at.current);
    },
    settled: () => {
      if (up.current) goes.current = setTimeout(() => close?.(), at.current + DECISION_STAYS - Date.now());
    },
  };
}

function Request({ approval: a }: { approval: Approval }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const now = useNow();
  const meId = useMeId();
  const { push } = useSheetWay();
  const name = dir.agentById.get(a.agentId)?.name ?? t("channel.unknownAgent");
  const channel = useChannels(orgId).data?.find((x) => x.id === a.channelId);
  // What led to it: the message its run answers, to open in its conversation.
  const trigger = useApprovalTrigger(orgId, a.id, Boolean(a.runId)).data;
  const title = approvalHeadline(t, filesApart(a), i18n.language);
  const why = approvalWords(a);
  const where = useApprovalWhere(a, title);
  const source = useApprovalSource(a);
  const ahead = useAheadWords(a);
  const warning = useApprovalWarning(a);
  const { org } = useOrg();
  const pending = a.status === "pending";
  const readFirst = a.readFirst === true;

  const answer = useApprovalAnswer(a);
  const here = useDecidedHere(answer);
  const { approve, pending: approving, high } = useApproveNow(a, here.settled, here.up, true);
  const { send, pending: refusing } = useRefuseApproval(a, here.settled, here.up);
  const busy = approving || refusing;
  const say = (always: boolean) => {
    here.press();
    approve(always);
  };
  const more = useApprovalEntries(a, name, () => say(true));
  const refuse = () => {
    // A switch it asks to have turned on is left off at once, as on its card: "Not now" has nothing to explain.
    if (a.tool !== "request_permission") return push?.(<Refusal approval={a} />);
    here.press();
    send("");
  };

  const mine = a.canDecide || (meId !== null && a.decidedByUserId === meId);
  const asks = pending ? (mine ? "asks" : "asksOther") : mine ? "asked" : "askedOther";
  const from = [channel ? `#${channel.name}` : null, relativeTime(t, i18n.language, a.createdAt, new Date(now))]
    .filter(Boolean)
    .join(" · ");
  const decision =
    here.made || (pending && a.canDecide) ? (
      <DecisionMade.Provider value={here.made}>
        <ApprovalDecision
          size="md"
          high={high}
          {...decisionLabels(t, a, high, true)}
          onApprove={() => say(false)}
          onRefuse={refuse}
          disabled={busy}
        />
      </DecisionMade.Provider>
    ) : answer ? (
      <RequestOutcome answer={answer} />
    ) : (
      <WhoDecides approval={a} />
    );
  return (
    <>
      <SheetTitle
        from
        leading={<AgentFace agentId={a.agentId} size={SHEET_PICTURE} live={false} />}
        title={name}
        subtitle={from}
        label={`${t(`mobile.approval.sheet.${asks}`, { name })}, ${from}`}
        trailing={
          more.length > 0 ? (
            <IconButton
              soft
              icon="more"
              label={t("common.more")}
              disabled={busy}
              onPress={() => showActionSheet(title, more)}
            />
          ) : undefined
        }
      />
      <View style={styles.asks}>
        <Text variant="sheetTitle" accessibilityRole="header">
          {title}
        </Text>
        {why ? (
          <Text variant="body" tone="ink2">
            <Spans inline={parseAfter(writtenWhy(a), why)} line="body" />
          </Text>
        ) : null}
        {/* What a yes covers, for an access or a link: a sentence of its own, not a place. */}
        {where.terms && where.card ? (
          <Text variant="body" tone="ink2">
            {where.card}
          </Text>
        ) : null}
      </View>
      {trigger?.from ? <Answered from={trigger.from} at={trigger.at} text={trigger.text} /> : null}
      {readFirst && pending && a.canDecide ? (
        <Facts>
          <Fact key="inside" icon="eye" label={t("approval.mayHoldInside", { org: org?.name ?? "" })} />
        </Facts>
      ) : null}
      <RequestPaper approval={a} />
      <EmailFiles files={a.email?.files} />
      <Facts>
        {source.kind === "connector" ? (
          <Fact
            key="where"
            mark={<ApprovalMark approval={a} size={FACT_MARK} bare />}
            label={source.name}
            value={approvalPlace(a) ?? undefined}
          />
        ) : null}
        {trigger && !trigger.from ? (
          <Fact
            key="trigger"
            icon="replyTo"
            label={triggerHead(t, trigger, dir)}
            value={whenAt(t, i18n.language, trigger.at)}
            sub={plainLine(trigger.text)}
            onPress={() => router.push(chatHref(trigger.channelId, trigger.threadId, trigger.messageId))}
          />
        ) : null}
        {/* The values it runs with, where it came from, who may decide and when its agent asks. */}
        <Fact
          key="details"
          icon="info"
          label={t("approval.seeDetails")}
          onPress={() => push?.(<RequestDetailsPage id={a.id} />)}
        />
        {pending && ahead ? <Fact key="ahead" icon="clock" label={ahead} /> : null}
        {/* The last thing read before the buttons. */}
        {pending && warning ? <Fact key="warning" icon={warning.icon} label={warning.words} /> : null}
      </Facts>
      {readFirst ? <View style={styles.atEnd}>{decision}</View> : <SheetFoot>{decision}</SheetFoot>}
    </>
  );
}

/** The email an answer goes to, from outside: who wrote it and when, over its words as typed. */
function Answered({ from, at, text }: { from: string; at: string; text: string }) {
  const { t, i18n } = useTranslation();
  const head = `${t("approval.trigger.email", { from: visibleText(from) })} · ${whenAt(t, i18n.language, at)}`;
  if (!text)
    return (
      <Facts>
        <Fact key="email" icon="mail" label={head} />
      </Facts>
    );
  return (
    <Excerpt
      head={
        <Text variant="footnote" tone="muted">
          {head}
        </Text>
      }
      more={t("channel.long.more")}
    >
      <PlainWords text={sentText(text)} />
    </Excerpt>
  );
}

/**
 * Who decides when it isn't me: the people it names, else the owner it was asked under or its agent's (a person, or a
 * role: ADR 0085, addendum of 2026-11-21), else who administers.
 */
function WhoDecides({ approval: a }: { approval: Approval }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const roles = useOwnerRoles();
  const ownerOf = approvalOwnerOf(a, dir.agentById.get(a.agentId));
  const ownerName = ownerNameIn(ownerOf, dir.memberById, roles);
  const owner = approvalWaitsFor(a, ownerName);
  const holders = !a.approvers?.label && ownerOf.ownerRoleId ? ownerName : undefined;
  return (
    <Text variant="subhead" tone="muted">
      {holders
        ? t("mobile.approval.onlyOwnerRole", { role: holders })
        : owner
          ? t("mobile.approval.onlyOwner", { name: owner })
          : t("mobile.approval.onlyAdmins")}
    </Text>
  );
}

/** Why it is refused, for its agent to make something of: optional, and kept while the tray is away. */
function Refusal({ approval, first = false }: { approval: Approval; first?: boolean }) {
  const { t, i18n } = useTranslation();
  // As it is by now: another page of the tray opened this one with the request as it was then.
  const a = asOfNow(useApproval(useOrgId(), approval.id).data ?? approval, useNow());
  const name = useDirectory().agentById.get(a.agentId)?.name ?? t("channel.unknownAgent");
  const { text: reason, write, forget } = useKeptText(`refusal:${a.id}`);
  const answer = useApprovalAnswer(a);
  const here = useDecidedHere(answer);
  const refused = () => {
    forget();
    here.settled();
  };
  const { send, pending } = useRefuseApproval(a, refused, here.up);
  const help = refusalHelp(t, a, name, "whyPlaceholder");
  return (
    <>
      <SheetTitle title={t("mobile.approval.refuseTitle")} subtitle={approvalHeadline(t, a, i18n.language)} />
      <Locked when={pending || a.status !== "pending"}>
        <TextArea
          value={reason}
          onChangeText={write}
          placeholder={help ?? t("approvals.refusePlaceholder")}
          accessibilityLabel={help ?? t("approvals.refuseLabel")}
          // Come to by Refuse: the person is already writing. Opened on it: they tap it first.
          autoFocus={!first}
        />
      </Locked>
      <SheetFoot>
        {here.made || !answer ? (
          <DecisionMade.Provider value={here.made}>
            <DecisionRow
              main={
                <Button
                  variant="primary"
                  size="md"
                  wide
                  label={t("mobile.approval.refuse")}
                  disabled={pending}
                  onPress={() => {
                    here.press();
                    send(reason);
                  }}
                />
              }
            />
          </DecisionMade.Provider>
        ) : (
          // Decided by someone else meanwhile.
          <RequestOutcome answer={answer} />
        )}
      </SheetFoot>
    </>
  );
}

const styles = StyleSheet.create({
  // What it does and why, a step further from who asks than from what follows.
  asks: { gap: SPACE[2], paddingTop: SPACE[1] },
  // As far under the last word as a foot's buttons stand under its hairline.
  atEnd: { paddingTop: SPACE[2] },
});
