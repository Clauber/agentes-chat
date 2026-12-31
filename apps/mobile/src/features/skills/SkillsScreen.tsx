import {
  type Skill,
  type SkillChange,
  type SkillDraft,
  useDraftSkill,
  useSkillAction,
  useSkillSettings,
  useSkills,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { relativeTime, upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { RIGHT_HAND_DEFAULT, rightHandOf } from "@agenteschat/client/lib/right-hand";
import { skillChangeSays, skillReview, skillsToDecide, skillViewer } from "@agenteschat/client/lib/skill-changes";
import { skillTitle, waitingUpdate } from "@agenteschat/client/lib/skills";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { memo, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useOrg } from "@/providers/org";
import {
  DOCK,
  Dock,
  GroupedList,
  GroupedRow,
  type HeaderMenuItem,
  IconButton,
  ListRow,
  SectionHeader,
  SkeletonList,
  Text,
  useRowSize,
  useTheme,
} from "@/ui";
import { SocialMark } from "@/ui/auth/SocialMarks";
import { router } from "@/ui/navigation";
import { RoomyPage } from "@/ui/RoomyPage";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { CollapsibleSection } from "../chats/HomeSection";
import { useFailed } from "../routines/hooks";
import { chooseAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { FirstUse, LoadFailed, NoMatch, NoneHere } from "../shared/FirstUse";
import { heldRow } from "../shared/held-row";
import { useDirectory, useGrowingList, useMeId, usePullRefresh } from "../shared/hooks";
import { firstOf } from "../shared/logic";
import { PaperScreen } from "../shared/PaperScreen";
import { Loaded, useLatest } from "../shared/parts";
import { useSearchDock } from "../shared/SearchDock";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { ByFace } from "./ChangeCard";
import { DRAFT_AGENTS, type Drafted, DraftTray } from "./DraftTray";
import { installHref } from "./install";
import { LinkTray } from "./LinkTray";
import { knowersOf, SKILLS_INLINE, type SkillGroup, skillGroups, skillRowLine } from "./logic";
import { SkillFace } from "./SkillFace";
import { usePickZip } from "./usePickZip";
import { skillHref, useSkillActs } from "./useSkillActs";
import { useSkillNames } from "./useSkillNames";
import { useWritesGlass } from "./useWritesGlass";
import { useSkillScopes } from "./WhoseRow";

/** The page's address, for a toast to lead back to it. */
const PAGE = "/settings/skills";
/** The rows drawn as the page opens, and as many more each time its end comes near. */
const FIRST = 16;

/**
 * Skills (ADR 0339): what the agents know how to do, each with who knows it and how much it was used this week, the most
 * used first. What waits for the person to decide leads (ADR 0348). The team's own come next, then the person's, then
 * those that came together from a repository, folded under its name. A press opens the skill, and a hold does what is done to one: teaching it to an agent, its name, its
 * text, taking it out.
 *
 * Its glass teaches something new: said in one's own words, the right hand writes the skill, and it is read and given
 * to the agents in a tray (`DraftTray`). A GitHub link and a .zip come in from the bar's "+". Past a handful, the glass
 * holds the search too.
 */
export function SkillsScreen() {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <Skills />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function Skills() {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const { orgId, org } = useOrg();
  const me = useMeId() ?? "";
  const dir = useDirectory();
  const skills = useSkills(orgId);
  const all = skills.data;
  const { splits, admin } = useSkillScopes();
  const settings = useSkillSettings(orgId, admin);
  const action = useSkillAction(orgId);
  const failed = useFailed();
  const sheet = useSheet();
  const acts = useSkillActs();
  const pull = usePullRefresh(() => Promise.allSettled([skills.refetch(), ...(admin ? [settings.refetch()] : [])]));
  const some = (all ?? []).length > 0;
  // The team's library is who manages agents'; anyone keeps skills of their own where the team's are apart.
  const mayTeach = (admin || splits) && !org?.deletion;

  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const search = useSearchDock(t("skills.search"), () => page.current?.scrollTo({ y: 0 }));
  const q = search.q.trim();
  const groups = useMemo(() => skillGroups(all ?? [], me, q), [all, me, q]);

  const hand = rightHandOf(dir.agents);
  const name = hand?.name ?? RIGHT_HAND_DEFAULT.name;
  const write = useDraftSkill(orgId);
  const keep = `teach:${orgId}`;
  const over = useMemo(
    () => (
      <View style={styles.asks}>
        <Text variant="cardTitle">{t(admin ? "skills.teach.ask" : "skills.teach.askMine")}</Text>
        <Text variant="footnote" tone="muted">
          {t("skills.teach.help", agentGrammar(name))}
        </Text>
      </View>
    ),
    [t, admin, name],
  );
  const teach = useWritesGlass<Drafted>({
    agent: hand,
    hint: t("skills.page.teachNew"),
    over,
    keep,
    busy: search.on,
    page: PAGE,
    send: (words) =>
      write
        .mutateAsync({
          words,
          // Written for everybody: it says which apps each of them misses, whoever is chosen then.
          agentIds: dir.agents.slice(0, DRAFT_AGENTS).map((a) => a.id),
          ...(admin ? {} : { personal: true }),
        })
        .then((draft: SkillDraft) => ({ draft, words, told: words, who: [], personal: !admin })),
    wrote: t("skills.teach.wrote"),
    tray: () => <DraftTray at={keep} scopes={splits && admin} />,
  });
  // The glass is the search's until it is left.
  const teachNew = () => {
    search.leave();
    teach.write();
  };
  const finds = (all ?? []).length > SKILLS_INLINE ? search.shape : null;
  const glass =
    search.on || !mayTeach
      ? finds
      : (teach.shape ??
        teach.rest(finds ? <IconButton soft icon="search" label={t("skills.search")} onPress={search.open} /> : null));

  const pickZip = usePickZip();
  const fromZip = async () => {
    const zip = await pickZip();
    if (zip) router.push(installHref.zip({ zip }) as never);
  };
  const add: HeaderMenuItem[] = [
    { icon: "bulb", sf: "lightbulb", label: t("skills.page.teachNew"), onPress: teachNew },
    { icon: "link", sf: "link", label: t("skills.page.fromLink"), onPress: () => sheet.open(<LinkTray />) },
    { icon: "upload", sf: "arrow.up.doc", label: t("skills.page.fromZip"), onPress: () => void fromZip() },
  ];

  // The repositories one opened or folded: they come folded, unless there is nothing but one of them.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (g: SkillGroup) => !g.repo || (groups.length === 1) !== flipped.has(g.key);
  const flip = (key: string) =>
    setFlipped((was) => {
      const next = new Set(was);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const listed = groups.map((g) => ({ ...g, count: g.items.length, items: isOpen(g) ? g.items : [] }));
  const held = listed.reduce((n, g) => n + g.items.length, 0);
  const { rows, more } = useGrowingList(q, FIRST);
  const shown = firstOf(listed, rows);

  const waiting = skillsToDecide(q ? [] : (all ?? []));
  const open = useLatest((s: Skill, change?: string) =>
    router.push(skillHref(s.id, change ? { change } : {}) as never),
  );
  const menu = useLatest((s: Skill) => {
    const items = actsOn(s, me, admin, acts.items(s));
    chooseAction(
      skillTitle(s),
      items.map((item, i) => ({ ...item, ...(i > 0 && item.section === "out" ? { starts: true } : {}) })),
      t("common.cancel"),
    );
  });
  const headOf = (g: SkillGroup) =>
    g.key === "others"
      ? t("skills.personal.others")
      : g.key === "mine"
        ? t("skills.page.mine")
        : waiting.length > 0 || groups.some((other) => other.key === "mine")
          ? t(modeKey(org, "vault.tab.team"))
          : null;
  const rowOf = (s: Skill, among = false) => (
    <SkillRow key={s.id} skill={s} me={me} among={among} admin={admin} onOpen={open} onHold={menu} />
  );
  return (
    <PaperScreen
      title={t("skills.title")}
      pull={pull}
      scroll={page}
      {...(mayTeach
        ? {
            actions: [
              {
                icon: "plus" as const,
                sf: "plus" as const,
                label: t("mobile.new.title"),
                menu: add,
                onPress: () => chooseAction(t("skills.title"), add, t("common.cancel")),
              },
            ],
          }
        : {})}
      {...(held > rows ? { grows: { of: `${q}|${rows}`, more } } : {})}
      {...(glass ? { dock: <Dock shape={glass} />, dockHeight: DOCK.height } : {})}
    >
      {!all ? (
        !skills.isError ? (
          <SkeletonList rows={6} />
        ) : isGone(skills.error) ? (
          // A server from before there were any.
          <NoneHere title={t("skills.unavailable")} />
        ) : (
          <LoadFailed error={skills.error} onRetry={() => void skills.refetch()} size="page" />
        )
      ) : !some ? (
        <FirstUse
          place="skills"
          acts={mayTeach}
          label={t("skills.page.teachNew")}
          onPress={teach.write}
          {...(admin ? {} : { copy: { title: "skills.personal.emptyTitle", text: "skills.personal.emptyText" } })}
        />
      ) : groups.length === 0 ? (
        <NoMatch q={search.q} onClear={search.clear} />
      ) : (
        <>
          {waiting.length > 0 ? (
            <View>
              <SectionHeader title={t("skills.page.waiting")} />
              {waiting.map(({ skill, change }) => (
                <WaitRow key={skill.id} skill={skill} change={change} onOpen={open} />
              ))}
            </View>
          ) : null}
          {shown.map((g) => {
            if (g.repo)
              return (
                <CollapsibleSection
                  key={g.key}
                  title={g.key}
                  count={g.count}
                  mark={<SocialMark provider="github" size={14} color={c.ink} />}
                  collapsed={!isOpen(g)}
                  onToggle={() => flip(g.key)}
                >
                  {g.items.map((s) => rowOf(s, true))}
                </CollapsibleSection>
              );
            const head = headOf(g);
            return (
              <View key={g.key}>
                {head ? <SectionHeader title={head} /> : null}
                {g.items.map((s) => rowOf(s))}
              </View>
            );
          })}
          {!q && held <= rows && settings.data ? (
            <Loaded>
              <View style={styles.learns}>
                <GroupedList>
                  <GroupedRow
                    label={t("skills.agentsImprove")}
                    labelLines={0}
                    hint={{
                      name: t("common.about", { label: t("skills.agentsImprove") }),
                      text: t("skills.agentsImproveHelp"),
                    }}
                    toggle={settings.data.agentsImprove}
                    onPress={() =>
                      action.mutate(
                        { type: "settings", settings: { agentsImprove: !settings.data?.agentsImprove } },
                        { onError: failed },
                      )
                    }
                  />
                </GroupedList>
              </View>
            </Loaded>
          ) : null}
        </>
      )}
    </PaperScreen>
  );
}

/** What may be done to a skill from its row. Somebody else's own is only taken out: who manages agents doesn't read it. */
function actsOn(
  s: Skill,
  me: string,
  admin: boolean,
  acts: ReturnType<ReturnType<typeof useSkillActs>["items"]>,
): HeaderMenuItem[] {
  if (s.ownerUserId && s.ownerUserId !== me) return admin ? [acts.remove] : [];
  const you = skillViewer(s, me, admin);
  return [
    ...(admin || s.ownerUserId === me ? [acts.teach] : []),
    ...(you.level === "edit" ? [acts.rename] : []),
    ...(you.level === "use" ? [] : [acts.edit]),
    ...((you.deletes ?? you.manages) ? [acts.remove] : []),
  ];
}

/** A skill with a change that waits for the reader: whose, and what for or what its evaluation found. */
const WaitRow = memo(function WaitRow({
  skill: s,
  change: c,
  onOpen,
}: {
  skill: Skill;
  change: SkillChange;
  onOpen: (s: Skill, change: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const names = useSkillNames();
  const { avatar } = useRowSize();
  const who = c.by?.type === "agent" ? names.agent(c.by.id) : names.person(c.by?.id ?? "");
  const says = skillReview(t, c, names).find((l) => l.tone === "look")?.text ?? skillChangeSays(t, c);
  const title = skillTitle(s);
  const line = says ? `${who}: ${says}` : who;
  return (
    <ListRow
      onPress={() => onOpen(s, c.id)}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${line}`}
      leading={<ByFace by={c.by} size={avatar} />}
      title={title}
      titleLines={2}
      time={relativeTime(t, i18n.language, c.createdAt)}
      sub={line}
      unread
      dot
    />
  );
});

/**
 * A skill among the others: the faces of who knows it, what it is called, and in a quiet line who they are and how much
 * it was used this week, or that its update waits for the person to choose. Somebody else's own says only whose it is.
 */
const SkillRow = memo(function SkillRow({
  skill: s,
  me,
  among,
  admin,
  onOpen,
  onHold,
}: {
  skill: Skill;
  me: string;
  /** It stands with the team's: one's own is said to be so. */
  among: boolean;
  /** They manage agents. */
  admin: boolean;
  onOpen: (s: Skill) => void;
  onHold: (s: Skill) => void;
}) {
  const { t, i18n } = useTranslation();
  const dir = useDirectory();
  const { avatar } = useRowSize();
  const title = skillTitle(s);
  const theirs = s.ownerUserId && s.ownerUserId !== me ? s.ownerUserId : null;
  const knowers = knowersOf(s, dir.agentById);
  const you = skillViewer(s, me, admin);
  const update = you.answers ? waitingUpdate(s) : null;
  const line = theirs
    ? upperFirst(t("skills.personal.of", { name: dir.nameOf({ type: "person", id: theirs }) }), i18n.language)
    : update
      ? t(update.edited ? "skills.page.chooseVersion" : "skills.waitingChip")
      : skillRowLine(t, i18n.language, s, knowers, among && s.ownerUserId === me);
  return (
    <ListRow
      {...(admin || (!theirs && you.level !== "use") ? heldRow(t("common.more"), () => onHold(s)) : {})}
      onPress={() => (theirs ? onHold(s) : onOpen(s))}
      opens={!theirs}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${line}`}
      leading={
        theirs ? (
          <Face who={{ type: "person", id: theirs }} size={avatar} live={false} />
        ) : (
          <SkillFace skill={s} knowers={knowers} size={avatar} />
        )
      }
      title={title}
      titleLines={2}
      sub={line}
      unread={update !== null}
      dot={update !== null}
    />
  );
});

const styles = StyleSheet.create({
  asks: { gap: SPACE[1], paddingHorizontal: SPACE[2], paddingTop: SPACE[1], paddingBottom: SPACE[2] },
  learns: { marginHorizontal: SCREEN_X, marginTop: SPACE[6] },
});
