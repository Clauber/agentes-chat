import { useAskAdmins, useInstallSpeechLocal, useSpeechLocal } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useTranslation } from "react-i18next";
import { Button, Fact, Facts, SheetFoot, SheetTitle, Text, useToast } from "@/ui";

/**
 * The web's `VoiceSetupDialog` as a sheet, on the first hold of the microphone where voice doesn't become text yet:
 * the server's owner chooses it in Settings › Voice on a computer (the phone never runs a model), everyone else asks
 * them or records anyway (the note goes as audio people play). Either way the next hold records.
 */
export function VoiceSetupSheet({
  orgId,
  owner,
  isOwner,
  onDone,
}: {
  orgId: string;
  owner: { userId: string; name: string } | null;
  isOwner: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const askOwner = useAskAdmins(orgId);
  // The owner may set up the model on the server's computer from here: the server downloads and runs it.
  const local = useSpeechLocal(isOwner).data;
  const install = useInstallSpeechLocal();
  const canInstall = local?.fit === "fits" && local.status.state === "off";
  const name = owner?.name ?? null;
  // With the download right here, "choose it on a computer" would contradict the button under it.
  const text = isOwner
    ? t(canInstall ? "voice.setup.ownerText" : "voice.setup.ownerPhone")
    : name
      ? t("voice.setup.memberText", { name })
      : t("voice.setup.memberTextNoName");
  const record = (
    <Button
      variant={canInstall ? "secondary" : "primary"}
      wide
      label={t("voice.setup.recordAnyway")}
      onPress={() => {
        onDone();
        toast({ title: t("voice.holdToRecord"), icon: "mic" });
      }}
    />
  );
  return (
    <>
      <SheetTitle title={t(isOwner ? "voice.setup.ownerTitle" : "voice.setup.memberTitle")} />
      <Text variant="body" tone="ink2">
        {text}
      </Text>
      {canInstall ? (
        <Facts>
          <Fact icon="server" label={t("voice.local.titlePhone")} />
        </Facts>
      ) : null}
      <SheetFoot>
        {canInstall ? (
          <Button
            variant="primary"
            wide
            label={t("voice.local.download")}
            loading={install.isPending}
            onPress={() =>
              install.mutate(undefined, {
                onSuccess: () => {
                  onDone();
                  toast({ title: t("voice.local.downloadingPhone"), icon: "check" });
                },
                onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
              })
            }
          />
        ) : (
          record
        )}
        {canInstall ? record : null}
        {!isOwner && name ? (
          <Button
            variant="secondary"
            wide
            label={t("voice.setup.ask", { name })}
            loading={askOwner.isPending}
            onPress={() =>
              askOwner.mutate(
                { what: "voice" },
                {
                  onSuccess: () => {
                    onDone();
                    toast({ title: t("voice.setup.asked", { name }), icon: "check" });
                  },
                  onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
                },
              )
            }
          />
        ) : null}
      </SheetFoot>
    </>
  );
}
