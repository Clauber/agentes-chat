import { type Channel, useApi } from "@agenteschat/client";
import { useHeldWhile } from "@agenteschat/client/lib/hold";
import { can, makesAgents } from "@agenteschat/client/lib/permissions";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { Button, Dialog, DialogFooter, DialogSearchList, Icon, Locked } from "@agenteschat/ui";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { InviteOfferRow, useInviteDialog, useInviteOffer } from "@/components/invite/InviteDialog";
import { MemberPickerRows, memberOf, type PickKey, RightHandPickRow, useMemberRows } from "@/components/MemberPicker";
import { useNewAgent } from "@/components/new-agent/new-agent-context";
import { useOrg } from "@/components/org-context";

/** Adds people and agents to a channel (searchable, our checkboxes). */
export function AddMembersDialog({
  open,
  onClose,
  onInvite,
  channel,
  exclude,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  /** The invite dialog or a new agent's page takes over: this closes with what opened it. */
  onInvite: () => void;
  channel: Channel;
  exclude: Set<PickKey>;
  onAdded: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<PickKey>>(new Set());
  useEffect(() => {
    if (open) {
      setQ("");
      setSelected(new Set());
    }
  }, [open]);
  const add = useMutation({
    mutationFn: async () => {
      for (const key of selected) await api.chat.addMember(org.id, channel.id, memberOf(key));
    },
    onSuccess: () => {
      onAdded();
      onClose();
    },
  });
  // Who was in before Adicionar, also while it closes: the ones being added keep their rows.
  const rows = useMemberRows(q, useHeldWhile(exclude, add.isPending || !open), undefined, { channel: true });
  // An address nobody here has: invite them to the workspace and this channel (ADR 0090).
  const invite = useInviteOffer(q);
  const inviteDialog = useInviteDialog();
  const newAgent = useNewAgent();
  const navigate = useNavigate();
  const creates = makesAgents(org);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t(modeKey(org, "channelMembers.addTitle"), { channel: channel.name })}
      closeLabel={t("common.close")}
    >
      <Locked when={add.isPending}>
        <DialogSearchList
          query={q}
          onQueryChange={setQ}
          searchLabel={t("channelMembers.addSearch")}
          searchPlaceholder={t("channelMembers.addSearch")}
          isEmpty={false}
          emptyText=""
        >
          {rows.length === 0 && !invite && (
            <p className="ac-dialog__empty">
              {q.trim()
                ? t("channelMembers.addEmpty", { q: q.trim() })
                : t("channelMembers.addEveryone", { org: org.name, channel: channel.name })}
            </p>
          )}
          <RightHandPickRow query={q} />
          <MemberPickerRows
            rows={rows}
            selected={selected}
            onToggle={(key, on) =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (on) next.add(key);
                else next.delete(key);
                return next;
              })
            }
          />
          {invite && <InviteOfferRow email={invite} channel={channel} onPick={onInvite} />}
          {!invite && inviteDialog && can(org, "invite_people") && (
            <button
              type="button"
              className="member-row member-row--add"
              onClick={() => {
                onInvite();
                inviteDialog.open({ channelId: channel.id });
              }}
            >
              <span className="member-row__plus" aria-hidden="true">
                <Icon name="mail" />
              </span>
              {t("shell.invite")}
            </button>
          )}
          {creates && (
            <button
              type="button"
              className="member-row member-row--add"
              onClick={() => {
                onInvite();
                // The new agent's dialog, starting it in this channel too (ADR 0164).
                if (newAgent) newAgent.open({ channelId: channel.id });
                else
                  void navigate({
                    to: "/org/$orgId/agents/new",
                    params: { orgId: org.id },
                    search: { channel: channel.id },
                  });
              }}
            >
              <span className="member-row__plus" aria-hidden="true">
                <Icon name="plus" />
              </span>
              {t("shell.createAgent")}
            </button>
          )}
        </DialogSearchList>
      </Locked>
      <DialogFooter bar>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          disabled={selected.size === 0 || add.isPending}
          loading={add.isPending}
          onClick={() => add.mutate()}
        >
          {t("channelMembers.addConfirm", { count: selected.size })}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
