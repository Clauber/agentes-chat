import { type CatchUpClosed, keys, type Message, useApi, useRetryUsageQueue } from "@agenteschat/client";
import { isSideOffer } from "@agenteschat/client/lib/ai-way-out";
import { managesAgent } from "@agenteschat/client/lib/audience";
import { clockAt } from "@agenteschat/client/lib/format";
import { planOfKind } from "@agenteschat/client/lib/no-ai";
import {
  answerAnywayOpen,
  mayAnswerAnyway,
  mayContinueUsage,
  planLimitNote,
  usagePauseCardOf,
  usagePauseText,
  usageWaitFix,
  usageWaitOf,
  usageWaitTitle,
  waitsOnAi,
} from "@agenteschat/client/lib/usage-pause";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, confirmAction, EventPillAction, EventPillText, Text, useToast } from "@/ui";
import { openAgentEdit } from "../agents/AgentEditScreen";
import { AskDone, AskWaiting } from "../chat/asks";
import { UsageQueueSheet } from "../queue/UsageQueueSheet";
import { useFailed } from "../routines/hooks";
import { useDirectory, useMeId, useNow, useOwnsAgent } from "../shared/hooks";
import { useSheetIfAny } from "../shared/SheetHost";
import { openAgentAi } from "./AgentAiScreen";
import { openConnectAi } from "./NoAiCard";
import { useAiWayOut } from "./way-out";

/**
 * "Don't run it" on what waits for a plan's or budget's limit (the web's): cancels the run, so nothing runs when the
 * limit is back; the agent's status and its queue follow.
 */
function useDontRun(runId: string | null) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { orgId } = useOrg();
  const failed = useFailed();
  const [pending, setPending] = useState(false);
  const cancel = async () => {
    if (!runId) return;
    setPending(true);
    try {
      await api.agents.cancelRun(orgId, runId);
    } catch (error) {
      failed(error);
    } finally {
      setPending(false);
      void qc.invalidateQueries({ queryKey: keys.agentStatus(orgId) });
    }
  };
  // Asked first: the work it drops doesn't come back when the limit does.
  const go = () => {
    if (!runId) return;
    confirmAction({
      title: t("mobile.ai.dontRunTitle"),
      text: t("mobile.ai.dontRunText"),
      action: t("usageCard.dontRun"),
      onConfirm: () => void cancel(),
    });
  };
  return { pending, go };
}

/**
 * "Don't run it" as words only (a text button): put it in `textActs`. Greyed for anyone but the person behind it,
 * the agent's owner and admins.
 */
export function DontRunButton({ runId, may, count = 1 }: { runId: string | null; may: boolean; count?: number }) {
  const { t } = useTranslation();
  const { pending, go } = useDontRun(runId);
  if (!runId) return null;
  return (
    <Button
      variant="text"
      size="sm"
      label={count > 1 ? t("usageCard.dontRunThese", { count }) : t("usageCard.dontRun")}
      loading={pending}
      disabled={!may}
      onPress={go}
    />
  );
}

/**
 * "Responder mesmo assim" on a catch-up skipped as already handled (ADR 0136, the web's): the agent answers now. Anyone
 * who asked in it, the agent's owner and admins, for a week; anyone else sees it greyed. Words only, like Não rodar.
 */
export function AnswerAnywayButton({
  runId,
  agentId,
  closed,
}: {
  runId: string;
  agentId: string | null;
  closed: CatchUpClosed;
}) {
  const { t } = useTranslation();
  const api = useApi();
  const qc = useQueryClient();
  const { orgId } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  const owns = useOwnsAgent();
  const failed = useFailed();
  const [pending, setPending] = useState(false);
  if (!answerAnywayOpen(closed)) return null;
  const agent = dir.agentById.get(agentId ?? "");
  const may = mayAnswerAnyway(closed, meId, owns(agent) ? meId : null, managesAgent(agent));
  return (
    <Button
      variant="text"
      size="sm"
      label={t("usageCard.answerAnyway")}
      loading={pending}
      disabled={!may}
      onPress={() => {
        setPending(true);
        api.agents
          .continueRun(orgId, runId)
          .catch(failed)
          .finally(() => {
            setPending(false);
            void qc.invalidateQueries({ queryKey: keys.agentStatus(orgId) });
          });
      }}
    />
  );
}

/**
 * Under an agent's "I'll answer when the plan resets" (the web's): one waiting pill, the waiting square and who waits
 * until when, with the one way out in sight: "Use another AI" at a plan's limit (`useAiWayOut`), another model or a
 * higher budget (`usageWaitFix`), or "Ask Ana" for whoever may not change its AI. The rest is behind its ⋯: "Try now"
 * at a plan's limit, which asks the plan again, one more AI, "Ver fila" and "Não rodar". Once the catch-up was skipped
 * as already handled, "Responder mesmo assim" until someone presses it.
 */
export function UsageWaitCancel({ message: m }: { message: Message }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheetIfAny();
  const dir = useDirectory();
  const meId = useMeId();
  const now = useNow(60_000);
  const wait = m.author.type === "agent" ? usageWaitOf(m.meta) : null;
  const dontRun = useDontRun(wait?.runId ?? null);
  const retry = useRetryUsageQueue(useOrg().orgId, m.author.id ?? "");
  const toast = useToast();
  const failed = useFailed();
  const owns = useOwnsAgent();
  const out = useAiWayOut(m.author.id ?? "");
  const skipped = wait?.closed && !wait.continuedByUserId ? wait.closed : null;
  if (!wait || (!skipped && (wait.canceled || wait.ended))) return null;
  const agentId = m.author.id ?? "";
  const author = dir.agentById.get(agentId);
  // Its owner: the person, or whoever holds the role that answers for it (ADR 0085, addendum of 2026-11-21).
  const owner = owns(author) ? meId : null;
  // Who manages the agent (the server's `canManage`), as on its page.
  const admin = managesAgent(author);
  const openQueue =
    agentId && sheet
      ? () => sheet.open(<UsageQueueSheet agentId={agentId} tab={skipped ? "skipped" : undefined} />)
      : null;
  if (skipped) {
    const forbidden = answerAnywayOpen(skipped) && !mayAnswerAnyway(skipped, meId, owner, admin);
    return (
      <View style={styles.acts}>
        <View style={styles.textActs}>
          <AnswerAnywayButton runId={wait.runId} agentId={agentId || null} closed={skipped} />
          {openQueue ? <Button variant="text" size="sm" label={t("queue.see")} onPress={openQueue} /> : null}
        </View>
        {forbidden ? (
          <Text variant="footnote" tone="faint">
            {t("usageCard.answerAnywayForbidden")}
          </Text>
        ) : null}
      </View>
    );
  }
  const fix = agentId ? usageWaitFix(m.meta, { admin, owner: owner !== null }) : null;
  // At a plan's limit, one more account of its AI for it, on that plan's page when it is Claude's or ChatGPT's.
  const brain = author?.brain;
  const plan = !brain?.provider && (brain?.kind === "claude_code" || brain?.kind === "codex") ? brain.kind : null;
  const way =
    fix === "raiseBudget" || fix === "changeModel"
      ? {
          label: t(`usageCard.${fix}`),
          to: "useAnother" as const,
          disabled: false,
          onPress: () => (fix === "raiseBudget" ? openAgentEdit : openAgentAi)(agentId),
        }
      : waitsOnAi(m.meta)
        ? out
        : null;
  const may = !dontRun.pending && !retry.isPending && mayContinueUsage(wait, meId, owner, admin);
  // Refused again it looks as before, so the toast says the press was heard. Not tried at all, the error says why.
  // Also once the note scrolled away or the conversation was left, where `mutate`'s own callbacks say nothing.
  const tryNow = () =>
    void retry.mutateAsync().then(({ resumed }) => {
      if (resumed > 0) toast({ title: t("usageCard.trying"), agentId });
    }, failed);
  return (
    <AskWaiting
      forMe={!!way && way.to !== "ask"}
      mark="square"
      words={usageWaitTitle(t, i18n.language, m.meta, wait, author?.name ?? t("channel.unknownAgent"), new Date(now))}
      actions={
        way ? (
          <EventPillAction
            primary={!isSideOffer(way.to)}
            label={way.label}
            disabled={way.disabled || dontRun.pending || retry.isPending}
            onPress={way.onPress}
          />
        ) : null
      }
      more={[
        ...(may && planLimitNote(m.meta) ? [{ label: t("usageCard.tryNow"), onPress: tryNow }] : []),
        ...(fix === "addAccount" && way?.to !== "connect"
          ? [
              {
                label: t("usageCard.addAccount"),
                onPress: () => openConnectAi({ add: "1", agentId, ...(plan ? { plan: planOfKind(plan) } : {}) }),
              },
            ]
          : []),
        ...(openQueue ? [{ label: t("queue.see"), onPress: openQueue }] : []),
        ...(may && wait.runId
          ? [
              {
                label: wait.count > 1 ? t("usageCard.dontRunThese", { count: wait.count }) : t("usageCard.dontRun"),
                destructive: true,
                onPress: dontRun.go,
              },
            ]
          : []),
      ]}
    />
  );
}

/**
 * The web's pause of long work near its plan's or budget's limit (ADR 0118), in place of its text, as a waiting pill:
 * when it picks up by itself under it, and "Continue now" (tinted) for the person behind the work, the agent's owner and
 * admins, another AI at a plan's limit (`useAiWayOut`) and "Don't run it" behind its ⋯. Anyone else has "Ask Ana" for
 * another AI, or, at a budget's limit, reads who may continue it. Then a decided request's pill: who let it go on, or
 * that it picked up, ended or was canceled.
 */
export function UsagePauseCard({ message: m }: { message: Message }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const { orgId } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  const owns = useOwnsAgent();
  const failed = useFailed();
  const [pending, setPending] = useState(false);
  const card = usagePauseCardOf(m.meta);
  const dontRun = useDontRun(card?.runId ?? null);
  const out = useAiWayOut(card?.agentId ?? "");
  if (!card || m.author.type !== "agent") return null;
  const agent = dir.agentById.get(card.agentId);
  const name = agent?.name ?? t("channel.unknownAgent");
  const { title, line } = usagePauseText(t, i18n.language, card, name);
  const may = mayContinueUsage(card, meId, owns(agent) ? meId : null, managesAgent(agent));
  const by = card.continuedByUserId;
  const time = card.continuedAt ? clockAt(i18n.language, card.continuedAt) : "";
  const go = async () => {
    setPending(true);
    try {
      await api.chat.answerNow(orgId, m.id);
    } catch (error) {
      failed(error);
    } finally {
      setPending(false);
    }
  };
  if (card.state === "continued" && by)
    return (
      <AskDone
        done
        words={
          by === meId
            ? t("stretchCard.continuedByYou", { time })
            : t("stretchCard.continued", { name: dir.memberById.get(by)?.name ?? t("channel.unknownPerson"), time })
        }
      />
    );
  if (card.state === "resumed" || card.state === "ended" || card.state === "canceled")
    return <AskDone done={card.state === "resumed"} words={t(`usageCard.${card.state}`, { agent: name })} />;
  const busy = pending || dontRun.pending;
  // A plan's pause ends with another AI too: beside Continue in its ⋯, or the one button for who may not continue it.
  const way = card.source === "plan" ? out : null;
  return (
    <AskWaiting
      forMe={may}
      mark="pause"
      words={title}
      actions={
        may ? (
          <EventPillAction
            primary
            label={t("usageCard.continue")}
            loading={pending}
            disabled={busy}
            onPress={() => void go()}
          />
        ) : way ? (
          <EventPillAction
            primary={!isSideOffer(way.to)}
            label={way.label}
            disabled={way.disabled}
            onPress={way.onPress}
          />
        ) : null
      }
      more={
        may && !busy
          ? [
              ...(way ? [{ label: way.label, disabled: way.disabled, onPress: way.onPress }] : []),
              ...(card.runId ? [{ label: t("usageCard.dontRun"), destructive: true, onPress: dontRun.go }] : []),
            ]
          : undefined
      }
      below={
        <EventPillText>
          <Text variant="footnote" tone="muted">
            {line}
          </Text>
          {may || way ? null : (
            <Text variant="footnote" tone="muted">
              {t("usageCard.forbidden")}
            </Text>
          )}
        </EventPillText>
      }
    />
  );
}

const styles = StyleSheet.create({
  acts: { gap: 2, alignItems: "flex-start" },
  // Words-only actions: text buttons have no side padding, so the first one's words start where the text above does.
  textActs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 16 },
});
