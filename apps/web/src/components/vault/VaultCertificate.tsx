import { bytesToBase64 } from "@agenteschat/client/lib/secret-box";
import { type CertificateDraft, certificateFileProblem } from "@agenteschat/client/lib/vault";
import { Field } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileField } from "@/components/FileField";
import { SecretInput } from "@/components/SecretInput";

/** A certificate's file and password, in a new item or in place of a saved one. */
export function CertificateFields({
  value,
  onValue,
  error,
}: {
  value: CertificateDraft;
  onValue: (patch: Partial<CertificateDraft>) => void;
  error?: string | undefined;
}) {
  const { t } = useTranslation();
  const [refused, setRefused] = useState<string | null>(null);
  const pick = async (file: File) => {
    const problem = certificateFileProblem(file.name, file.size);
    if (problem) return setRefused(t(problem));
    try {
      const bytes = await file.arrayBuffer();
      setRefused(null);
      onValue({ fileName: file.name, file: bytesToBase64(bytes) });
    } catch {
      setRefused(t("vault.import.unreadable"));
    }
  };
  return (
    <>
      <FileField
        label={t("vault.field.certificateFile")}
        accept=".pfx,.p12,.pem"
        fileName={value.fileName || null}
        error={refused ?? error}
        onPick={(file) => void pick(file)}
      />
      <Field label={t("vault.field.certificatePassword")}>
        <SecretInput
          value={value.password}
          autoComplete="new-password"
          placeholder={t("vault.field.certificatePasswordPlaceholder")}
          onValue={(password) => onValue({ password })}
          data-1p-ignore
        />
      </Field>
    </>
  );
}
