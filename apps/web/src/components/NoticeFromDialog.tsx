import type { NoticeFrom } from "@agenteschat/client";
import { useRoles, useSetNoticeFrom } from "@agenteschat/client";
import {
  coveredByAll,
  inNoticeFrom,
  NOTICE_FROM_KINDS,
  NOTICE_FROM_NOBODY,
  type NoticeFromKind,
  type NoticeFromRow,
  noticeFromCount,
  noticeFromGroups,
  noticeFromPeople,
  noticesNobody,
  noticesPicked,
  presentFrom,
  withNoticeFrom,
} from "@agenteschat/client/lib/notice-from";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import {
  Avatar,
  Button,
  Dialog,
  DialogFooter,
  DialogSearchList,
  GroupHeading,
  Icon,
  Locked,
  RoleMark,
  Segmented,
} from "@agenteschat/ui";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { CheckRow } from "@/components/CheckRow";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";

/** Someone a person may hear from, with their face: a row's in the list, a token's under the level. */
export interface NoticeSubject extends NoticeFromRow {
  face: (where: "row" | "token") => ReactNode;
}

/** Everyone a person may hear from: all people, all agents, then each role, person and agent. Undefined while loading. */
export function useNoticeSubjects(): NoticeSubject[] | undefined {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const roles = useRoles(org.id);
  if (dir.loading || roles.isPending) return undefined;
  const mark = (name: "members" | "agent") => (where: "row" | "token") => (
    <Icon name={name} size={where === "row" ? 20 : 16} />
  );
  return [
    { key: "people", name: t("noticePrefs.from.allPeople"), face: mark("members") },
    ...noticeFromPeople(dir.members.filter((m) => m.userId !== me.user.id)).map(({ person: m, ...row }) => ({
      ...row,
      face: (where: "row" | "token") => (
        <Avatar size={where === "row" ? "sm" : "xs"} name={m.name} imageUrl={m.avatarUrl ?? m.image} />
      ),
    })),
    ...sortRoles((roles.data?.roles ?? []).filter((r) => !isEveryone(r))).map((r) => ({
      key: `r:${r.id}` as const,
      name: r.name,
      detail: t("audience.roleMembers", { count: r.people }),
      face: (where: "row" | "token") => <RoleMark color={r.color} icon={r.icon} size={where === "row" ? 24 : 20} />,
    })),
    { key: "agents", name: t("noticePrefs.from.allAgents"), face: mark("agent") },
    ...dir.agents.map((a) => ({
      key: `a:${a.id}` as const,
      name: a.name,
      detail: a.role,
      face: (where: "row" | "token") => (
        <AgentAvatar agentId={a.id} name={a.name} size={where === "row" ? "sm" : "xs"} />
      ),
    })),
  ];
}

const KIND_NAMES = {
  people: "skills.access.people",
  roles: "skills.access.roles",
  agents: "noticePrefs.group.agents",
} as const;

/**
 * "Receber notificações de": the people, roles and agents whose notifications I want, together, each with a check in
 * one list that a search and their kind narrow (ADR 0071 §8).
 */
export function NoticeFromDialog({
  from,
  subjects,
  onClose,
}: {
  from: NoticeFrom | null | undefined;
  subjects: NoticeSubject[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const save = useSetNoticeFrom(org.id);
  const base = useId();
  const [was] = useState(() => presentFrom(from ?? NOTICE_FROM_NOBODY, new Set(subjects.map((s) => s.key))));
  const [draft, setDraft] = useState(was);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<NoticeFromKind | "all">("all");
  const kinds = noticeFromGroups(subjects, { was }).map((g) => g.kind);
  const groups = noticeFromGroups(subjects, { was, kind: kind === "all" ? undefined : kind, typed: query });
  const submit = () =>
    save.mutate(draft, {
      onSuccess: () => {
        toast.show(t("common.saved"), "success");
        onClose();
      },
      onError: () => toast.show(t("noticePrefs.failed"), "error"),
    });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !save.isPending && onClose()}
      title={t("noticePrefs.from.title")}
      description={t("noticePrefs.from.combine")}
      steady
    >
      <Locked when={save.isPending}>
        <DialogSearchList
          query={query}
          onQueryChange={setQuery}
          searchLabel={t("noticePrefs.from.search")}
          searchPlaceholder={t("noticePrefs.from.search")}
          listLabel={t("noticePrefs.from.title")}
          isEmpty={groups.length === 0}
          emptyText={t("common.noMatch", { q: query.trim() })}
          filter={
            <Segmented<NoticeFromKind | "all">
              size="sm"
              block
              label={t("noticePrefs.from.title")}
              value={kind}
              onValueChange={setKind}
              options={[
                { value: "all", label: t("notifications.filter.all") },
                ...NOTICE_FROM_KINDS.filter((k) => kinds.includes(k)).map((k) => ({
                  value: k,
                  label: t(KIND_NAMES[k]),
                  count: noticesPicked(draft, k),
                })),
              ]}
            />
          }
        >
          <div className="ac-groups">
            {groups.map((g) => (
              <section key={g.kind} aria-labelledby={`${base}-kind-${g.kind}`}>
                <GroupHeading level={3} id={`${base}-kind-${g.kind}`} title={t(KIND_NAMES[g.kind])} />
                {g.rows.map((s) => {
                  const covered = coveredByAll(draft, s.key);
                  return (
                    <CheckRow
                      key={s.key}
                      id={`${base}-${s.key}`}
                      lead={s.face("row")}
                      name={s.name}
                      about={s.detail}
                      checked={covered || inNoticeFrom(draft, s.key)}
                      off={covered}
                      onChange={(on) => setDraft((d) => withNoticeFrom(d, s.key, on))}
                    />
                  );
                })}
              </section>
            ))}
          </div>
        </DialogSearchList>
      </Locked>
      <DialogFooter bar note={<span role="status">{noticeFromCount(t, draft, subjects)}</span>}>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={noticesNobody(draft)} loading={save.isPending} onClick={submit}>
          {t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
