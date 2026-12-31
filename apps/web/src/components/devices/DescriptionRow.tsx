import { cleanDescription, DEVICE_DESCRIPTION_MAX } from "@agenteschat/client/lib/devices";
import { errorText } from "@agenteschat/client/lib/errors";
import { SettingRow, Textarea } from "@agenteschat/ui";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useTextLimit } from "@/hooks/useTextLimit";
import { useToast } from "@/lib/toast";

/**
 * A device's description ("the build Mac for the iOS app"), which its agents read with its name. Whoever may change
 * the device writes it in place, saved when the field loses focus if it changed; everyone else reads it.
 */
export function DescriptionRow({
  id,
  description,
  editable,
  onSave,
}: {
  id: string;
  description: string;
  editable: boolean;
  onSave: (description: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const limit = useTextLimit(DEVICE_DESCRIPTION_MAX);
  const toast = useToast();
  // Only what is typed here and not saved yet: an untouched field follows what is saved here or elsewhere (another tab,
  // a phone), and a save that fails keeps the words, sent again the next time the field is left.
  const [draft, setDraft] = useState<string | null>(null);
  const sending = useRef<string | null>(null);
  const fieldId = `${id}-field`;
  const save = () => {
    if (draft === null) return;
    const clean = cleanDescription(draft);
    if (clean.length > DEVICE_DESCRIPTION_MAX) return;
    // Shown as saved while its save is on its way: the words stay until the answer, which may be a refusal.
    if (clean === description) return sending.current === null ? setDraft(null) : undefined;
    setDraft(clean);
    sending.current = clean;
    void onSave(clean)
      .then(
        () => {
          setDraft((now) => (now === clean ? null : now));
          toast.show(t("devices.description.saved"));
        },
        (err) => toast.show(errorText(t, err), "error"),
      )
      .finally(() => {
        if (sending.current === clean) sending.current = null;
      });
  };
  return (
    <SettingRow
      id={id}
      title={t("devices.description.title")}
      hint={t("devices.description.hint")}
      htmlFor={editable ? fieldId : undefined}
      status={editable ? undefined : description || t("devices.description.none")}
      under={
        editable ? (
          <Textarea
            id={fieldId}
            rows={2}
            autoGrow
            limit={limit}
            value={draft ?? description}
            placeholder={t("devices.description.placeholder")}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
          />
        ) : undefined
      }
    />
  );
}
