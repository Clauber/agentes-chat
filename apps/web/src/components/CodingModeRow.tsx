import { type CustomServer, useCustomServerAction } from "@agenteschat/client";
import { CODING_MODES, type CodingMode, codingModeOf } from "@agenteschat/client/lib/coding-mode";
import { errorText } from "@agenteschat/client/lib/errors";
import { Alert, Button, Dialog, DialogBody, DialogFooter, OptionList, SettingRow } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";

/**
 * A coding app's connection → Permissão padrão das threads (ADR 0320, addendum of 2026-12-26): how much the app does alone
 * in the sessions agents start through it, in the connection's own dialog, where the app already is. The other modes
 * save at once, Full access only from its own button, so it is never one stray click. Who can't change the connection
 * reads the row.
 */
export function CodingModeRow({ server, name, editable }: { server: CustomServer; name: string; editable: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const set = useCustomServerAction(org.id).codingMode;
  const [open, setOpen] = useState(false);
  const [picked, pick] = useState<CodingMode | null>(null);
  const current = codingModeOf(server);
  if (!current) return null;
  const saved = (set.isPending ? set.variables?.mode : undefined) ?? current;
  const confirming = picked === "full" && saved !== "full";
  const title = t("coding.mode.title");
  const save = (mode: CodingMode) =>
    set.mutate(
      { id: server.id, mode },
      {
        onSuccess: () => {
          pick(null);
          setOpen(false);
        },
      },
    );
  const choose = (mode: CodingMode) => {
    pick(mode === "full" ? mode : null);
    if (mode !== "full") save(mode);
  };
  const close = (next: boolean) => {
    if (next) return;
    pick(null);
    set.reset();
    setOpen(false);
  };
  return (
    <>
      <SettingRow
        title={title}
        value={t(`coding.mode.${saved}.title`)}
        {...(editable ? { onOpen: () => setOpen(true) } : {})}
      />
      <Dialog
        open={open}
        onOpenChange={close}
        title={title}
        description={name}
        closeLabel={t("common.close")}
        size="sm"
      >
        <DialogBody>
          <OptionList
            aria-label={t("coding.mode.title")}
            value={picked ?? saved}
            disabled={set.isPending}
            onValueChange={choose}
            options={CODING_MODES.map((mode) => ({
              value: mode,
              title: t(`coding.mode.${mode}.title`),
              description: t(`coding.mode.${mode}.description`),
            }))}
          />
          <p className="small muted">{t("coding.mode.approvals")}</p>
          {confirming && <Alert>{t("coding.mode.fullConfirm")}</Alert>}
          {set.error && <Alert>{errorText(t, set.error, i18n.language)}</Alert>}
        </DialogBody>
        {confirming && (
          <DialogFooter>
            <Button onClick={() => pick(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" loading={set.isPending} onClick={() => save("full")}>
              {t("coding.mode.fullAction")}
            </Button>
          </DialogFooter>
        )}
      </Dialog>
    </>
  );
}
