import {
  type Person,
  type RemovalPreview,
  useApi,
  useCancelSuggestion,
  useMySuggestions,
  usePeople,
  useRemoveMember,
  useRoles,
} from "@agenteschat/client";
import { settingsFrozen } from "@agenteschat/client/lib/deletion";
import { knownErrorText } from "@agenteschat/client/lib/errors";
import { can } from "@agenteschat/client/lib/permissions";
import { removalLines } from "@agenteschat/client/lib/removal";
import { isBelow, leaves, removes } from "@agenteschat/client/lib/roles";
import { matchesWords } from "@agenteschat/ui/search";
import { useQueryClient } from "@tanstack/react-query";
import { memo, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import {
  confirmAction,
  DOCK,
  Dock,
  ListRow,
  PersonAvatar,
  SectionHeader,
  SkeletonList,
  useRowSize,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { RoomyPage } from "@/ui/RoomyPage";
import { openAgentAi } from "../ai/AgentAiScreen";
import { LIST_FIRST } from "../chats/logic";
import { useOpenDm } from "../new/useOpenDm";
import { rolesHref } from "../roles/parts";
import { type ActionChoice, chooseAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { LoadFailed, NoMatch } from "../shared/FirstUse";
import { heldRow } from "../shared/held-row";
import { useGrowingList, useMeId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { errorHaptic, successHaptic, useLatest } from "../shared/parts";
import { useSearchDock } from "../shared/SearchDock";
import { memberActions, memberLine, membersByName, outsideLine, whenWords } from "./logic";

/** What leads each of a person's actions in their row's menu. */
const ACT_ICON = { roles: "shield", leave: "out", remove: "trash" } as const;
/**
 * How long a removal's preview (what goes with the person) is reused: it is read as the finger lands on the row's "…",
 * so Remove confirms at once, and it is read again for any later removal.
 */
const REMOVAL_FRESH_MS = 30_000;

/** The preview of removing someone, as the confirmation reads it. */
const removalQuery = (api: ReturnType<typeof useApi>, orgId: string, userId: string) => ({
  queryKey: ["org", orgId, "removal", userId],
  queryFn: () => api.orgs.removal(orgId, userId),
  staleTime: REMOVAL_FRESH_MS,
});

/** The people are found by their name, their handle and what they are here. */
const found = (m: Person, line: string, q: string) =>
  matchesWords([m.name, m.handle, line, m.outsideOf ?? ""].join(" "), q);

/**
 * People (ADR 0090, ADR 0339): everybody here, in Conversas' own rows, each with what they are (ADR 0085) and, away, when
 * they were last seen. A press opens the conversation with them, and a hold their menu: talking, their roles, taking
 * them out, only what the viewer may do. The glass at the foot looks for one by name or role. The bar's button invites
 * somebody (what waits on whoever invites, the links and the invitations sent are Convites', a screen of its own); a
 * member who may not invite suggests one there instead, and finds first the suggestions still waiting, each to take back.
 */
export function MembersPage() {
  return (
    <RoomyPage>
      <Everybody />
    </RoomyPage>
  );
}

function Everybody() {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const meId = useMeId();
  const people = usePeople(orgId);
  const rolesQ = useRoles(orgId);
  const roles = rolesQ.data?.roles;
  const invites = can(org, "invite_people");
  const list = people.data;
  const remove = useRemoveFlow();
  const openDm = useOpenDm();
  // A pull reads the people and their roles again.
  const pull = usePullRefresh(() => Promise.allSettled([people.refetch(), rolesQ.refetch()]));
  const viewer = { role: org?.role ?? "member", rank: org?.rank, userId: meId ?? "", permissions: org?.permissions };
  // Being deleted, inviting and removing are greyed out, as on the web; leaving stays (the server takes it then too).
  const frozen = settingsFrozen(org, "members");
  // Remover do workspace for whoever may, Sair on one's own row (not the last owner); the server checks it again.
  const removable = (m: Person) =>
    m.userId === meId ? leaves(viewer, list ?? []) : !frozen && removes(viewer, m, roles ?? []);
  // Their cargos (P11): who manages people, for someone below them (or themselves), with a cargo to give.
  const givesCargos = (m: Person) =>
    !frozen && can(org, "manage_members") && isBelow(viewer, m, roles ?? []) && (roles ?? []).some((r) => r.givable);

  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const search = useSearchDock(t("audience.searchPeople"), () => page.current?.scrollTo({ y: 0 }));
  const q = search.q.trim();
  // Sorted and said once per list: the page draws again on every change of anyone's presence.
  const everybody = useMemo(
    () =>
      membersByName(list ?? [], i18n.language).map((m) => ({ m, line: memberLine(t, i18n.language, m, roles ?? []) })),
    [list, roles, t, i18n.language],
  );
  const shown = q ? everybody.filter(({ m, line }) => found(m, line, q)) : everybody;
  // A screenful of people as the page slides in, and as many more each time its end comes near.
  const { rows, more } = useGrowingList(q, LIST_FIRST);

  // What a row's press and its menu do, the same functions for every row and render (the rows are memoized).
  const message = useLatest((m: Person) => void openDm({ userId: m.userId }, { push: true }));
  const menu = useLatest((m: Person) => {
    const mine = m.userId === meId;
    const mayGo = Boolean(removable(m));
    const acts = memberActions(mine, mayGo, givesCargos(m));
    // What goes with them is read as their menu opens: Remove asks at once.
    if (mayGo) void qc.prefetchQuery(removalQuery(api, orgId, m.userId));
    const choices: ActionChoice[] = [
      ...(mine ? [] : [{ icon: "chat" as const, label: t("members.talk"), onPress: () => message(m) }]),
      ...acts.map((a) => ({
        icon: ACT_ICON[a],
        label: t(a === "roles" ? "rolesPage.rolesCta" : a === "leave" ? "members.remove.leave" : "members.remove.item"),
        ...(a === "roles" ? {} : { destructive: true, starts: true }),
        onPress: () => (a === "roles" ? router.push(rolesHref.person(m.userId)) : void remove(m)),
      })),
    ];
    if (choices.length > 0) chooseAction(m.name, choices, t("common.cancel"));
  });
  return (
    <PaperScreen
      title={t("settings.section.membersPersonal")}
      actions={[
        {
          icon: "personAdd",
          sf: "person.badge.plus",
          label: t(invites ? "members.inviteTitle" : "members.suggest.button"),
          disabled: frozen,
          onPress: () => router.push(invites ? "/invite-people" : "/suggest-person"),
        },
      ]}
      pull={pull}
      scroll={page}
      {...(shown.length > rows ? { grows: { of: `${q}|${rows}`, more } } : {})}
      {...(list ? { dock: <Dock shape={search.shape} />, dockHeight: DOCK.height } : {})}
    >
      {invites || q ? null : <Suggestions frozen={frozen} />}
      {list ? (
        shown.length > 0 ? (
          shown
            .slice(0, rows)
            .map(({ m, line }) => (
              <MemberRow
                key={m.userId}
                person={m}
                mine={m.userId === meId}
                line={line}
                press={m.userId !== meId ? message : removable(m) || givesCargos(m) ? menu : null}
                onHold={menu}
              />
            ))
        ) : (
          <NoMatch q={search.q} onClear={search.clear} />
        )
      ) : people.isError ? (
        // A list that didn't load is not a spinner forever: what happened, and the way to ask again (or the pull).
        <LoadFailed error={people.error} onRetry={() => void people.refetch()} size="page" />
      ) : (
        <SkeletonList rows={6} />
      )}
    </PaperScreen>
  );
}

/**
 * A person among the others: their face with its presence, their name (marked as you on one's own row) and their line;
 * for an outside collaborator, whom they work for under it. Drawn again only when what it shows changes.
 */
const MemberRow = memo(function MemberRow({
  person: m,
  mine,
  line,
  press,
  onHold,
}: {
  person: Person;
  mine: boolean;
  line: string;
  /** The conversation with them; on one's own row, which has none, its menu, or nothing where that is empty. */
  press: ((m: Person) => void) | null;
  onHold: (m: Person) => void;
}) {
  const { t } = useTranslation();
  const { avatar } = useRowSize();
  const name = mine ? `${m.name}${t("common.youSuffix")}` : m.name;
  const outside = outsideLine(t, m);
  return (
    <ListRow
      {...(press
        ? {
            ...heldRow(t("common.more"), () => onHold(m)),
            onPress: () => press(m),
            accessibilityRole: "button" as const,
          }
        : {})}
      opens={!mine}
      accessibilityLabel={[name, line, outside].filter(Boolean).join(", ")}
      leading={<Face who={{ type: "person", id: m.userId }} size={avatar} live={false} presence />}
      title={name}
      // A long name wraps: the row is the only place it is read whole.
      titleLines={2}
      sub={outside ? `${line}\n${outside}` : line}
      subLines={0}
    />
  );
});

/**
 * "Remover do workspace" (or "Sair do workspace"): what goes with the person, as the server reads it, in the system's
 * confirmation; then the removal, and the person's own leaving goes back to the start.
 */
export function useRemoveFlow() {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const meId = useMeId();
  const toast = useToast();
  const remove = useRemoveMember(orgId);
  const orgName = org?.name ?? "";
  const failed = (e: unknown) => {
    errorHaptic();
    toast({ title: knownErrorText(t, e, i18n.language) ?? t("mobile.app.failed"), icon: "x" });
  };
  return async (m: Pick<Person, "userId" | "name">) => {
    const mine = m.userId === meId;
    let lines: string[];
    let preview: RemovalPreview;
    try {
      // Read as the finger landed on the "…": the confirmation shows at once, and waits only for a read on its way.
      preview = await qc.fetchQuery(removalQuery(api, orgId, m.userId));
      lines = removalLines(t, preview, { name: m.name, org: orgName, mine, meId: meId ?? "" });
    } catch (e) {
      return failed(e);
    }
    const go = async () => {
      try {
        await remove.mutateAsync(m.userId);
        successHaptic();
        const lost = mine ? undefined : preview.losePlan[0];
        toast({
          title: mine
            ? t("members.remove.left", { org: orgName })
            : t("members.remove.done", { name: m.name, org: orgName }),
          ...(lost ? { action: { label: t("usageCard.chooseBrain"), onPress: () => openAgentAi(lost.id) } } : {}),
        });
        if (mine) router.replace("/");
      } catch (e) {
        failed(e);
      }
    };
    confirmAction({
      title: mine
        ? t("members.remove.leaveTitle", { org: orgName })
        : t("members.remove.title", { name: m.name, org: orgName }),
      text: lines.join("\n\n"),
      action: mine ? t("members.remove.confirmLeave", { org: orgName }) : t("members.remove.confirm", { name: m.name }),
      onConfirm: () => void go(),
    });
  };
}

/** What I suggested and still waits for whoever invites (ADR 0090 §7), each to take back. Nothing with none. */
function Suggestions({ frozen }: { frozen: boolean }) {
  const { t, i18n } = useTranslation();
  const { orgId } = useOrg();
  const toast = useToast();
  const { avatar } = useRowSize();
  const waiting = useMySuggestions(orgId).data ?? [];
  const cancel = useCancelSuggestion(orgId);

  const cancelIt = async (id: string) => {
    try {
      await cancel.mutateAsync(id);
      successHaptic();
      toast({ title: t("members.suggest.cancelled") });
    } catch (e) {
      errorHaptic();
      toast({ title: knownErrorText(t, e, i18n.language) ?? t("mobile.app.failed"), icon: "x" });
    }
  };
  const confirmCancel = (id: string, email: string) =>
    confirmAction({
      title: t("members.suggest.cancelOf", { email }),
      action: t("members.suggest.cancel"),
      onConfirm: () => void cancelIt(id),
    });
  if (waiting.length === 0) return null;
  return (
    <>
      <SectionHeader title={t("members.suggest.mine")} />
      {waiting.map((s) => {
        const sent = t("members.suggest.waiting", { when: whenWords(t, i18n.language, s.createdAt) });
        return (
          <ListRow
            key={s.id}
            leading={<PersonAvatar name={s.email} size={avatar} />}
            title={s.email}
            titleLines={2}
            sub={s.note ? `${sent}\n${s.note}` : sent}
            subLines={0}
            disabled={frozen || cancel.isPending}
            opens={false}
            accessibilityRole="button"
            onPress={() => confirmCancel(s.id, s.email)}
          />
        );
      })}
      <SectionHeader title={t("members.people")} />
    </>
  );
}
