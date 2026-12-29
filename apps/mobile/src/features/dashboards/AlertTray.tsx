import { useUpdateWidget, type Widget } from "@agenteschat/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedHeader, Locked, SheetFoot, SheetTitle, TOUCH } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { overLimit, TextArea } from "../shared/TextArea";

/** The longest condition the server takes (ADR 0135). */
const CONDITION = { max: 200 };

/**
 * When a widget warns whoever sets it: "Alert if", in one's own words, or with none when anything is off. Saving it
 * turns it on. One that is on is turned off at the foot, and keeps its words for the next time.
 */
export function AlertTray({ widget: w }: { widget: Pick<Widget, "id" | "alert"> }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const failed = useFailed();
  const update = useUpdateWidget(useOrgId());
  const { enabled, condition } = w.alert;
  const [text, setText] = useState(condition);
  const changed = text.trim() !== condition.trim();
  const leave = useUnsavedGuard(changed);
  const saved = useHoldWhileBusy(update.isPending);
  const save = (alert: Widget["alert"]) =>
    void update.mutateAsync({ widgetId: w.id, alert }).then(() => {
      successHaptic();
      leave();
      saved(sheet.close);
    }, failed);
  return (
    <>
      <SheetTitle title={t("dashboards.newWidget.alert")} subtitle={t("widgets.alert.hint")} />
      <Locked when={update.isPending}>
        <GroupedHeader>{t("widgets.alert.condition")}</GroupedHeader>
        <TextArea
          plain
          scrollEnabled={false}
          value={text}
          onChangeText={setText}
          placeholder={t("widgets.alert.placeholder")}
          accessibilityLabel={t("widgets.alert.condition")}
          limit={CONDITION}
          minHeight={TOUCH}
        />
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={update.isPending}
          disabled={!update.isPending && ((enabled && !changed) || overLimit(text, CONDITION))}
          onPress={() => save({ enabled: true, condition: text.trim() })}
        />
        {enabled ? (
          <Button
            variant="secondary"
            wide
            label={t("connectors.personal.turnOff")}
            disabled={update.isPending}
            onPress={() => save({ enabled: false, condition })}
          />
        ) : null}
      </SheetFoot>
    </>
  );
}
