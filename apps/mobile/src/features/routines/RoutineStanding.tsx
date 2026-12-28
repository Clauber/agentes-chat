import type { Routine, RoutineRun } from "@agenteschat/client";
import { managesAgent } from "@agenteschat/client/lib/audience";
import {
  atWorkWords,
  isStoppable,
  routineStateTime,
  routineStateWords,
  stopWordsKey,
  usageContinueBlock,
  usageContinueOffered,
} from "@agenteschat/client/lib/routine-view";
import { type ReactElement, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedList, GroupedRow, Icon, Text, useTheme } from "@/ui";
import { BUTTON_SIZES } from "@/ui/Button";
import { router } from "@/ui/navigation";
import { OnCard } from "@/ui/on-card";
import { SPACE } from "@/ui/rhythm";
import { openSwitchComputer } from "../outages/OutageNotice";
import { useMachineOutages } from "../outages/queries";
import { AgentFace } from "../shared/Face";
import { useDirectory, useEdition, useNamesComputers } from "../shared/hooks";
import { type useRoutineControls, useSay } from "./hooks";
import { fixFor, hasFired, isDoneOnce, isReminder, isRunning, mailTrouble, STATE_ICON } from "./logic";

type Controls = ReturnType<typeof useRoutineControls>;

/**
 * How a routine stands, as a card: what keeps it from running, if something does, with what one may do about it, and
 * its switch. Null where there is neither to say. `waits`: the run of it that waits for a person's yes.
 */
export function useStanding(r: Routine, controls: Controls, waits: RoutineRun | null): ReactElement | null {
  const { t, i18n } = useTranslation();
  const say = useSay();
  const agent = useDirectory().agentById.get(r.agentId);
  const namesComputer = useNamesComputers();
  const outages = useMachineOutages();
  const busy = controls.action.isPending;
  // "Trocar computador": the outage its run waits on, for whoever manages its agent (the server's `canManage`), where
  // people connect their own computers (a Cloud workspace has one).
  const selfHost = useEdition() === "selfhost";
  const machine = r.state === "waiting_computer" ? r.waitingFor?.machineId : undefined;
  const outage =
    selfHost && machine && managesAgent(agent) ? outages.outages.find((o) => o.machineId === machine) : undefined;
  const state = routineStateWords(r, routineStateTime(t, i18n.language, r), namesComputer);
  const paused = r.state === "usage_paused";
  const block = paused ? usageContinueBlock(r) : null;
  const offered = paused && usageContinueOffered(r);
  // Its one-tap fix, "Take over" only for who may make a routine for its agent. Resuming it is the switch's.
  const fix = fixFor(r, agent);
  const action =
    fix && fix !== "resume"
      ? { label: t(`routines.fix.${fix}`), disabled: busy, onPress: () => controls.fix(fix) }
      : outage
        ? { label: t("outage.switch"), onPress: () => openSwitchComputer(outage.machineId) }
        : offered && r.canManage
          ? { label: t("usageCard.continue"), disabled: block !== null || busy, onPress: controls.continueUsage }
          : null;
  const approval = r.state === "waiting_person" ? waits?.approvalId : null;
  const mail = mailTrouble(r);
  const looks = !isDoneOnce(r) && (paused || state.tone === "waiting");
  const switched = r.canManage && !hasFired(r);
  if (!looks && !mail && !switched) return null;
  return (
    <GroupedList>
      {looks ? (
        <GroupedRow
          key="look"
          icon={STATE_ICON[state.icon]}
          label={say(state)}
          labelLines={0}
          {...(paused
            ? { sub: t(`routines.usagePause.${block ?? (offered ? "line" : "lineLimit")}`), subLines: 0 }
            : {})}
          {...(action ? { action } : {})}
          {...(approval ? { chevron: true, onPress: () => router.push(`/approval/${approval}`) } : {})}
        />
      ) : null}
      {mail ? (
        <GroupedRow
          key="mail"
          icon="mail"
          label={mail === "error" ? t("mail.routine.error") : t("mail.routine.needsReconnect")}
          labelLines={0}
        />
      ) : null}
      {switched ? (
        <GroupedRow
          key="active"
          icon="replay"
          label={t("routines.active")}
          toggle={r.active}
          onPress={() => controls.setActive(!r.active)}
        />
      ) : null}
    </GroupedList>
  );
}

/** Pressed, it says so until the routine itself does: at most this long. */
const STARTS_MS = 6000;

/**
 * "Rodar agora", which is what its agent does while a run works, in the very same place: the face at work, what it says
 * and the way to stop it. A run paused at its plan's limit has the way not to run it at all. Null for who only reads it
 * and while there is nothing to run.
 */
export function useRunNow(r: Routine, controls: Controls): ReactElement | null {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const say = useSay();
  const running = isRunning(r);
  const [starts, setStarts] = useState(false);
  useEffect(() => {
    if (!starts) return;
    if (running) return setStarts(false);
    const id = setTimeout(() => setStarts(false), STARTS_MS);
    return () => clearTimeout(id);
  }, [starts, running]);
  if (running)
    return (
      <OnCard.Provider value>
        <View style={[styles.works, { backgroundColor: colors.tonal }]}>
          <AgentFace agentId={r.agentId} size={FACE} mode="run" />
          <Text variant="small" style={styles.words}>
            {say(atWorkWords(r))}
          </Text>
          {r.canManage ? (
            <Button
              variant="secondary"
              size="sm"
              label={t(stopWordsKey(r))}
              disabled={controls.action.isPending}
              onPress={controls.stop}
            />
          ) : null}
        </View>
      </OnCard.Provider>
    );
  // A reminder is its agent's message at an hour, with nothing to run.
  if (!r.canManage || isReminder(r)) return null;
  if (isStoppable(r))
    return (
      <Button
        variant="secondary"
        wide
        label={t(stopWordsKey(r))}
        disabled={controls.action.isPending}
        onPress={controls.stop}
      />
    );
  if (hasFired(r)) return null;
  return (
    <Button
      variant="secondary"
      wide
      leading={(color) => <Icon name="play" size={18} color={color} />}
      label={t("routines.runNow")}
      loading={starts}
      onPress={() => {
        setStarts(true);
        controls.run(() => setStarts(false));
      }}
    />
  );
}

const FACE = 32;
const HEIGHT = BUTTON_SIZES.md.height;
const styles = StyleSheet.create({
  works: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    minHeight: HEIGHT,
    borderRadius: HEIGHT / 2,
    paddingHorizontal: (HEIGHT - FACE) / 2,
    paddingVertical: SPACE[2],
  },
  words: { flex: 1, minWidth: 0 },
});
