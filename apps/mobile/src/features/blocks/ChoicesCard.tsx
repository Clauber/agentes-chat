import { useAnswerChoices, useArtifact, useChoices } from "@agenteschat/client";
import {
  answeredFirst,
  type ChoiceDraft,
  choiceDetail,
  choiceFailure,
  choiceLetter,
  emptyDraft,
  moveStep,
  otherChoice,
  pickChoice,
} from "@agenteschat/client/lib/choices";
import { whenAt } from "@agenteschat/client/lib/format";
import { MAX_MESSAGE_LENGTH } from "@agenteschat/client/lib/message-length";
import { breaksAfterSlashes } from "@agenteschat/client/lib/text";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, Text, useToast } from "@/ui";
import { type AskAnswer, AskButtons, AskCard, AskFoot } from "../chat/asks";
import { AskChoices, type AskOption } from "../chat/cards";
import { useRowDirectory, useRowMeId } from "../chat/row-data";
import { useOrgId } from "../shared/hooks";
import { PromptForm } from "../shared/PromptForm";
import { useSheetIfAny } from "../shared/SheetHost";
import { BlockWaiting } from "./BlockWaiting";

/**
 * An agent asks the person to pick (ADR 0124), as an agent's question reads (`QuestionCard`): the request card with
 * the question as its title (with several, which one after it: "2 of 3"), then its options numbered as full-width rows
 * (`AskChoices`, what one adds a muted line under its words), and "Another answer" their last line, which opens a
 * sheet to write the answer instead. One question at a time, Back and Next under them; the × at the first line's end
 * puts the card away here (Show again brings it back, and so does its answer, which only the card says). A tap answers
 * at once, as the person's own message to the agent, once every question has its pick.
 *
 * Answered, the card stays as it was, on the step it was answered on, for everyone: what was picked marked, who picked it
 * and when in the last line's place, Back and Next still going through the questions.
 */
export function ChoicesCard({ id, version }: { id: string; version?: number }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const meId = useRowMeId();
  const dir = useRowDirectory();
  const toast = useToast();
  // Outside a conversation (a task's activity) there is no sheet to write in: the options alone.
  const sheet = useSheetIfAny();
  const artifact = useArtifact(orgId, id, version);
  const query = useChoices(orgId, id);
  const answer = useAnswerChoices(orgId, id);
  const [draft, setDraft] = useState<ChoiceDraft | null>(null);
  const [closed, setClosed] = useState(false);
  const a = artifact.data;
  if (a?.content.kind !== "choices" || !query.data) {
    return <BlockWaiting reads={[artifact, query]} />;
  }
  const { questions } = a.content;
  const answered = query.data.answer;

  if (closed && !answered) {
    return (
      <View style={styles.closed}>
        <Text variant="footnote" tone="faint" style={styles.flex}>
          {t("mobile.choices.closed", { title: a.title })}
        </Text>
        <Button variant="ghost" size="sm" label={t("mobile.choices.reopen")} onPress={() => setClosed(false)} />
      </View>
    );
  }

  const by =
    !answered || answered.userId === meId
      ? null
      : (dir.memberById.get(answered.userId)?.name ?? t("mobile.blocks.someone"));
  const told: AskAnswer | null = answered
    ? {
        done: true,
        words: by ? t("question.answered", { name: by }) : t("question.answeredByYou"),
        time: whenAt(t, i18n.language, answered.at),
      }
    : null;
  const open = draft ?? emptyDraft(questions);
  const d: ChoiceDraft = answered
    ? { step: open.step, picks: answered.picks, others: answered.others ?? questions.map(() => null) }
    : open;
  const q = questions[d.step];
  if (!q) return null;
  const other = otherChoice(q);
  const wrote = d.picks[d.step] === other;
  const written = wrote ? d.others[d.step] : null;
  const several = questions.length > 1;
  const pick = (option: number, written?: string) => {
    if (answer.isPending) return;
    const next = pickChoice(d, option, written);
    setDraft(next.draft);
    if (next.send)
      answer.mutate(next.send, {
        onError: (e) => {
          setDraft(d);
          if (!answeredFirst(e)) {
            const words = { failed: t("mobile.choices.failed"), fix: t("mobile.choices.tooLongFix") };
            toast({ title: choiceFailure(t, i18n.language, e, words), icon: "x" });
          }
          void query.refetch();
        },
      });
  };
  const write = () =>
    sheet?.open(
      <PromptForm
        title={q.question}
        placeholder={t("mobile.chat.question.placeholder")}
        submitLabel={t("mobile.app.send")}
        keep={`choice:${id}:${d.step}`}
        initial={d.others[d.step] ?? ""}
        limit={{ max: MAX_MESSAGE_LENGTH, fix: t("mobile.choices.tooLongFix") }}
        onSubmit={(text) => {
          sheet?.close();
          pick(other, text.trim());
        }}
      />,
    );
  // Its options numbered, and "Another answer" their last line, as the web's: back on a question answered in words,
  // it is what was written, picked; pressed, the sheet opens again with it.
  const mark = t(a.content.goOn ? "choices.goingWith" : "choices.recommended");
  const options: AskOption[] = q.options.map((o, i) => ({
    label: o.label,
    detail: choiceDetail(o, mark),
    mark: choiceLetter(i),
  }));
  return (
    <AskCard
      id={id}
      kind="question"
      agentId={a.createdBy.id}
      waitsFor={answered ? null : "you"}
      ended={told !== null}
      kindNote={several ? t("mobile.choices.step", { step: d.step + 1, total: questions.length }) : undefined}
      lead={q.question}
      // Close puts the card away here, an × at its first line's end, as the web's. Answered, its room stays.
      close={answered ? "room" : { label: t("mobile.choices.close"), onPress: () => setClosed(true) }}
      body={
        // Not `Locked`: it closes the keyboard, and in a conversation that's the composer's.
        <View style={answer.isPending && styles.sending}>
          <AskChoices
            options={options}
            picked={d.picks[d.step] ?? null}
            busy={answer.isPending}
            readOnly={told !== null}
            onPick={pick}
            other={
              wrote || (sheet && !told)
                ? {
                    label: written ? breaksAfterSlashes(written) : t("ask.otherAnswer"),
                    onPress: write,
                    picked: wrote,
                  }
                : null
            }
            told={told}
          />
        </View>
      }
      // With several questions, Back and Next, keys of one weight: a pick is what answers.
      foot={
        several ? (
          <AskFoot>
            <AskButtons
              primary={
                <Button
                  variant="ghost"
                  size="ask"
                  muted
                  label={t("mobile.choices.next")}
                  disabled={d.step === questions.length - 1 || d.picks[d.step] === null}
                  onPress={() => setDraft(moveStep(d, 1))}
                />
              }
              secondary={
                <Button
                  variant="ghost"
                  size="ask"
                  muted
                  label={t("mobile.choices.back")}
                  disabled={d.step === 0}
                  onPress={() => setDraft(moveStep(d, -1))}
                />
              }
            />
          </AskFoot>
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  // While it loads: as wide as the message, under what comes before it (the files' cards keep the same gap).
  flex: { flex: 1, minWidth: 0 },
  sending: { opacity: 0.6 },
  closed: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 2 },
});
