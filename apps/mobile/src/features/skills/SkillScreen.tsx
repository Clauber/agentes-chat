import {
  type Skill,
  type SkillDetail,
  type SkillSourceUpdate,
  useApi,
  useProposeSkillChange,
  useSkill,
  useSkillAction,
  useSkillSettings,
  useSkills,
} from "@agenteschat/client";
import { isGone } from "@agenteschat/client/lib/errors";
import { namesText, upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { can } from "@agenteschat/client/lib/permissions";
import { RIGHT_HAND_DEFAULT, rightHandOf } from "@agenteschat/client/lib/right-hand";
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
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  DOCK,
  Dock,
  EmptyState,
  FacePile,
  GroupedHeader,
  type HeaderMenuItem,
  Icon,
  PageChip,
  SkeletonList,
  Text,
  useChipGround,
  useFontScale,
  useToast,
  useTransitionDone,
} from "@/ui";
import { SocialMark } from "@/ui/auth/SocialMarks";
import { PAGE_X } from "@/ui/page";
import { SCREEN_X, SPACE } from "@/ui/rhythm";
import { textLineOf } from "@/ui/Text";
import { Folds } from "../chat/FoldedBody";
import { MessageText } from "../chat/MessageText";
import { madeFrom, sendCopy } from "../files/source";
import { openLink } from "../links/open-link";
import { useFailed } from "../routines/hooks";
import { moreAction } from "../settings/parts";
import { AgentFace } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useMeId, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { errorHaptic, goBack, Loaded, successHaptic } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { TextBones } from "../shared/TextBones";
import { ProposalTray, type Proposed } from "./ProposalTray";
import { SkillFiles } from "./SkillFiles";
import { SkillChanges, SkillUses } from "./SkillTimes";
import { SkillUpdate } from "./UpdateTray";
import { useKnowers } from "./useKnowers";
import { skillHref, useSkillActs } from "./useSkillActs";
import { useWritesGlass } from "./useWritesGlass";

/** The faces of who knows it, in their chip, and how many of them there is room for. */
const FACE = 22;
const FACES = 3;
/** What it is for, under its title: whole sentences while they fit. All of it has a place of its own on the page. */
const LINE = 140;
/** How much of its steps shows before "See more": about a screen of them. */
const STEPS = 480;

/**
 * One skill (ADR 0339): what it teaches, step by step, over what it is for, the files it uses, where it was used and
 * what changed in it. Who knows it, how much it was used and where it came from are its chips. What one does to it is in
 * the bar's menu and, for its text, beside the heading of its steps.
 *
 * Its glass asks for a change in one's own words: the right hand writes the text again, and nothing counts until it is
 * read and applied (`ProposalTray`).
 *
 * `teach`: it was just brought in, so a team one that no agent knows yet asks who will.
 */
export function SkillScreen({ id, teach = false }: { id: string; teach?: boolean }) {
  return (
    <SheetHostProvider>
      <OneSkill id={id} teach={teach} />
    </SheetHostProvider>
  );
}

function OneSkill({ id, teach }: { id: string; teach: boolean }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId();
  const dir = useDirectory();
  const skills = useSkills(orgId);
  const skill = useSkill(orgId, id);
  const pull = usePullRefresh(() => Promise.allSettled([skill.refetch(), skills.refetch()]));
  // The list knows its name, who has it and how much it was used: its page opens on them while the text comes.
  const listed = skills.data?.find((x) => x.id === id);
  const s: Skill | undefined = skill.data ?? listed;
  // Taken out from here, the page is on its way back: it doesn't say so of itself.
  const out = useRef(false);
  const acts = useSkillActs();
  const manages = s ? (s.ownerUserId ? s.ownerUserId === meId : can(org, "manage_agents")) : false;
  const title = s ? skillTitle(s) : "";
  const more = useMore(s, manages, () => {
    out.current = true;
    goBack();
  });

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
    send: (words) => propose.mutateAsync(words).then((proposal) => ({ proposal, words })),
    nothing: ({ proposal: p }) =>
      p.body === skill.data?.body && p.description === skill.data.description ? t("skills.one.proposalSame") : null,
    wrote: t("skills.one.proposal", agentGrammar(name)),
    tray: () => <ProposalTray at={keep} id={id} />,
  });
  const glass = manages && !org?.deletion ? (ask.shape ?? ask.rest()) : null;

  const knowers = useKnowers(s);
  const slid = useTransitionDone();
  const asked = useRef(false);
  // One the reader can't see knows it all the same, though no face here is theirs. An older server has only how many
  // do, in its list.
  const known = knowers.length > 0 || Boolean(s?.agentIds?.length ?? listed?.agentsCount);
  const nobody = Boolean(s && manages && !s.ownerUserId && dir.agents.length > 0 && !known);
  const focused = useIsFocused();
  const sheet = useSheet();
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
  return (
    <PaperScreen
      title={title}
      subtitle={excerpt(skillLine(s), LINE)}
      chips={<Chips s={s} manages={manages} onAgents={() => acts.teach(s)} />}
      pull={pull}
      {...(more ? { actions: [more] } : {})}
      dock={<Dock shape={glass} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      {skill.data ? (
        <Loaded>
          <Inside s={skill.data} manages={manages} onEdit={() => acts.edit(s)} />
        </Loaded>
      ) : skill.isError ? (
        <LoadFailed error={skill.error} onRetry={() => void skill.refetch()} />
      ) : (
        <Bones />
      )}
    </PaperScreen>
  );
}

/** Who knows it, how much it was used this week, whether it is one's own, and the repository it came from. */
function Chips({ s, manages, onAgents }: { s: Skill; manages: boolean; onAgents: () => void }) {
  const { t, i18n } = useTranslation();
  const meId = useMeId();
  const dir = useDirectory();
  const ground = useChipGround();
  const knowers = useKnowers(s);
  const uses = s.weekUses ?? 0;
  const repo = skillRepo(s);
  const url = s.sourceUrl;
  const names = namesText(
    t,
    knowers.map((a) => a.name),
  );
  return (
    <>
      {dir.loading ? null : knowers.length > 0 ? (
        <PageChip
          label={names}
          said={`${t("skills.one.who")}, ${names}`}
          leading={
            <FacePile size={FACE} ground={ground}>
              {knowers.slice(0, FACES).map((a) => (
                <AgentFace key={a.id} agentId={a.id} size={FACE} live={false} />
              ))}
            </FacePile>
          }
          onPress={manages ? onAgents : undefined}
        />
      ) : manages && dir.agents.length > 0 ? (
        <PageChip
          strong
          label={t("skills.agents.choose")}
          leading={(color) => <Icon name="agent" size={18} color={color} />}
          onPress={onAgents}
        />
      ) : (
        <PageChip label={t("skills.one.nobody")} />
      )}
      {uses > 0 ? (
        <PageChip
          label={t("skills.agentTab.week", { count: uses })}
          leading={(color) => <Icon name="chart" size={18} color={color} />}
        />
      ) : null}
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
function Inside({ s, manages, onEdit }: { s: SkillDetail; manages: boolean; onEdit: () => void }) {
  const { t } = useTranslation();
  // Under the title is only its line: here all it says of when to use it, where that is more.
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const said = excerpt(skillLine(s), LINE);
  const when = flat(s.description).replace(/\.$/, "") === flat(said).replace(/\.$/, "") ? null : s.description.trim();
  return (
    <>
      {manages ? <SkillUpdate s={s} /> : null}
      <Heading
        aside={manages ? <Button variant="text" size="sm" label={t("skills.edit")} onPress={onEdit} /> : undefined}
      >
        {t("skills.one.how")}
      </Heading>
      <View style={styles.words}>
        <Folds id={s.body} height={STEPS}>
          <MessageText body={skillBodyToRead(s.body, skillTitle(s))} />
        </Folds>
      </View>
      {when ? (
        <>
          <Heading>{t("skills.description")}</Heading>
          <Text variant="body" style={styles.words} selectable>
            {when}
          </Text>
        </>
      ) : null}
      <SkillFiles s={s} manages={manages} />
      <SkillUses uses={s.uses ?? []} />
      <SkillChanges s={s} mayUndo={manages} />
    </>
  );
}

const Heading = ({ children, aside }: { children: string; aside?: ReactNode }) => (
  <View style={styles.heading}>
    <GroupedHeader aside={aside}>{children}</GroupedHeader>
  </View>
);

/** Its text on its way, under the heading it will stand under. */
function Bones() {
  const { t } = useTranslation();
  const { height } = textLineOf("body", useFontScale());
  return (
    <>
      <Heading>{t("skills.one.how")}</Heading>
      <View style={styles.words}>
        <TextBones line={height} />
      </View>
    </>
  );
}

/** What is done to it, in the bar's menu. Who only reads it may take it along. */
function useMore(s: Skill | undefined, manages: boolean, gone: () => void) {
  const { t } = useTranslation();
  const api = useApi();
  const { orgId, org } = useOrg();
  const toast = useToast();
  const failed = useFailed();
  const acts = useSkillActs();
  const action = useSkillAction(orgId);
  const refresh = useSkillAction(orgId, { silent: true });
  const admin = can(org, "manage_agents");
  const settings = useSkillSettings(orgId, admin);
  const [taking, setTaking] = useState(false);
  if (!s) return null;
  const name = skillTitle(s);
  const { teach, rename, remove } = acts.items(s, gone);
  const change = (patch: Partial<Pick<Skill, "autoUpdate" | "defaultForNewAgents" | "agentsImprove">>) =>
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
  const improves = s.agentsImprove ?? settings.data?.agentsImprove ?? true;
  const linked = s.source === "url" && Boolean(s.sourceUrl);
  const items: (HeaderMenuItem | false)[] = [
    manages && teach,
    manages && rename,
    manages &&
      linked && {
        icon: "down",
        sf: "arrow.down.circle",
        label: t("skills.refresh"),
        disabled: refresh.isPending,
        section: "link",
        onPress: () => void update(),
      },
    manages &&
      linked && {
        icon: "clock",
        sf: "clock",
        label: t("skills.autoChip"),
        checked: s.autoUpdate ?? false,
        section: "link",
        onPress: () => change({ autoUpdate: !s.autoUpdate }),
      },
    manages &&
      !s.ownerUserId && {
        icon: "personAdd",
        sf: "person.badge.plus",
        label: t("skills.defaultForNew"),
        checked: s.defaultForNewAgents,
        section: "agents",
        onPress: () => change({ defaultForNewAgents: !s.defaultForNewAgents }),
      },
    manages &&
      admin && {
        icon: "bulb",
        sf: "lightbulb",
        label: t("skills.agentsImproveThis"),
        checked: improves,
        disabled: s.agentsImprove == null && !settings.data,
        section: "agents",
        onPress: () => change({ agentsImprove: !improves }),
      },
    zip !== undefined && {
      icon: "download",
      sf: "square.and.arrow.down",
      label: t("skills.one.download"),
      disabled: taking,
      section: "copy",
      onPress: () => void take(zip),
    },
    manages && remove,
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
});
