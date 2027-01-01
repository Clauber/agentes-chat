import { type Agent, type Memory, useMemoryAction, useOwnInstructions } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { formatInt } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { ownInstructionRoom } from "@agenteschat/client/lib/memories";
import {
  Button,
  Dialog,
  DialogBody,
  Field,
  InfoHint,
  Locked,
  overLimit,
  SettingRow,
  Textarea,
  useUnsavedInDialog,
} from "@agenteschat/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingLine } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useTextLimit } from "@/hooks/useTextLimit";
import { useToast } from "@/lib/toast";

/**
 * "Your instructions" (ADR 0137): what the viewer told their own right hand to always do, in their DM or here. A row
 * that opens them, on its page and its Instructions and Memory tabs.
 */
export function OwnInstructionsRow({ agent }: { agent: Agent }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const [open, setOpen] = useState(false);
  const count = useOwnInstructions(org.id, agent.id).list?.length;
  return (
    <>
      <SettingRow
        id="rh-instructions"
        title={t("rightHand.instructions.mine")}
        status={t("rightHand.instructions.mineNote")}
        value={count ? formatInt(i18n.language, count) : undefined}
        onOpen={() => setOpen(true)}
      />
      <OwnInstructionsDialog agent={agent} open={open} onOpenChange={setOpen} />
    </>
  );
}

function OwnInstructionsDialog({
  agent,
  open,
  onOpenChange,
}: {
  agent: Agent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { memory, list, add } = useOwnInstructions(org.id, agent.id);
  // Held here, not by the row it changes: a removed row is gone before its toast and its Undo.
  const act = useMemoryAction(org.id, agent.id);
  const [draft, setDraft] = useState("");
  const limit = useTextLimit(ownInstructionRoom(list ?? []));
  const field = useRef<HTMLTextAreaElement>(null);
  // Once it is in, the next one is written in the same field.
  useEffect(() => {
    if (add.isSuccess) field.current?.focus();
  }, [add.isSuccess]);
  const g = agentGrammar(agent.name);
  const title = t("rightHand.instructions.mine");
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      unsaved={draft.trim() !== ""}
      title={title}
      description={t("rightHand.instructions.help", g)}
      descriptionAside={
        <InfoHint name={t("common.about", { label: title })}>{t("rightHand.instructions.hint", g)}</InfoHint>
      }
      closeLabel={t("common.close")}
    >
      <DialogBody>
        <Locked when={add.isPending}>
          <Field label={t("rightHand.instructions.new")} example={t("rightHand.instructions.example")}>
            <Textarea
              ref={field}
              rows={3}
              autoGrow
              limit={limit}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </Field>
        </Locked>
        <span className="agp-row">
          <Button
            variant="primary"
            disabled={!list || !draft.trim() || overLimit(draft, limit)}
            loading={add.isPending}
            onClick={() =>
              add.mutate(draft.trim(), {
                onSuccess: () => {
                  setDraft("");
                  toast.show(t("rightHand.instructions.added", g));
                },
                onError: (e) => toast.show(errorText(t, e), "error"),
              })
            }
          >
            {t("rightHand.instructions.add")}
          </Button>
        </span>
        {!list ? (
          memory.isError ? (
            <ErrorState error={memory.error} onRetry={() => void memory.refetch()} />
          ) : (
            <LoadingLine width={260} />
          )
        ) : list.length === 0 ? (
          <p className="muted">{t("rightHand.instructions.empty", g)}</p>
        ) : (
          <ul className="agp-list agp-mems" aria-label={title}>
            {list.map((m) => (
              <OwnInstruction key={m.id} act={act} m={m} list={list} />
            ))}
          </ul>
        )}
      </DialogBody>
    </Dialog>
  );
}

/** One of them, whole, with Edit in place and Remove (Undo brings it back). */
function OwnInstruction({ act, m, list }: { act: ReturnType<typeof useMemoryAction>; m: Memory; list: Memory[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  useUnsavedInDialog(draft !== null && draft.trim() !== m.text);
  const limit = useTextLimit(ownInstructionRoom(list, m.id));
  const failed = (e: unknown) => toast.show(errorText(t, e), "error");
  if (draft === null)
    return (
      <li className="agp-mem">
        <span className="rh-instruction">{m.text}</span>
        <span className="agp-row">
          <Button
            variant="link"
            // Back from its field, the keyboard goes on from here.
            autoFocus={edited}
            disabled={act.isPending}
            onClick={() => {
              setEdited(true);
              setDraft(m.text);
            }}
          >
            {t("agentPage.memory.edit")}
          </Button>
          <Button
            variant="link"
            disabled={act.isPending}
            onClick={() =>
              act.mutate(
                { type: "archive", id: m.id, archived: true },
                {
                  onSuccess: () =>
                    toast.show(t("rightHand.instructions.removed"), "success", {
                      label: t("agentPage.undo"),
                      run: () => act.mutate({ type: "archive", id: m.id, archived: false }, { onError: failed }),
                    }),
                  onError: failed,
                },
              )
            }
          >
            {t("agentPage.memory.removeRule")}
          </Button>
        </span>
      </li>
    );
  return (
    // An element of its own: the row's Remove would keep the focus this one's Cancel had, and a second Enter removed it.
    <li key="editing" className="agp-mem">
      <Locked when={act.isPending}>
        <Textarea
          rows={3}
          autoGrow
          autoFocus
          limit={limit}
          aria-label={t("rightHand.instructions.edit")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </Locked>
      <span className="agp-row">
        <Button
          size="sm"
          variant="primary"
          disabled={!draft.trim() || overLimit(draft, limit)}
          loading={act.isPending}
          onClick={() =>
            draft.trim() === m.text
              ? setDraft(null)
              : act.mutate(
                  { type: "edit", id: m.id, text: draft.trim(), title: "" },
                  {
                    onSuccess: () => {
                      setDraft(null);
                      toast.show(t("rightHand.instructions.saved"));
                    },
                    onError: failed,
                  },
                )
          }
        >
          {t("agentPage.memory.save")}
        </Button>
        <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => setDraft(null)}>
          {t("agentPage.memory.cancel")}
        </Button>
      </span>
    </li>
  );
}
