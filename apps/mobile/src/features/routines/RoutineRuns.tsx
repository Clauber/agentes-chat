import { type Routine, type RoutineRun, useRoutineRunCalls } from "@agenteschat/client";
import { formatBytes } from "@agenteschat/client/lib/files";
import { capitalize, whenAt } from "@agenteschat/client/lib/format";
import { plainLine } from "@agenteschat/client/lib/markdown";
import { runScriptLine } from "@agenteschat/client/lib/routine-script";
import { runMessageLink, runModels, runOutcome, runPixelStatus } from "@agenteschat/client/lib/routine-view";
import { runCallText } from "@agenteschat/client/lib/routine-webhooks";
import { formatDuration } from "@agenteschat/client/lib/work";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, Fact, Facts, SheetFoot, SheetTitle, SkeletonList, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { SHEET_GAP, SPACE } from "@/ui/rhythm";
import { MessageText } from "../chat/MessageText";
import { chatHref } from "../links/logic";
import { CommandBlock } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { TIMES_MOST, Times, type TimesRow } from "../shared/Times";
import { useSay } from "./hooks";
import { RunScriptLine } from "./RoutineScript";

/** What its agent said of a run, for who may read it. */
const saidIn = (r: Routine, x: RoutineRun) =>
  r.canSeeDetails && (x.status === "reported" || x.status === "silent") ? x.summary.trim() : "";

/**
 * "Últimas vezes": when it ran and, in a line, what came of it: its agent's own words when it had something to tell, else
 * how it went. What more there is to a run opens in a tray over them.
 */
export function RoutineRuns({
  routine: r,
  runs,
  loading,
  none,
}: {
  routine: Routine;
  runs: readonly RoutineRun[];
  loading: boolean;
  /** Said while it never ran. */
  none: string;
}) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const say = useSay();
  const sheet = useSheet();
  const rowOf = (x: RoutineRun): TimesRow => {
    const said = saidIn(r, x);
    const outcome = say(runOutcome(x, (id) => dir.memberById.get(id)?.name ?? null));
    const approval = x.status === "waiting" ? x.approvalId : null;
    const more =
      said || x.link || runScriptLine(t, x.script) || (r.canSeeDetails && runModels(x)) || (r.canManage && x.calls);
    return {
      id: x.id,
      at: x.at,
      words: (x.status === "reported" && plainLine(said, SHOWN)) || outcome,
      danger: runPixelStatus(x.status) === "failed",
      onPress: approval
        ? () => router.push(`/approval/${approval}`)
        : more
          ? () => sheet.open(<RunTray run={x} routine={r} />)
          : undefined,
    };
  };
  return (
    <Times
      title={t("mobile.routines.lastTimes")}
      rows={runs.slice(0, TIMES_MOST).map(rowOf)}
      none={none}
      loading={loading}
    />
  );
}

/**
 * One run, in a tray: when it ran, how it went and how long it took, what its agent said whole, how its habit did it
 * (ADR 0317), the model it thought with, the calls that started it, and at the foot the way to the message it left.
 */
function RunTray({ run: x, routine: r }: { run: RoutineRun; routine: Routine }) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const say = useSay();
  const sheet = useSheet();
  const said = saidIn(r, x);
  const models = r.canSeeDetails ? runModels(x) : "";
  const took = x.finishedAt ? formatDuration(t, Date.parse(x.finishedAt) - Date.parse(x.at)) : null;
  const link = runMessageLink(x);
  return (
    <>
      <SheetTitle
        title={capitalize(whenAt(t, i18n.language, x.at), i18n.language)}
        subtitle={[say(runOutcome(x, (id) => dir.memberById.get(id)?.name ?? null)), took].filter(Boolean).join(" · ")}
      />
      {said ? <MessageText body={said} /> : null}
      <RunScriptLine mark={x.script} />
      {models ? (
        <Facts>
          <Fact icon="brain" label={t("routines.panel.model")} value={models} />
        </Facts>
      ) : null}
      {r.canManage && x.calls ? <RunCalls routine={r} run={x} count={x.calls} /> : null}
      {link ? (
        <SheetFoot>
          <Button
            variant="primary"
            wide
            label={t("routines.openInChat")}
            onPress={() => sheet.close(() => router.push(chatHref(link.channelId, link.threadId, link.messageId)))}
          />
        </SheetFoot>
      ) : null}
    </>
  );
}

/** A webhook run's calls as they were kept, for who manages the routine: read as its tray opens. */
function RunCalls({ routine: r, run: x, count }: { routine: Routine; run: RoutineRun; count: number }) {
  const { t, i18n } = useTranslation();
  const calls = useRoutineRunCalls(useOrgId(), r.id, x.id);
  return (
    <View style={styles.calls}>
      <Text variant="section">{t("routines.runCalls.show", { n: count })}</Text>
      {calls.isError ? (
        <LoadFailed error={calls.error} onRetry={() => void calls.refetch()} />
      ) : !calls.data ? (
        <SkeletonList rows={1} />
      ) : (
        calls.data.map((c) => {
          const text = runCallText(c);
          return (
            <View key={c.n} style={styles.call}>
              <Text variant="footnote" tone="muted">
                {[
                  `${c.method} ${whenAt(t, i18n.language, c.at)}`,
                  formatBytes(i18n.language, c.bytes),
                  ...(c.test ? [t("routines.webhook.callTest")] : []),
                  ...(c.cut ? [t("routines.runCalls.cut")] : []),
                  ...(c.binary ? [t("routines.runCalls.binary")] : []),
                ].join(" · ")}
              </Text>
              {text ? <CommandBlock command={text} copiedTitle={t("routines.runCalls.copied")} /> : null}
            </View>
          );
        })
      )}
    </View>
  );
}

/** The most of a run's words two lines may show. */
const SHOWN = 160;
const styles = StyleSheet.create({
  calls: { gap: SHEET_GAP },
  call: { gap: SPACE[1] },
});
