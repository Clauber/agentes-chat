import {
  useUpdateWidget,
  useWidget,
  type WidgetDetail,
  widgetSettings,
  widgetSettingsPatch,
} from "@agenteschat/client";
import { useWidgetModeDraft } from "@agenteschat/client/lib/widget-mode";
import { readingLayoutsFor } from "@agenteschat/ui/widgets/look";
import { phoneSpan, sizeToLayout, WIDGET_LIMITS } from "@agenteschat/ui/widgets/spec";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedTextField, Segmented } from "@/ui";
import { useFailed } from "../routines/hooks";
import { Gap, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { useOrgId } from "../shared/hooks";
import { goBack, successHaptic } from "../shared/parts";
import { useAgentLook, useWidgetMode } from "./hooks";
import { LookPicker } from "./LookPicker";
import { MissingScreen, ScheduleRow, SizeRow } from "./parts";
import { WidgetModePicker } from "./WidgetModePicker";
import { WidgetCard } from "./WidgetView";

/** Only who can edit the widget sees its form, when a saved link opens it too. */
export function WidgetEditScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const q = useWidget(useOrgId(), id);
  if (!q.data?.canEdit || org?.deletion || q.data.draft)
    return (
      <MissingScreen
        title={t("widgets.panel.edit")}
        state={q.isLoading ? "loading" : q.isError ? "failed" : "gone"}
        onRetry={() => void q.refetch()}
        gone={t(q.data ? "dashboards.errors.forbidden" : "dashboards.errors.widgetNotFound")}
      />
    );
  return <WidgetForm key={q.data.id} widget={q.data} />;
}

/** Its name, its size, how often it updates and its look, over a preview of them all together. */
function WidgetForm({ widget: w }: { widget: WidgetDetail }) {
  const { t } = useTranslation();
  const failed = useFailed();
  const update = useUpdateWidget(useOrgId());
  const { color } = useAgentLook(w.agentId);
  const [initial] = useState(() => widgetSettings(w));
  const [draft, setDraft] = useState(initial);
  const [onBoard, setOnBoard] = useState(false);
  const display = useWidgetModeDraft(useWidgetMode(w.id));
  const layout = sizeToLayout(draft.size);
  const patch = widgetSettingsPatch(initial, draft);
  const changed = Object.keys(patch).length > 0;
  const dirty = changed || display.dirty;
  const leave = useUnsavedGuard(dirty);
  const ready = dirty && patch.title !== "" && !update.isPending;
  const save = () => {
    if (!ready) return;
    const onSuccess = () => {
      display.save();
      successHaptic();
      leave();
      goBack();
    };
    if (!changed) return onSuccess();
    update.mutate({ widgetId: w.id, ...patch }, { onSuccess, onError: failed });
  };
  return (
    <SettingsPage
      title={t("widgets.panel.edit")}
      action={{ label: t("common.save"), disabled: !ready, onPress: save }}
      locked={update.isPending}
    >
      <Gap />
      <Segmented
        wide
        value={onBoard ? "board" : "expanded"}
        onChange={(value) => setOnBoard(value === "board")}
        items={[
          { key: "expanded", label: t("widgets.panel.expanded") },
          { key: "board", label: t("widgets.panel.onBoard") },
        ]}
      />
      <Gap />
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={onBoard && phoneSpan(layout.w) === 1 ? styles.half : null}
      >
        <WidgetCard
          big={!onBoard}
          boardMode={onBoard ? display.mode : undefined}
          widget={{
            title: draft.title.trim() || w.title,
            kind: w.kind,
            spec: w.spec,
            status: w.status,
            agentId: w.agentId,
            refreshedAt: w.refreshedAt,
            schedule: draft.schedule,
            ...layout,
            wait: w.wait,
            step: w.step ?? null,
            lastRun: w.lastRun ?? null,
            look: draft.look,
          }}
        />
      </View>
      <WidgetModePicker
        mode={display.mode}
        setMode={(mode) => {
          display.setMode(mode);
          setOnBoard(true);
        }}
      />
      <Gap />
      <GroupedList>
        <GroupedTextField
          label={t("widgets.panel.titleLabel")}
          stacked
          value={draft.title}
          onChangeText={(value) => setDraft({ ...draft, title: value })}
          placeholder={t("mobile.dashboards.widget.titlePlaceholder")}
          maxLength={WIDGET_LIMITS.title}
          returnKeyType="done"
        />
        <SizeRow
          value={draft.size}
          onChange={(size) => {
            setDraft({ ...draft, size });
            setOnBoard(true);
          }}
        />
        <ScheduleRow value={draft.schedule} onChange={(schedule) => setDraft({ ...draft, schedule })} />
      </GroupedList>
      <GroupedHeader>{t("widgets.look.label")}</GroupedHeader>
      <LookPicker
        layouts={readingLayoutsFor(w.spec)}
        color={color}
        look={draft.look}
        onChange={(look) => {
          setDraft({ ...draft, look });
          if (display.mode === "clean") setOnBoard(false);
        }}
      />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({ half: { width: "50%", alignSelf: "center" } });
