import { usePersonBlocks, useSetPersonBlock, useTakesBlocks } from "@agenteschat/client";
import { formatInt } from "@agenteschat/client/lib/format";
import { Button, Dialog, DialogBody, EmptyState, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useActors } from "@/components/actors";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";

/** Settings › Your account's way to the people I blocked here, with how many there are (ADR 0347). */
export function BlockedPeopleRow() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const takes = useTakesBlocks();
  const count = usePersonBlocks(org.id).data?.userIds.length ?? 0;
  const [open, setOpen] = useState(false);
  if (!takes) return null;
  return (
    <>
      <SettingRow
        id="account-blocked"
        title={t("moderation.block.list")}
        value={count > 0 && formatInt(i18n.language, count)}
        onOpen={() => setOpen(true)}
      />
      {open && <BlockedPeopleDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/** Each person I blocked in this workspace, with the way back. */
function BlockedPeopleDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const actors = useActors();
  const blocks = usePersonBlocks(org.id);
  const block = useSetPersonBlock(org.id);
  const people = blocks.data?.userIds;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("moderation.block.list")}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogBody>
        {people ? (
          people.length ? (
            <SettingRows dialog>
              {people.map((id) => {
                const name = actors.name({ type: "person", id });
                const undoing = block.isPending && block.variables?.userId === id;
                return (
                  <SettingRow key={id} lead={actors.avatar({ type: "person", id }, "sm")} title={name}>
                    <Button
                      size="sm"
                      aria-label={t("moderation.block.undoName", { name })}
                      disabled={block.isPending}
                      loading={undoing}
                      onClick={() => block.mutate({ userId: id, on: false })}
                    >
                      {t("moderation.block.undo")}
                    </Button>
                  </SettingRow>
                );
              })}
            </SettingRows>
          ) : (
            <EmptyState size="inline" icon="block" title={t("moderation.block.none")} />
          )
        ) : blocks.isError ? (
          <ErrorState error={blocks.error} onRetry={() => void blocks.refetch()} />
        ) : (
          <LoadingList count={2} />
        )}
        <p className="small muted">{t("moderation.block.listNote", { workspace: org.name })}</p>
      </DialogBody>
    </Dialog>
  );
}
