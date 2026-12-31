import { usePinWidget, type WidgetSchedule } from "@agenteschat/client";
import { chartBlockToWidgetSpec, sizeToLayout, type WidgetSize } from "@agenteschat/ui/widgets/spec";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, GroupedFooter, GroupedList, GroupedRow, Locked, SCREEN_X, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { boardHref } from "../links/logic";
import { useFailed } from "../routines/hooks";
import { Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { pickOne } from "../shared/PickerSheet";
import { goBack, successHaptic } from "../shared/parts";
import { useAgentLook, useDestination } from "./hooks";
import { HOME, pinDraftNow, sizeFor } from "./logic";
import { ScheduleRow, SizeRow } from "./parts";
import { WidgetCard } from "./WidgetView";

/**
 * "Pin to a dashboard", pushed from a message's actions (ADR 0135): the chart as the widget it makes, over which one it
 * is when the message has several, the room it takes, how often its agent redoes it (never, until one says so) and the
 * board it goes on. The charts come from the message's actions (`setPinDraft`), since a route can't carry them: opened
 * without them, it says the chart is gone.
 */
export function PinScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const [draft] = useState(pinDraftNow);
  const look = useAgentLook(draft?.agentId);
  const pin = usePinWidget(useOrgId());
  const to = useDestination(HOME);
  const [index, setIndex] = useState(0);
  // Null until the person picks one: the size follows the chart's kind (`defaultSize`: 2 × 2 for a number).
  const [size, setSize] = useState<WidgetSize | null>(null);
  const [schedule, setSchedule] = useState<WidgetSchedule>("manual");
  const block = draft?.blocks[index] ?? null;
  const chart = block ? chartBlockToWidgetSpec(block) : null;
  if (!draft || !block || !chart)
    return (
      <PaperScreen title={t("widgets.pin.label")}>
        <EmptyState size="panel" icon="chart" title={t("dashboards.errors.blockNotFound")} />
      </PaperScreen>
    );
  const sized = sizeFor(chart.spec.kind, size);
  const redoes = schedule === "manual" ? null : { name: look.name, schedule: t(`widgets.schedulesInline.${schedule}`) };
  const titleOf = (i: number) => chartBlockToWidgetSpec(draft.blocks[i])?.title || String(i + 1);
  const pickChart = async () => {
    const picked = await pickOne({
      title: t("mobile.dashboards.pin.which"),
      value: String(index),
      options: draft.blocks.map((_, i) => ({ key: String(i), label: titleOf(i) })),
    });
    if (picked) setIndex(Number(picked));
  };
  const submit = () => {
    if (!to.at || pin.isPending) return;
    pin.mutate(
      { dashboardId: to.at, messageId: draft.messageId, block, schedule, size: sized },
      {
        onSuccess: () => {
          successHaptic();
          toast({
            title: redoes
              ? t("widgets.pin.doneUpdating", { where: to.name, ...redoes })
              : t("widgets.pin.done", { where: to.name }),
            icon: "check",
            action: { label: t("widgets.pin.open"), onPress: () => router.push(boardHref(to.id ?? undefined)) },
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
      foot={
        <Button
          variant="primary"
          wide
          label={t("dashboards.newWidget.pin")}
          loading={pin.isPending}
          disabled={!to.at}
          onPress={submit}
        />
      }
    >
      <View style={styles.in}>
        <Gap />
        <WidgetCard
          big
          widget={{
            title: chart.title,
            spec: chart.spec,
            status: "ok",
            agentId: draft.agentId,
            refreshedAt: null,
            schedule,
            ...sizeToLayout(sized),
          }}
          footer={null}
        />
        <Gap />
        <Locked when={pin.isPending}>
          <GroupedList>
            {draft.blocks.length > 1 ? (
              <GroupedRow
                label={t("mobile.dashboards.pin.which")}
                value={titleOf(index)}
                menu
                onPress={() => void pickChart()}
              />
            ) : null}
            <SizeRow value={sized} onChange={setSize} />
            <ScheduleRow value={schedule} onChange={setSchedule} pinned />
            <GroupedRow
              label={t("dashboards.newWidget.destination")}
              value={to.name}
              {...(to.pick ? { menu: true, onPress: to.pick } : {})}
            />
          </GroupedList>
          <GroupedFooter>
            {redoes ? t("dashboards.newWidget.pinRedoes", redoes) : t("dashboards.newWidget.pinAsIs")}
          </GroupedFooter>
          {to.error ? <LoadFailed error={to.error} onRetry={() => void to.refetch()} /> : null}
        </Locked>
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({ in: { paddingHorizontal: SCREEN_X } });
