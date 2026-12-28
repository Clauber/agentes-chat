import { type Routine, type RoutineRun, useRoutineRunCalls } from "@agenteschat/client";
import { formatBytes } from "@agenteschat/client/lib/files";
import { capitalize, whenAt } from "@agenteschat/client/lib/format";
import { plainLine } from "@agenteschat/client/lib/markdown";
import { runScriptLine } from "@agenteschat/client/lib/routine-script";
import { runMessageLink, runModels, runOutcome, runPixelStatus } from "@agenteschat/client/lib/routine-view";
import { runCallText } from "@agenteschat/client/lib/routine-webhooks";
import { formatDuration } from "@agenteschat/client/lib/work";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import {
  Button,
  CHROME_MAX_SCALE,
  Fact,
  Facts,
  GroupedHeader,
  PAGE_X,
  RowPressable,
  SCREEN_X,
  SheetFoot,
  SheetTitle,
  SkeletonList,
  Text,
  TOUCH,
  useReducedMotion,
} from "@/ui";
import { AMONG_OTHERS } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { SHEET_GAP, SPACE } from "@/ui/rhythm";
import { textLineOf } from "@/ui/Text";
import { useFontScale } from "@/ui/text-scale";
import { MessageText } from "../chat/MessageText";
import { chatHref } from "../links/logic";
import { CommandBlock } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId, useWhen } from "../shared/hooks";
import { useSheet } from "../shared/SheetHost";
import { useSay } from "./hooks";
import { RunScriptLine } from "./RoutineScript";

/** Few at first: what one opens a routine to see. The rest come at a press, at most as many as the web's details show. */
const FIRST = 5;
const MOST = 30;

/** What its agent said of a run, for who may read it. */
const saidIn = (r: Routine, x: RoutineRun) =>
  r.canSeeDetails && (x.status === "reported" || x.status === "silent") ? x.summary.trim() : "";

/**
 * "Últimas vezes": when it ran and, in a line, what came of it: its agent's own words when it had something to tell, else
 * how it went. What more there is to a run opens in a tray over them.
 */
export function RoutineRuns({
  routine,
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
  const reduced = useReducedMotion();
  const [all, setAll] = useState(false);
  const shown = runs.slice(0, all ? MOST : FIRST);
  return (
    <View>
      <View style={styles.head}>
        <GroupedHeader>{t("mobile.routines.lastTimes")}</GroupedHeader>
      </View>
      {shown.length === 0 ? (
        loading ? (
          // Loading: the rows' own shape, never a spinner.
          <SkeletonList rows={2} />
        ) : (
          <Text variant="small" tone="muted" style={styles.none}>
            {none}
          </Text>
        )
      ) : null}
      {/* One that ends while the page is open makes its room over the others; what was there when it loaded doesn't. */}
      <LayoutAnimationConfig skipEntering>
        {shown.map((x) => (
          <Animated.View key={x.id} {...(reduced ? {} : AMONG_OTHERS)}>
            <RunRow run={x} routine={routine} />
          </Animated.View>
        ))}
      </LayoutAnimationConfig>
      {!all && runs.length > FIRST ? (
        <View style={styles.more}>
          <Button variant="text" size="sm" muted label={t("channel.long.more")} onPress={() => setAll(true)} />
        </View>
      ) : null}
    </View>
  );
}

function RunRow({ run: x, routine: r }: { run: RoutineRun; routine: Routine }) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const say = useSay();
  const when = useWhen();
  const sheet = useSheet();
  const scale = useFontScale();
  const said = saidIn(r, x);
  const outcome = say(runOutcome(x, (id) => dir.memberById.get(id)?.name ?? null));
  const words = (x.status === "reported" && plainLine(said, SHOWN)) || outcome;
  const approval = x.status === "waiting" ? x.approvalId : null;
  const more =
    approval ||
    said ||
    x.link ||
    runScriptLine(t, x.script) ||
    (r.canSeeDetails && runModels(x)) ||
    (r.canManage && x.calls);
  // Beside large letters the date takes too much of the line.
  const under = scale > CHROME_MAX_SCALE;
  const inside = (
    <>
      <Text variant="footnote" tone="muted" style={under ? null : { width: DATE * scale }}>
        {when.short(x.at)}
      </Text>
      <Text
        variant="small"
        tone={runPixelStatus(x.status) === "failed" ? "danger" : "ink"}
        numberOfLines={under ? undefined : 2}
        style={under ? null : styles.words}
      >
        {words}
      </Text>
    </>
  );
  // The date's small letters stand on the first line of the words.
  const row = [styles.row, under ? styles.under : null];
  const label = `${capitalize(whenAt(t, i18n.language, x.at), i18n.language)}, ${words}`;
  if (!more)
    return (
      <View accessible accessibilityLabel={label} style={row}>
        {inside}
      </View>
    );
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => (approval ? router.push(`/approval/${approval}`) : sheet.open(<RunTray run={x} routine={r} />))}
      lit={{ inset: SPACE[2], corner: SPACE[4] }}
      style={row}
    >
      {inside}
    </RowPressable>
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
/** The dates' column, up to the words. */
const DATE = 72;
const ROW_Y = (TOUCH - textLineOf("small", 1).height) / 2;
const styles = StyleSheet.create({
  head: { paddingHorizontal: SCREEN_X },
  none: { paddingHorizontal: PAGE_X },
  row: { flexDirection: "row", alignItems: "baseline", paddingHorizontal: PAGE_X, paddingVertical: ROW_Y },
  under: { flexDirection: "column", alignItems: "stretch", gap: SPACE[1] },
  words: { flex: 1, minWidth: 0 },
  more: { paddingHorizontal: PAGE_X },
  calls: { gap: SHEET_GAP },
  call: { gap: SPACE[1] },
});
