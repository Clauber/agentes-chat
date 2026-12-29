import { type Routine, useChannels, useRoutineAction } from "@agenteschat/client";
import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { upperFirst } from "@agenteschat/client/lib/format";
import { useTranslation } from "react-i18next";
import type { IconName } from "@/ui";
import { router } from "@/ui/navigation";
import { routineHref } from "../links/logic";
import { useMyZone } from "../routines/hooks";
import { draftInput, draftTarget, TARGET_DM, targetIcon } from "../routines/logic";
import { rulePieces, type SentencePart, sentenceText } from "../routines/sentence";
import { useRoutineSentence } from "../routines/useRoutineSentence";
import { AgentFace } from "../shared/Face";
import { useDirectory, useNow, useOrgId } from "../shared/hooks";
import { CHIP_FACE, type Made, type WriteChip, WriteFoot, type WriteParts } from "./WriteFoot";
import { routineOf, type WritePicks } from "./write";
import { handWhole } from "./written";

/** A routine, under what it has to do: the parts of the sentence it reads as (`useRoutineSentence`), a chip each. */
export function RoutineWrite({ words, reading, picks, base, pick, ask, onWhole, makes, onMake }: WriteParts) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const orgId = useOrgId();
  const dir = useDirectory();
  const channels = useChannels(orgId).data;
  const action = useRoutineAction(orgId);
  const zone = useMyZone();
  const now = new Date(useNow(60_000));
  const usual = { agentId: dir.agents.find(createsRoutinesFor)?.id ?? "", target: channels?.[0]?.id ?? TARGET_DM };
  const routine = routineOf(words, reading, picks, base, usual, { zone, now });
  const { agentId, prompt, rule } = routine;

  const { pieces, presses } = useRoutineSentence({
    routine: undefined,
    draft: routine,
    ask,
    // Its hour comes with the days it has, and its days with a "when" of their own.
    change: ({ kind, rule, agentId, target, report }) =>
      pick({
        ...(rule && kind ? { rule } : {}),
        ...(rule && !kind ? { at: rule.times[0] ?? "" } : {}),
        ...(agentId ? { who: [{ type: "agent", id: agentId }] } : {}),
        ...(target ? { target } : {}),
        ...(report ? { report } : {}),
      } satisfies WritePicks),
    onWay: (way) => onWhole(() => `/routines/new?when=${way}&written=${handWhole("routine", routine)}`),
  });
  const saysDays = reading.every || reading.day ? JSON.stringify([reading.every, reading.day]) : null;
  const saysWho = reading.who[0]?.id ?? null;
  /** What each part is by: a pick, or the words (`told`). */
  const by: Record<SentencePart, { icon: IconName; picked: boolean; told: string | null }> = {
    when: { icon: "calendar", picked: Boolean(picks.rule), told: saysDays },
    days: { icon: "calendar", picked: Boolean(picks.rule), told: saysDays },
    time: { icon: "clock", picked: Boolean(picks.at), told: reading.at },
    agent: { icon: "agent", picked: Boolean(picks.who ?? base.who), told: saysWho },
    where: { icon: targetIcon(draftTarget(routine)), picked: Boolean(picks.target), told: null },
    report: { icon: "bell", picked: Boolean(picks.report), told: null },
  };
  const chips = pieces.flatMap(({ part, text }): WriteChip[] => {
    const press = part && presses[part];
    if (!part || !press) return [];
    const { icon, picked, told } = by[part];
    return [
      {
        key: part,
        label: upperFirst(text, locale),
        name: press.label,
        quiet: !picked && told === null,
        leading: part === "agent" && agentId ? <AgentFace agentId={agentId} size={CHIP_FACE} live={false} /> : icon,
        told: picked ? null : told,
        onPress: press.onPress,
      },
    ];
  });

  const make = (): Made => ({
    words: t("mobile.new.made.routine"),
    sub: `${upperFirst(sentenceText(rulePieces(t, locale, rule)), locale)} · ${dir.nameOf({ type: "agent", id: agentId })}`,
    went: action
      .mutateAsync({ type: "create", input: draftInput(routine) })
      .then((made) => () => router.push(routineHref((made as Routine).id))),
  });
  return (
    <WriteFoot
      chips={[
        ...chips,
        {
          key: "more",
          label: t("common.more"),
          name: t("routines.new"),
          quiet: true,
          leading: "more",
          onPress: () => onWhole(() => `/routines/new?written=${handWhole("routine", routine)}`),
        },
      ]}
      make={prompt && agentId ? make : null}
      makes={makes}
      onMake={onMake}
    />
  );
}
