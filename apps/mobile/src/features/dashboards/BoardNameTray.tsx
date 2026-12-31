import { type Dashboard, useUpdateDashboard } from "@agenteschat/client";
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
import { BOARD_ABOUT, BOARD_NAME } from "./logic";

/** A board's name and what it is for, which the page says under it. */
export function BoardNameTray({ board }: { board: Dashboard }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const failed = useFailed();
  const update = useUpdateDashboard(useOrgId());
  const [title, setTitle] = useState(board.title);
  const [about, setAbout] = useState(board.about);
  const changed = title.trim() !== board.title || about.trim() !== board.about;
  const leave = useUnsavedGuard(changed);
  const saved = useHoldWhileBusy(update.isPending);
  const save = () =>
    void update.mutateAsync({ dashboardId: board.id, title: title.trim(), about: about.trim() }).then(() => {
      successHaptic();
      leave();
      saved(sheet.close);
    }, failed);
  const off = !changed || !title.trim() || overLimit(title, BOARD_NAME) || overLimit(about, BOARD_ABOUT);
  return (
    <>
      <SheetTitle title={t("dashboards.rename")} />
      <Locked when={update.isPending}>
        <GroupedHeader>{t("dashboards.create.name")}</GroupedHeader>
        <TextArea
          plain
          autoFocus
          scrollEnabled={false}
          value={title}
          onChangeText={setTitle}
          placeholder={t("dashboards.create.namePlaceholder")}
          accessibilityLabel={t("dashboards.create.name")}
          limit={BOARD_NAME}
          minHeight={TOUCH}
        />
        <GroupedHeader>{t("dashboards.about")}</GroupedHeader>
        <TextArea
          plain
          scrollEnabled={false}
          value={about}
          onChangeText={setAbout}
          placeholder={t("dashboards.aboutPlaceholder")}
          accessibilityLabel={t("dashboards.about")}
          limit={BOARD_ABOUT}
          minHeight={TOUCH}
        />
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={update.isPending}
          disabled={!update.isPending && off}
          onPress={save}
        />
      </SheetFoot>
    </>
  );
}
