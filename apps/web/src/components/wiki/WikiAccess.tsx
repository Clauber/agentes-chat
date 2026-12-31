import type { WikiPage, WikiPageSummary } from "@agenteschat/client";
import {
  useRoles,
  useSetWikiFolderAudience,
  useWikiAction,
  useWikiBulk,
  useWikiFolderAudience,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { administers, isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { wikiAudienceOf } from "@agenteschat/client/lib/who-sees";
import {
  OPEN_WIKI_ACCESS,
  sameWikiAccess,
  type WikiAccess,
  type WikiAccessDraft,
  type WikiLevel,
  wikiAccessDraft,
  wikiAccessLimited,
  wikiAccessOf,
  wikiBaseLevels,
  wikiRowCap,
  withAgentsLevel,
} from "@agenteschat/client/lib/wiki";
import {
  accessIn,
  folderAccess,
  pageAccess,
  parentFolder,
  pathSaid,
  type WikiAccessFrom,
  wikiAccessKind,
  wikiReach,
} from "@agenteschat/client/lib/wiki-places";
import {
  AccessDialog,
  type AccessLevel,
  type AccessSubject,
  Avatar,
  AvatarStack,
  Button,
  Icon,
  type IconName,
  OptionList,
  RoleMark,
  Segmented,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { WhoSeesDialog } from "@/components/WhoSees";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { useWiki } from "./WikiActions";
import { bulkLine } from "./WikiBulk";

/** What an access is of: a page, a folder ("" = the whole wiki), or the pages picked in a list. */
export type AccessOf = { page: WikiPageSummary } | { folder: string } | { pages: WikiPageSummary[]; done?: () => void };

/** Who opens an access, among the workspace's people and agents. */
function useReach() {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const roles = useRoles(org.id).data?.roles ?? [];
  return (access: WikiAccess) => wikiReach(access, { members: dir.members, roles, agents: dir.agents });
}

/** An access in two words: "Todos editam", "Todos veem", "Restrita a 6". */
export function useAccessSaid() {
  const { t } = useTranslation();
  const reach = useReach();
  return (access: WikiAccess) => {
    const kind = wikiAccessKind(access);
    if (kind !== "restricted") return t(`wiki.access.${kind}`);
    const { people, agents } = reach(access);
    return t("wiki.access.restricted", { count: people.length + agents.length });
  };
}

/** The access of a page or a folder, and the way to it: the dialog says who, and changes it for whoever may. */
export function AccessButton({ of }: { of: { page: WikiPage } | { folder: string } }) {
  const { t } = useTranslation();
  const { folders, open } = useWiki();
  const said = useAccessSaid();
  const { access } = "page" in of ? pageAccess(of.page, folders) : folderAccess(folders, of.folder);
  const kind = wikiAccessKind(access);
  const icon: IconName = kind === "restricted" ? "lock" : kind === "view" ? "eye" : "audienceEveryone";
  return (
    <Button
      icon={icon}
      title={t("wiki.access.hint")}
      aria-label={t("wiki.access.label", { who: said(access) })}
      onClick={() => open({ what: "access", of })}
    >
      {said(access)}
    </Button>
  );
}

/** "Acesso", for whatever it is of: who opens it and who edits it, and where that comes from. */
export function WikiAccessDialog({ of, onClose }: { of: AccessOf; onClose: () => void }) {
  const { writes, shares } = useWiki();
  if ("pages" in of) return <PagesAccess {...of} onClose={onClose} />;
  if ("folder" in of) return <FolderAccess folder={of.folder} onClose={onClose} />;
  const edits = writes && (of.page as Partial<WikiPage>).canEdit !== false;
  // Whoever edits a page chooses who sees it; its agents and who edits it, who manages roles too.
  if (edits && !shares) return <WhoSeesPage page={of.page} onClose={onClose} />;
  return <PageAccess page={of.page} readOnly={!edits} onClose={onClose} />;
}

/** "Quem vê" on a page: the same three options as a task. Roles already on it stay on a list. */
function WhoSeesPage({ page, onClose }: { page: WikiPageSummary; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const action = useWikiAction(org.id);
  const roleIds = page.audience?.roleIds ?? [];
  return (
    <WhoSeesDialog
      title={t("whoSees.pageTitle")}
      value={page.audience ? { mode: "people", userIds: page.audience.userIds } : { mode: "everyone" }}
      peopleNote={roleIds.length > 0 ? t("whoSees.rolesToo") : undefined}
      saving={action.isPending}
      onClose={onClose}
      onSave={(next, kind) =>
        action.mutate(
          { type: "who", slug: page.slug, audience: wikiAudienceOf(next, roleIds, kind) },
          { onSuccess: onClose, onError: (e) => toast.show(errorText(t, e, i18n.language), "error") },
        )
      }
    />
  );
}

function PageAccess({ page, readOnly, onClose }: { page: WikiPageSummary; readOnly: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { folders } = useWiki();
  const toast = useToast();
  const action = useWikiAction(org.id);
  const now = pageAccess(page, folders);
  return (
    <AccessForm
      title={t("wiki.audienceTitle", { title: page.title })}
      now={now}
      over={{ ...accessIn(folders, page.folder), like: page.folder }}
      onlyThis={t("wiki.access.onlyPage")}
      readOnly={readOnly}
      saving={action.isPending}
      onClose={onClose}
      onSave={(access) =>
        action.mutate(
          { type: "audience", slug: page.slug, access: access ?? { follow: true } },
          {
            onSuccess: () => {
              toast.show(t("wiki.audienceSaved"));
              onClose();
            },
            onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
          },
        )
      }
    />
  );
}

function FolderAccess({ folder, onClose }: { folder: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { folders, shares } = useWiki();
  const toast = useToast();
  const save = useSetWikiFolderAudience(org.id);
  // Only for the agent that wrote most of it, needed once every agent is lowered: the dialog doesn't wait for it.
  const info = useWikiFolderAudience(org.id, folder, shares);
  return (
    <AccessForm
      title={folder ? t("wiki.audienceFolderTitle", { folder: pathSaid(folder) }) : t("wiki.audienceRootTitle")}
      now={folderAccess(folders, folder)}
      over={folder ? { ...accessIn(folders, parentFolder(folder)), like: parentFolder(folder) } : null}
      onlyThis={t("wiki.access.onlyFolder")}
      writerAgentId={info.data?.writerAgentId}
      readOnly={!shares}
      saving={save.isPending}
      onClose={onClose}
      onSave={(access) =>
        save.mutate(
          { folder, access: access ?? OPEN_WIKI_ACCESS },
          {
            onSuccess: () => {
              toast.show(t(folder ? "wiki.audienceFolderSaved" : "wiki.audienceSaved"));
              onClose();
            },
            onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
          },
        )
      }
    />
  );
}

/**
 * One access for the pages picked, or each one's folder's. While theirs differ neither is chosen, so saving never opens
 * a page nobody meant to. A page in a limited folder stays as it was, and is named.
 */
function PagesAccess({ pages, done, onClose }: { pages: WikiPageSummary[]; done?: () => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { folders } = useWiki();
  const toast = useToast();
  const bulk = useWikiBulk(org.id);
  const each = pages.map((p) => pageAccess(p, folders));
  const first = each[0]?.access ?? OPEN_WIKI_ACCESS;
  const same = each.every(({ access }) => sameWikiAccess(wikiAccessDraft(access), wikiAccessDraft(first)));
  return (
    <AccessForm
      title={t("wiki.access.pagesTitle", { count: pages.length })}
      now={same ? { access: first, from: null } : null}
      over="each"
      onlyThis={t("wiki.access.sameForAll")}
      saving={bulk.isPending}
      onClose={onClose}
      onSave={(access) =>
        bulk.mutate(
          { type: "audience", ids: pages.map((p) => p.id), access: access ?? { follow: true } },
          {
            onSuccess: (r) => {
              toast.show(
                [r.count > 0 ? t("wiki.access.pagesSaved", { count: r.count }) : "", bulkLine(t, r)]
                  .filter(Boolean)
                  .join(" "),
                r.failed.length > 0 ? "error" : undefined,
              );
              done?.();
              onClose();
            },
            onError: (e) => toast.show(errorText(t, e, i18n.language), "error"),
          },
        )
      }
    />
  );
}

type Group = "roles" | "users" | "agentRows";
const groupOf = (id: string): Group => (id[0] === "r" ? "roles" : id[0] === "u" ? "users" : "agentRows");
const LEVELS: readonly WikiLevel[] = ["none", "view", "edit"];

/**
 * The one form of the wiki's access. First where it comes from: the same as the folder's, shown and changed there, or
 * its own. Then what everyone may do, then who may beyond that. Inside a limited folder the levels past it are off,
 * each with its reason. The foot says how many open it.
 */
function AccessForm({
  title,
  now,
  over,
  onlyThis,
  writerAgentId,
  readOnly = false,
  saving,
  onSave,
  onClose,
}: {
  title: string;
  /** Null: several that differ, so it starts with nothing chosen. */
  now: WikiAccessFrom | null;
  /**
   * What it may follow: `like` is the folder it is in ("" = the wiki), `from` the one that decides there. `each`: every
   * page its own folder. Null: nothing is over the wiki.
   */
  over: (WikiAccessFrom & { from: string; like: string }) | "each" | null;
  /** Its own access, in the words of what it is. */
  onlyThis: string;
  /** The agent that wrote most of a folder's pages: it keeps editing when every agent is lowered. */
  writerAgentId?: string | null;
  readOnly?: boolean;
  saving: boolean;
  /** Null: it follows what is over it. */
  onSave: (access: WikiAccess | null) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const { open } = useWiki();
  const dir = useDirectory(org.id);
  const roles = useRoles(org.id).data?.roles ?? [];
  const reach = useReach();
  const above = over === "each" ? null : over;
  const [own, setOwn] = useState(now && now.from === null);
  const [draft, setDraft] = useState<WikiAccessDraft>(() => wikiAccessDraft(now?.access ?? OPEN_WIKI_ACCESS));
  const shown = own || !above ? draft : wikiAccessDraft(above.access);
  const cap = wikiAccessDraft(above?.access ?? OPEN_WIKI_ACCESS);
  // An agent unlisted to me has no row here, so nothing would show that it was added.
  const writerId = dir.agents.find((a) => a.id === writerAgentId)?.id;

  const words = {
    none: t("wiki.audienceLevelNone"),
    view: t("wiki.audienceLevelView"),
    edit: t("wiki.audienceLevelEdit"),
  };
  const tooMuch = above?.from
    ? t("wiki.access.closedByFolder", { folder: pathSaid(above.from) })
    : t("wiki.access.closedByWiki");
  const levels = (from: readonly WikiLevel[], closed: (l: WikiLevel) => string | false | undefined) =>
    from.map((value): AccessLevel<WikiLevel> => ({ value, label: words[value], closed: closed(value) || undefined }));
  const baseOf = (group: Group) => (group === "agentRows" ? shown.agents : shown.people);
  const capOf = (group: Group, id: string) =>
    group === "users"
      ? ("edit" as const)
      : group === "roles"
        ? wikiRowCap(cap.people, cap.roles[id])
        : wikiRowCap(cap.agents, cap.agentRows[id]);
  const parts = (s: AccessSubject) => ({ group: groupOf(s.id), id: s.id.slice(2) });
  const subjects: AccessSubject[] = [
    ...sortRoles(roles.filter((r) => !isEveryone(r))).map((r) => ({
      id: `r:${r.id}`,
      name: r.name,
      detail: t("wiki.access.role", {
        count: dir.members.filter((m) => (m.roleIds ?? []).includes(r.id)).length,
      }),
      group: t("wiki.audienceRoles"),
      lead: <RoleMark color={r.color} icon={r.icon} size={32} />,
      leadInList: <RoleMark color={r.color} icon={r.icon} size={24} />,
    })),
    ...dir.members.map((m) => ({
      id: `u:${m.userId}`,
      name: m.name,
      detail: m.email,
      group: t("wiki.audiencePeople"),
      lead: <Avatar kind="person" size="sm" name={m.name} imageUrl={m.image} />,
    })),
    ...dir.agents.map((a) => ({
      id: `a:${a.id}`,
      name: a.name,
      detail:
        a.id === writerId && (draft.agentRows[a.id] ?? "none") !== "none"
          ? t("wiki.audienceWriter")
          : a.role || t("wiki.audienceAgentDetail"),
      group: t("wiki.audienceAgents"),
      lead: <AgentAvatar agent={a} size="sm" name={a.name} />,
    })),
  ];
  /** What one role, person or agent may get: only more than everyone has, and no more than the folder over it lets. */
  const levelsFor = (s: AccessSubject) => {
    const { group, id } = parts(s);
    const base = baseOf(group);
    const most = capOf(group, id);
    if (base === "edit" || most === "none") return [];
    return levels(["view", "edit"], (l) =>
      l === "edit" ? most !== "edit" && tooMuch : base === "view" && t("wiki.access.already"),
    );
  };
  const levelOf = (s: AccessSubject) => {
    const { group, id } = parts(s);
    const value = shown[group][id] ?? "none";
    return value === "none" || (baseOf(group) === "view" && value !== "edit") ? undefined : value;
  };

  const administrators = dir.members.filter((m) => administers(m, roles));
  const listed = (names: string[]) =>
    new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(
      names.length > 3 ? [...names.slice(0, 2), t("wiki.access.more", { count: names.length - 2 })] : names,
    );
  /** Lowered for everyone, whoever chooses stays in: the server refuses an access that leaves them out. */
  const withPeople = (d: WikiAccessDraft, people: WikiLevel): WikiAccessDraft => {
    const mine = dir.members.find((m) => m.userId === me.user.id);
    const stays =
      people === "edit" ||
      administrators.some((m) => m.userId === me.user.id) ||
      d.users[me.user.id] === "edit" ||
      (mine?.roleIds ?? []).some((id) => d.roles[id] === "edit");
    return { ...d, people, ...(stays ? {} : { users: { ...d.users, [me.user.id]: "edit" } }) };
  };
  const everyone = (group: "people" | "agents") => {
    const people = group === "people";
    const open = wikiBaseLevels(cap[group]);
    return {
      id: group,
      name: t(people ? "wiki.access.everyPerson" : "wiki.audienceAgentsAll"),
      detail: t("wiki.access.inWorkspace", { count: people ? dir.members.length : dir.agents.length }),
      lead: <Icon name={people ? "audienceEveryone" : "agent"} size={16} />,
      level: shown[group],
      levels: levels(LEVELS, (l) => !open.includes(l) && tooMuch),
      onChange: (level: WikiLevel) =>
        setDraft((d) => (people ? withPeople(d, level) : withAgentsLevel(d, level, writerId))),
    };
  };

  const access = wikiAccessOf(shown);
  const opens = reach(access);
  const whole = opens.people.length === dir.members.length && opens.agents.length === dir.agents.length;
  const follows = !own && above;
  /** What is over it decides, and it already did: the way to change it is there. */
  const decided = !readOnly && follows && now?.from !== null;
  /** Each page its folder's, or nothing chosen yet: no one access to show. */
  const eachItsOwn = over === "each" && !own;
  const there = above && (wikiAccessLimited(above.access) ? above.from : above.like);
  return (
    <AccessDialog<WikiLevel>
      title={title}
      source={
        over &&
        !readOnly &&
        (above ? (
          <Segmented
            block
            label={t("wiki.access.source")}
            value={own ? "own" : "above"}
            onValueChange={(v) => setOwn(v === "own")}
            options={[
              { value: "above", label: likeWords(above.like) },
              { value: "own", label: onlyThis },
            ]}
          />
        ) : (
          // Rows, not a track: with nothing chosen a track reads as one turned off.
          <OptionList<"above" | "own" | "">
            aria-label={t("wiki.access.source")}
            value={own === null ? "" : own ? "own" : "above"}
            onValueChange={(v) => setOwn(v === "own")}
            options={[
              { value: "above", title: t("wiki.access.likeEach"), description: t("wiki.access.eachText") },
              { value: "own", title: onlyThis, description: t("wiki.access.sameText") },
            ]}
          />
        ))
      }
      description={now ? undefined : t("wiki.access.differ")}
      note={readOnly && above && now?.from !== null ? likeWords(above.like) : undefined}
      sections={{
        title: t(shown.people === "none" || shown.agents === "none" ? "wiki.access.who" : "wiki.access.whoMore"),
        alone: eachItsOwn || (shown.people === "edit" && shown.agents === "edit"),
        always: [
          {
            id: "administrators",
            name: t("wiki.access.administrators"),
            detail: listed(administrators.map((m) => m.name)),
            hint: {
              name: t("common.about", { label: t("wiki.access.administrators") }),
              text: t("wiki.access.always"),
            },
            lead: <Icon name="crown" size={16} />,
            level: words.edit,
          },
        ],
      }}
      base={eachItsOwn ? [] : [everyone("people"), everyone("agents")]}
      subjects={subjects}
      levelOf={levelOf}
      levelsFor={levelsFor}
      onLevelChange={(s, value) => {
        const { group, id } = parts(s);
        setDraft((d) => ({ ...d, [group]: { ...d[group], [id]: value ?? "none" } }));
      }}
      labels={{
        add: t("wiki.access.add"),
        addList: t("wiki.access.add"),
        addSearch: t("wiki.audienceAddSearch"),
        removeOf: (name) => t("common.removeName", { name }),
        levelOf: (name) => t("wiki.audienceLevel", { name }),
        close: t("common.close"),
        cancel: t("common.cancel"),
        save: t("common.save"),
      }}
      footerStart={
        eachItsOwn ? undefined : (
          <span className="wiki-reach">
            {!whole && <Faces people={opens.people} agents={opens.agents} />}
            <span>
              {whole
                ? t(wikiAccessLimited(access) ? "wiki.access.reachAll" : "wiki.access.reachOpen")
                : t("wiki.access.reach", {
                    people: t("wiki.access.reachPeople", { n: opens.people.length, count: dir.members.length }),
                    agents: t("wiki.access.reachAgents", { n: opens.agents.length, count: dir.agents.length }),
                  })}
            </span>
          </span>
        )
      }
      actions={
        decided && there !== null ? (
          <Button onClick={() => open({ what: "access", of: { folder: there } })}>
            {there ? t("wiki.access.changeInFolder", { folder: pathSaid(there) }) : t("wiki.access.changeInWiki")}
          </Button>
        ) : undefined
      }
      readOnly={readOnly || (follows ? "list" : false)}
      saving={saving}
      unset={own === null}
      onSave={() => onSave(own ? access : null)}
      onClose={onClose}
    />
  );

  function likeWords(like: string) {
    return like ? t("wiki.access.likeFolder", { folder: pathSaid(like) }) : t("wiki.access.likeWiki");
  }
}

/** The first few who open it. */
function Faces({ people, agents }: { people: string[]; agents: string[] }) {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  return (
    <AvatarStack>
      {people.slice(0, Math.max(3, 5 - agents.length)).map((id) => {
        const m = dir.memberById.get(id);
        return <Avatar key={id} kind="person" size="xs" name={m?.name ?? "?"} imageUrl={m?.image} />;
      })}
      {agents.slice(0, 2).map((id) => (
        <AgentAvatar key={id} agentId={id} size="xs" name={dir.agentById.get(id)?.name ?? ""} />
      ))}
    </AvatarStack>
  );
}
