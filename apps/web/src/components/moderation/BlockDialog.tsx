import { useSetPersonBlock } from "@agenteschat/client";
import { Button, Dialog, DialogBody, DialogFooter, Icon, type IconName } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./moderation.css";

/**
 * What blocking a person does, said before it is done (ADR 0347): the phone's `BlockForm`. `told`: the place behind it
 * says it is done (our direct conversation, `BlockedNote`), so no toast does.
 */
export function BlockDialog({
  userId,
  name,
  told = false,
  onClose,
}: {
  userId: string;
  name: string;
  told?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const block = useSetPersonBlock(org.id);
  const does: { icon: IconName; line: string; note?: string }[] = [
    { icon: "message", line: t("moderation.block.noContact"), note: t("moderation.block.noContactNote") },
    { icon: "bell", line: t("moderation.block.noMentions", { name }) },
    { icon: "eyeOff", line: t("moderation.block.folded", { name }), note: t("moderation.block.foldedNote") },
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("moderation.block.title", { name })}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogBody>
        <ul className="block-does">
          {does.map(({ icon, line, note }) => (
            <li key={icon} className="ac-iconline">
              <Icon name={icon} size={16} />
              <span>
                {line}
                {note && <span className="block-does__note">{note}</span>}
              </span>
            </li>
          ))}
        </ul>
        <p className="small muted">{t("moderation.block.stays", { name })}</p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="danger"
          disabled={block.isPending}
          loading={block.isPending}
          onClick={() =>
            block.mutate(
              { userId, on: true },
              {
                onSuccess: () => {
                  if (!told)
                    toast.show(t("moderation.block.blocked", { name }), "info", {
                      label: t("moderation.block.undo"),
                      run: () => block.mutate({ userId, on: false }),
                    });
                  onClose();
                },
              },
            )
          }
        >
          {t("moderation.block.confirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
