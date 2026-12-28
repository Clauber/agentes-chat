import {
  useDashboards,
  useHomeDashboard,
  usePinWidget,
  type WidgetSchedule,
  widgetSizeHint,
} from "@agenteschat/client";
import { chartBlockToWidgetSpec, sizeToLayout, type WidgetSize } from "@agenteschat/ui/widgets/spec";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState, Filters, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, Locked, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { useFailed } from "../routines/hooks";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, successHaptic } from "../shared/parts";
import { useAgentLook } from "./hooks";
import { destinationsOf, HOME, pinDraftNow, realBoardId, sizeFor } from "./logic";
import { closeOptionPick, openOptionPick } from "./option-pick";
import { ScheduleChoice, SizeRow } from "./parts";
import { WidgetCard } from "./WidgetView";

/**
 * "Pin to a dashboard", pushed from a message's actions (ADR 0135): the chart as a widget (which one, when the message
 * has several), whether its agent keeps it updated and how often (or "just pin" as it is), and where it goes (the
 * boards on the app's picker, pushed, as New widget's). "Pin" in the bar. The message's charts come from the actions
 * (`setPinDraft`): a route can't carry them; opened without them, it says the chart is gone.
 */
export function PinScreen() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useFailed();
  const [draft] = useState(pinDraftNow);
  const look = useAgentLook(draft?.agentId);
  const list = useDashboards(orgId);
  const pin = usePinWidget(orgId);
  const [index, setIndex] = useState(0);
  const [keep, setKeep] = useState(false);
  // Null until the person picks one: the size follows the chart's kind (`defaultSize`: 2 × 2 for a number).
  const [size, setSize] = useState<WidgetSize | null>(null);
  const [schedule, setSchedule] = useState<WidgetSchedule>("day");
  const [dest, setDest] = useState(HOME);
  const block = draft?.blocks[index] ?? null;
  const chart = block ? chartBlockToWidgetSpec(block) : null;
  const sized = sizeFor(chart?.spec.kind ?? "bars", size);
  const destinations = destinationsOf(list.data);
  const destination = destinations.find((d) => d.id === dest) ?? (list.data ? destinations[0] : undefined);
  const home = useHomeDashboard(orgId, destination?.id === HOME);
  const target = destination ? realBoardId(destination.id, home.data?.id) : null;
  const where = destination?.home ? t("dashboards.home") : (destination?.title ?? "");
  const ready = Boolean(draft && block && chart && target) && !pin.isPending;
  // The boards' screen writes back here while it is open; leaving ends it.
  useEffect(() => () => closeOptionPick(), []);
  /** Where it goes: the boards, pushed (the choice comes back through `option-pick`). */
  const openDestinations = () => {
    openOptionPick({
      title: t("dashboards.newWidget.destination"),
      value: destination?.id ?? null,
      options: destinations.map((d) => ({
        key: d.id,
        icon: d.home ? "home" : "chart",
        label: d.home ? t("dashboards.home") : (d.title ?? ""),
      })),
      apply: setDest,
    });
    router.push("/option-pick");
  };
  const submit = () => {
    if (!ready || !draft || !block || !target) return;
    const every: WidgetSchedule = keep ? schedule : "manual";
    pin.mutate(
      { dashboardId: target, messageId: draft.messageId, block, schedule: every, size: sized },
      {
        onSuccess: () => {
          successHaptic();
          toast({
            title:
              every === "manual"
                ? t("widgets.pin.done", { where })
                : t("widgets.pin.doneUpdating", {
                    where,
                    name: look.name,
                    schedule: t(`widgets.schedulesInline.${every}`),
                  }),
          });
          goBack();
        },
        onError: failed,
      },
    );
  };
  return (
    <PaperScreen
      title={t("widgets.pin.label")}
      action={{ label: t("dashboards.newWidget.pin"), disabled: !ready, onPress: submit }}
    >
      <View style={styles.in}>
        <Locked when={pin.isPending}>
          {draft && chart ? (
            <>
              <View style={styles.preview}>
                <WidgetCard
                  big
                  widget={{
                    title: chart.title,
                    spec: chart.spec,
                    status: "ok",
                    agentId: draft.agentId,
                    refreshedAt: null,
                    schedule: keep ? schedule : "manual",
                    ...sizeToLayout(sized),
                  }}
                  footer={null}
                />
              </View>
              {draft.blocks.length > 1 ? (
                <>
                  <GroupedHeader>{t("mobile.dashboards.pin.which")}</GroupedHeader>
                  <View style={styles.bleed}>
                    <Filters
                      items={draft.blocks.map((b, i) => ({
                        key: String(i),
                        label: chartBlockToWidgetSpec(b)?.title ?? String(i + 1),
                      }))}
                      value={String(index)}
                      onChange={(k) => setIndex(Number(k))}
                    />
                  </View>
                </>
              ) : null}

              <Gap />
              <GroupedList>
                <SizeRow value={sized} onChange={setSize} />
              </GroupedList>
              <GroupedFooter>{widgetSizeHint(t, sized)}</GroupedFooter>

              <Gap />
              <GroupedList>
                {/* Size, this and where it goes alike: no tiles, as New widget's rows. */}
                <GroupedRow
                  label={t("dashboards.newWidget.keepUpdated")}
                  sub={keep ? t("dashboards.newWidget.steps.redoesHint") : t("dashboards.newWidget.onlyPin")}
                  toggle={keep}
                  onPress={() => setKeep((v) => !v)}
                />
              </GroupedList>
              {keep ? (
                <>
                  <Gap />
                  <View style={styles.bleed}>
                    <ScheduleChoice value={schedule} onChange={setSchedule} without="manual" />
                  </View>
                  <GroupedFooter>
                    {t("dashboards.newWidget.steps.redoes", {
                      name: look.name,
                      schedule: t(`widgets.schedulesInline.${schedule}`),
                    })}
                  </GroupedFooter>
                </>
              ) : null}

              <Gap />
              <GroupedList>
                {/* With My Home alone, nothing to pick: the row says where it goes. */}
                {list.isError && !list.data ? (
                  <LoadFailed error={list.error} onRetry={() => void list.refetch()} />
                ) : (
                  <GroupedRow
                    label={t("dashboards.newWidget.destination")}
                    value={where}
                    {...(destinations.length > 1 ? { chevron: true, onPress: openDestinations } : {})}
                  />
                )}
              </GroupedList>
            </>
          ) : (
            <EmptyState size="panel" icon="chart" title={t("dashboards.errors.blockNotFound")} />
          )}
        </Locked>
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: 16 },
  preview: { paddingTop: 4 },
  bleed: { marginHorizontal: -16 },
});
