import {
  type Skill,
  type SkillChangeDetail,
  type SkillDetail,
  type SkillSourceUpdate,
  useApi,
  useProposeSkillChange,
  useSkill,
  useSkillAction,
  useSkillChange,
  useSkills,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { RIGHT_HAND_DEFAULT, rightHandOf } from "@agenteschat/client/lib/right-hand";
import { openSkillChanges, skillVersionRows, skillViewer } from "@agenteschat/client/lib/skill-changes";
import {
  SKILL_UPDATE_TOAST,
  skillBodyToRead,
  skillLine,
  skillRefusalText,
  skillRepo,
  skillTitle,
} from "@agenteschat/client/lib/skills";
import { excerpt } from "@agenteschat/client/lib/text";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  DOCK,
  Dock,
  EmptyState,
  GroupedHeader,
  type HeaderMenuItem,
  Icon,
  PageChip,
  SkeletonList,
  Text,
  useToast,
  useTransitionDone,
} from "@/ui";
import { SocialMark } from "@/ui/auth/SocialMarks";
import { router } from "@/ui/navigation";
import { PAGE_X } from "@/ui/page";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { Folds } from "../chat/FoldedBody";
import { MessageText } from "../chat/MessageText";
import { madeFrom, sendCopy } from "../files/source";
import { openLink } from "../links/open-link";
import { useFailed } from "../routines/hooks";
import { moreAction } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { errorHaptic, goBack, Loaded, successHaptic } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { answersChange, ChangeCard, ChangeFoot } from "./ChangeCard";
import { ProposalTray, type Proposed } from "./ProposalTray";
import { SkillAccessTray } from "./SkillAccessTray";
import { SkillFiles } from "./SkillFiles";
import { SkillAccessList, SkillAgents, SkillVersions } from "./SkillLists";
import { SkillMarked } from "./SkillMarked";
import { SkillTextTray } from "./SkillTextTray";
import { TextWaits } from "./TextWaits";
import { SkillUpdate } from "./UpdateTray";
import { useKnowers } from "./useKnowers";
import { skillHref, useSkillActs } from "./useSkillActs";
import { useSkillNames } from "./useSkillNames";
import { useSkillSaved } from "./useSkillSaved";
import { useWritesGlass } from "./useWritesGlass";

/** What it is for, under its title: whole sentences while they fit. All of it has a place of its own on the page. */
const LINE = 140;
/** How much of its steps shows before "See more": about a screen of them. */
const STEPS = 480;

/**
 * One skill (ADR 0339, 0348): what it teaches, step by step, and under it three lists, the agents that know it, who has
 * access and its versions. What waits to change it stands over the text, is marked in the text itself, and is decided
 * at the page's foot.
 *
 * Its glass asks for a change in one's own words: the right hand writes the text again, and nothing counts until it is
 * read and sent (`ProposalTray`).
 *
 * `teach`: it was just brought in, so a team one that no agent knows yet asks who will. `change`: the change to open on,
 * from a notice.
 */
export function SkillScreen({
  id,
  teach = false,
  change,
}: {
  id: string;
  teach?: boolean;
  change?: string | undefined;
}) {
  return (
    <SheetHostProvider>
      <OneSkill id={id} teach={teach} change={change} />
    </SheetHostProvider>
  );
}

function OneSkill({ id, teach, change }: { id: string; teach: boolean; change: string | undefined }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId() ?? "";
  const dir = useDirectory();
  const names = useSkillNames();
  const sheet = useSheet();
  const skills = useSkills(orgId);
  const skill = useSkill(orgId, id);
  // The list knows its name, who has it and how much it was used: its page opens on them while the text comes.
  const row = skills.data?.find((x) => x.id === id);
  const s: Skill | undefined = skill.data ?? row;
  // Taken out from here, the page is on its way back: it doesn't say so of itself.
  const out = useRef(false);
  const acts = useSkillActs();
  const admin = can(org, "manage_agents");
  const you = skillViewer(s ?? { ownerUserId: null, you: NOTHING }, meId, admin);
  const mayChange = you.level !== "use";
  const title = s ? skillTitle(s) : "";
  const more = useMore(s, you, () => {
    out.current = true;
    goBack();
  });

  // What waits: other people's for who decides, then one's own. A press on another's shows that one.
  const [picked, setPicked] = useState(change);
  const [came, setCame] = useState(change);
  if (change !== came) {
    setCame(change);
    if (change) setPicked(change);
  }
  const open = openSkillChanges(skill.data ?? {});
  const waits = [...open.waiting, ...(open.mine && !open.waiting.includes(open.mine) ? [open.mine] : [])];
  const listed = waits.find((c) => c.id === picked) ?? waits[0] ?? null;
  const read = useSkillChange(orgId, listed?.id ?? null);
  const shown = read.data && read.data.id === listed?.id ? read.data : null;
  const current = shown ?? listed;
  const pull = usePullRefresh(() =>
    Promise.allSettled([skill.refetch(), skills.refetch(), ...(listed ? [read.refetch()] : [])]),
  );
  useFollowed(id, skill.data, open.mine?.status === "checking" ? open.mine.id : null, () => void skill.refetch());
  const editChange =
    shown && (shown.mine ? shown.status !== "checking" : shown.mayDecide)
      ? () => sheet.open(<SkillTextTray id={id} from={shown.after} change={shown} />)
      : undefined;

  const hand = rightHandOf(dir.agents);
  const name = hand?.name ?? RIGHT_HAND_DEFAULT.name;
  const propose = useProposeSkillChange(orgId, id);
  const keep = `ask-skill:${id}`;
  const help = useMemo(
    () => (
      <Text variant="footnote" tone="muted" style={styles.help}>
        {t("skills.one.askPlaceholder")}
      </Text>
    ),
    [t],
  );
  const ask = useWritesGlass<Proposed>({
    agent: hand,
    hint: t("mobile.live.dock.ask", agentGrammar(name)),
    short: t("mobile.live.dock.askShort"),
    over: help,
    keep,
    page: skillHref(id),
    send: (words) => propose.mutateAsync({ words }).then((proposal) => ({ proposal, words })),
    nothing: ({ proposal: p }) =>
      p.body === skill.data?.body && p.description === skill.data.description ? t("skills.one.proposalSame") : null,
    wrote: t("skills.one.proposal", agentGrammar(name)),
    tray: () => <ProposalTray at={keep} id={id} />,
  });
  // One change of one's own at a time, and what waits for the reader is answered first; what is being asked goes on.
  const asks = mayChange && !open.mine && !org?.deletion;
  const foot = current && skill.data && answersChange(current) ? current : null;
  const glass = asks ? (ask.shape ?? (foot ? null : ask.rest())) : null;

  const knowers = useKnowers(s);
  const slid = useTransitionDone();
  const asked = useRef(false);
  // One the reader can't see knows it all the same, though no face here is theirs. An older server has only how many
  // do, in its list.
  const known = knowers.length > 0 || Boolean(s?.agentIds?.length ?? row?.agentsCount);
  const nobody = Boolean(s && you.manages && !s.ownerUserId && dir.agents.length > 0 && !known);
  const focused = useIsFocused();
  // Who opened a tray here first is at something else, or choosing the agents already.
  useEffect(
    () =>
      sheet.subscribe((open) => {
        if (open) asked.current = true;
      }),
    [sheet],
  );
  useEffect(() => {
    // Installed over one read before, what the phone still holds of it says who knew it then.
    const reading = skill.isFetching || skills.isFetching || dir.loading;
    if (!teach || !slid || !focused || !s || reading || asked.current) return;
    asked.current = true;
    if (nobody) acts.teach(s);
  });

  const gone = skill.isError && isGone(skill.error) && !out.current;
  if (!s || gone)
    return (
      <PaperScreen title={gone ? "" : t("skills.page.colSkill")}>
        {gone ? (
          <EmptyState size="page" icon="book" title={t("skills.one.goneTitle")} subtitle={t("skills.one.gone")} />
        ) : skill.isError ? (
          <LoadFailed error={skill.error} onRetry={() => void skill.refetch()} size="page" />
        ) : (
          <SkeletonList rows={4} />
        )}
      </PaperScreen>
    );
  const others = waits
    .filter((c) => c.id !== listed?.id)
    .map(({ id: other, by }) => ({
      id: other,
      by,
      name: by?.type === "agent" ? names.agent(by.id) : names.person(by?.id ?? ""),
      onPress: () => setPicked(other),
    }));
  return (
    <PaperScreen
      title={title}
      subtitle={excerpt(skillLine(s), LINE)}
      chips={hasChips(s, meId) ? <Chips s={s} /> : undefined}
      pull={pull}
      {...(mayChange && !open.mine && skill.data
        ? {
            action: {
              label: t("skills.edit"),
              opens: true,
              onPress: editChange ?? (() => acts.edit(s)),
            },
          }
        : {})}
      {...(more ? { actions: [more] } : {})}
      {...(foot && skill.data && !glass
        ? {
            foot: (
              <ChangeFoot key={foot.id} skill={skill.data} change={foot} onEdit={editChange} onReopened={setPicked} />
            ),
          }
        : { dock: <Dock shape={glass} />, dockHeight: glass ? DOCK.height : 0 })}
    >
      {skill.data ? (
        <Loaded>
          {current ? <ChangeCard key={current.id} skill={skill.data} change={current} others={others} /> : null}
          <Inside s={skill.data} change={shown} waits={Boolean(listed) && !shown && !read.isError} you={you} />
        </Loaded>
      ) : skill.isError ? (
        <LoadFailed error={skill.error} onRetry={() => void skill.refetch()} />
      ) : (
        <TextWaits />
      )}
    </PaperScreen>
  );
}

/** While nothing is known of the skill, nothing may be done to it. */
const NOTHING = { level: "use", manages: false, answers: false } as const;

/** A change of one's own being evaluated: how it ends is said here, where its author waits for it. */
function useFollowed(id: string, s: SkillDetail | undefined, checking: string | null, ended: () => void) {
  const { orgId } = useOrg();
  const says = useSkillSaved();
  const [follow, setFollow] = useState<string | null>(null);
  const [told, setTold] = useState<string | null>(null);
  if (checking && checking !== follow && checking !== told) setFollow(checking);
  const now = useSkillChange(orgId, follow).data;
  useEffect(() => {
    if (!follow || !s || s.id !== id || now?.id !== follow || now.status === "checking") return;
    setFollow(null);
    setTold(follow);
    ended();
    if (now.status !== "applied") return;
    successHaptic();
    says(s, now);
  });
}

/** A team's own skill has none: its page leaves no room for them. */
const hasChips = (s: Skill, meId: string) =>
  Boolean((s.ownerUserId && s.ownerUserId === meId) || (skillRepo(s) && s.sourceUrl));

/** Whether it is one's own, and the repository it came from. */
function Chips({ s }: { s: Skill }) {
  const { t, i18n } = useTranslation();
  const meId = useMeId();
  const repo = skillRepo(s);
  const url = s.sourceUrl;
  return (
    <>
      {s.ownerUserId && s.ownerUserId === meId ? (
        <PageChip
          label={upperFirst(t("skills.page.onlyYours"), i18n.language)}
          leading={(color) => <Icon name="lock" size={18} color={color} />}
        />
      ) : null}
      {repo && url ? (
        <PageChip
          label={repo}
          said={`${t("skills.source.github")}, ${repo}`}
          leading={(color) => <SocialMark provider="github" size={16} color={color} />}
          onPress={() => openLink(url)}
        />
      ) : null}
    </>
  );
}

/** What the page holds once its text came. */
function Inside({
  s,
  change,
  waits,
  you,
}: {
  s: SkillDetail;
  /** The change shown, marked in the text. */
  change: SkillChangeDetail | null;
  /** Its text is on its way. */
  waits: boolean;
  you: ReturnType<typeof skillViewer>;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const me = useMeId();
  const sheet = useSheet();
  const acts = useSkillActs();
  const names = useSkillNames();
  const knowers = useKnowers(s);
  const title = skillTitle(s);
  // Under the title is only its line: here all it says of when to use it, where that is more.
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const said = excerpt(skillLine(s), LINE);
  const when = flat(s.description).replace(/\.$/, "") === flat(said).replace(/\.$/, "") ? null : s.description.trim();
  const { access } = s;
  const openAccess =
    access && !s.ownerUserId
      ? () => sheet.open(<SkillAccessTray s={{ ...s, access }} readOnly={!you.manages} />)
      : undefined;
  return (
    <>
      {you.manages || you.answers ? <SkillUpdate s={s} answers={you.answers} /> : null}
      {waits ? (
        <TextWaits />
      ) : change ? (
        <SkillMarked before={change.before} after={change.after} files={change.files} title={title} />
      ) : (
        <View style={[styles.words, styles.text]}>
          <Folds id={s.body} height={STEPS}>
            <MessageText body={skillBodyToRead(s.body, title)} />
          </Folds>
        </View>
      )}
      {when && !change ? (
        <>
          <View style={styles.heading}>
            <GroupedHeader>{t("skills.description")}</GroupedHeader>
          </View>
          <Text variant="body" style={styles.words} selectable>
            {when}
          </Text>
        </>
      ) : null}
      <SkillFiles s={s} manages={you.manages} />
      <SkillAgents
        s={s}
        knowers={knowers}
        onOpen={can(org, "manage_agents") || s.ownerUserId === me ? () => acts.teach(s) : undefined}
      />
      <SkillAccessList s={s} onOpen={openAccess} />
      <SkillVersions
        rows={skillVersionRows(t, i18n.language, s, names)}
        onOpen={(r) => router.push(skillHref(s.id, { version: r.id }) as never)}
      />
    </>
  );
}

/** What is done to it, in the bar's menu. Who only reads it may take it along. */
function useMore(s: Skill | undefined, you: ReturnType<typeof skillViewer>, gone: () => void) {
  const { t } = useTranslation();
  const api = useApi();
  const { orgId, org } = useOrg();
  const toast = useToast();
  const failed = useFailed();
  const acts = useSkillActs();
  const action = useSkillAction(orgId);
  const refresh = useSkillAction(orgId, { silent: true });
  const [taking, setTaking] = useState(false);
  if (!s) return null;
  const name = skillTitle(s);
  const { rename, remove } = acts.items(s, gone);
  const change = (patch: Pick<Skill, "autoUpdate">) =>
    void action.mutateAsync({ type: "update", id: s.id, patch }).catch(failed);
  const update = async () => {
    try {
      const { status } = (await refresh.mutateAsync({ type: "updateFromSource", id: s.id })) as SkillSourceUpdate;
      successHaptic();
      toast({ title: t(SKILL_UPDATE_TOAST[status], { name }), icon: status === "waiting" ? "info" : "check" });
    } catch (error) {
      errorHaptic();
      toast({ title: skillRefusalText(t, error, can(org, "manage_connectors")), icon: "x" });
    }
  };
  const zip = api.skills.zipUrl?.(orgId, s.id);
  const take = async (url: string) => {
    setTaking(true);
    try {
      const file = `${s.name}.zip`;
      const uri = await madeFrom(url, file);
      successHaptic();
      await sendCopy({ uri, source: { name: file, mime: "application/zip" } });
    } catch (error) {
      failed(error);
    } finally {
      setTaking(false);
    }
  };
  const linked = s.source === "url" && Boolean(s.sourceUrl);
  const items: (HeaderMenuItem | false)[] = [
    you.level === "edit" && rename,
    you.manages &&
      linked && {
        icon: "down",
        sf: "arrow.down.circle",
        label: t("skills.refresh"),
        disabled: refresh.isPending,
        section: "link",
        onPress: () => void update(),
      },
    you.answers &&
      linked && {
        icon: "clock",
        sf: "clock",
        label: t("skills.autoChip"),
        checked: s.autoUpdate ?? false,
        section: "link",
        onPress: () => change({ autoUpdate: !s.autoUpdate }),
      },
    zip !== undefined && {
      icon: "download",
      sf: "square.and.arrow.down",
      label: t("skills.one.download"),
      disabled: taking,
      section: "copy",
      onPress: () => void take(zip),
    },
    (you.deletes ?? you.manages) && remove,
  ];
  return moreAction(
    name,
    items.filter((i) => i !== false),
    { label: t("common.more"), cancel: t("common.cancel") },
  );
}

const styles = StyleSheet.create({
  help: { paddingHorizontal: SPACE[2], paddingTop: SPACE[1], paddingBottom: SPACE[2] },
  heading: { paddingHorizontal: SCREEN_X },
  words: { paddingHorizontal: PAGE_X },
  text: { paddingTop: SPACE[6] },
});
