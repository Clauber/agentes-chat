import { type Routine, useRoutinesBulk } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { confirmAction, type DockShape, useToast } from "@/ui";
import { useOrgId } from "../shared/hooks";
import { picksShape } from "../shared/PicksGlass";
import { errorHaptic, successHaptic } from "../shared/parts";
import { hasFired, isAtWork, isDoneOnce } from "./logic";

export interface RoutinePicks {
  /** Null while the rows open their routines. */
  picked: ReadonlySet<string> | null;
  /** There is one this person may change. */
  may: boolean;
  /** A change to the picked ones is on its way. */
  busy: boolean;
  start: () => void;
  stop: () => void;
  toggle: (id: string) => void;
  /** Picks every one in sight; null once they all are. */
  all: (() => void) | null;
  /** The page's glass while picking. */
  shape: DockShape | null;
}

/**
 * Several of the list's routines picked at once, of those this person may change: Pause (Resume once every one is
 * paused), asked first when it ends a run, and Delete, asked once. One already done is only deleted. The ones that
 * didn't change stay picked, to try again. `showDone`: the ones already done are unfolded, there to be picked too.
 */
export function useRoutinePicks(list: readonly Routine[], showDone: boolean): RoutinePicks {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const bulk = useRoutinesBulk(useOrgId());
  const [picks, setPicks] = useState<ReadonlySet<string> | null>(null);
  const start = useCallback(() => setPicks(new Set()), []);
  const stop = useCallback(() => setPicks(null), []);
  const toggle = useCallback(
    (id: string) =>
      setPicks((now) => {
        const next = new Set(now);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  const mine = list.filter((r) => r.canManage && (showDone || !isDoneOnce(r)));
  // The last one deleted meanwhile, by somebody else too: nothing is left to pick from.
  const picked = mine.length > 0 ? picks : null;
  const chosen = mine.filter((r) => picked?.has(r.id));
  const live = chosen.filter((r) => !hasFired(r));
  const active = live.filter((r) => r.active);

  const change = (to: "paused" | "resumed" | "deleted", some: readonly Routine[]) =>
    void bulk.mutateAsync({ ids: some.map((r) => r.id), to }).then(({ done, failed, error }) => {
      setPicks(failed.length > 0 ? new Set(failed) : null);
      const said = done.length > 0 ? t(`routines.bulk.${to}`, { count: done.length }) : null;
      if (failed.length > 0) {
        errorHaptic();
        const why = errorText(t, error, i18n.language);
        return toast({
          title: t("routines.bulk.failed", { count: failed.length }),
          subtitle: said ? t("common.joinSentences", { a: said, b: why }) : why,
          icon: "x",
        });
      }
      successHaptic();
      const ended = to === "paused" && some.some(isAtWork);
      if (said) toast({ title: said, ...(ended ? { subtitle: t("routines.bulk.runsStopped") } : {}) });
    });
  const switchThem = () => {
    if (active.length === 0) return change("resumed", live);
    if (!active.some(isAtWork)) return change("paused", active);
    confirmAction({
      title: t("routines.bulk.pauseTitle", { count: active.length }),
      text: t("routines.bulk.runsStop"),
      action: t("routines.pause"),
      onConfirm: () => change("paused", active),
    });
  };
  const remove = () => {
    const body = t("routines.bulk.deleteBody");
    confirmAction({
      title: t("routines.bulk.deleteTitle", { count: chosen.length }),
      text: t("common.joinSentences", {
        a: chosen.some(isAtWork) ? t("common.joinSentences", { a: body, b: t("routines.bulk.runsStop") }) : body,
        b: t("common.cantUndo"),
      }),
      action: t("routines.delete"),
      onConfirm: () => change("deleted", chosen),
    });
  };
  const onlyDone = chosen.length > 0 && live.length === 0;
  return {
    picked,
    may: mine.length > 0,
    busy: bulk.isPending,
    start,
    stop,
    toggle,
    all: chosen.length < mine.length ? () => setPicks(new Set(mine.map((r) => r.id))) : null,
    shape: picked
      ? picksShape({
          count: chosen.length,
          said: t("routines.horizon.agentRoutines", { count: chosen.length }),
          hint: t("threads.pickShort"),
          ...(onlyDone
            ? { act: { label: t("routines.delete"), onPress: remove } }
            : {
                act: {
                  label: t(live.length > 0 && active.length === 0 ? "routines.resume" : "routines.pause"),
                  onPress: switchThem,
                },
                others: [{ icon: "trash" as const, label: t("routines.delete"), onPress: remove }],
              }),
          busy: bulk.isPending,
          onClose: stop,
        })
      : null,
  };
}
