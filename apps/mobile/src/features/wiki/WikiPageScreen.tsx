import { useWikiGraph, useWikiPage, useWikiTree, type WikiPage, type WikiPageSummary } from "@agenteschat/client";
import { mayAsk, writesDm } from "@agenteschat/client/lib/audience";
import { capitalize, upperFirst } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { rightHandOf } from "@agenteschat/client/lib/right-hand";
import { titleOfSlug } from "@agenteschat/client/lib/wiki";
import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, DOCK, Dock, EmptyState, FacePile, type HeaderAction, Icon, PageChip, Text, useChipGround } from "@/ui";
import { PAGE_X } from "@/ui/page";
import { RoomyPage } from "@/ui/RoomyPage";
import { SPACE } from "@/ui/rhythm";
import { useLastChange } from "../drive/file-says";
import { moreAction } from "../settings/parts";
import { useAskGlass } from "../shared/AskGlass";
import { AgentFace, Face } from "../shared/Face";
import { LoadFailed, useEmptyLook } from "../shared/FirstUse";
import { useDirectory, usePullRefresh } from "../shared/hooks";
import { PaperScreen } from "../shared/PaperScreen";
import { goBack, Loaded } from "../shared/parts";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { PageBones } from "../shared/TextBones";
import { useSayToAgent } from "../shared/useSayToAgent";
import { useWhoSeesLabel } from "../shared/WhoSees";
import { pathSaid, withoutTitleHeading } from "./logic";
import { newWikiPage, openWikiHistory, openWikiLink, writeWikiPage } from "./open";
import { keepRead } from "./recents";
import { useTicks } from "./useTicks";
import { useWikiActs } from "./useWikiActs";
import { useWikiAuthor } from "./useWikiAuthor";
import { WikiAround } from "./WikiAround";
import { WikiDoc } from "./WikiDoc";
import { WikiUsesTray } from "./WikiUsesTray";
import { WikiWhoSees } from "./WikiWhoSees";

/** A face in a chip, and how many of them there is room for. */
const FACE = 22;
const FACES = 3;
const NONE: WikiPageSummary[] = [];

/**
 * A page of the wiki (ADR 0339): its title and the folder it is in, who wrote it last (which opens its history), who
 * sees it when that isn't everybody, and the agents that use it, as its chips; its text, whose links open or make a page
 * and whose tasks are ticked where they are; then what is around it. Writing in it is a page of its own, from the bar,
 * and the rest of what one does to it is in the bar's menu.
 *
 * Its glass asks the agent that last wrote it, or uses it, for a change, or about it where one only reads.
 */
export function WikiPageScreen({ slug }: { slug: string }) {
  return (
    <SheetHostProvider>
      <RoomyPage>
        <OnePage slug={slug} />
      </RoomyPage>
    </SheetHostProvider>
  );
}

function OnePage({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const page = useWikiPage(orgId, slug);
  const graph = useWikiGraph(orgId, true);
  const pages = useWikiTree(orgId).data ?? NONE;
  const pull = usePullRefresh(() => Promise.allSettled([page.refetch(), graph.refetch()]));
  const acts = useWikiActs();
  const read = page.data;
  // The list knows its title, its folder and who wrote it: the page opens on them while its text comes.
  const p: (WikiPageSummary & Partial<WikiPage>) | undefined = read ?? pages.find((x) => x.slug === slug);
  const edits = p ? acts.edits(p) : false;
  const ticks = useTicks(read, page.refetch);
  // The first of the ones last read here (`WikiScreen`).
  const opened = read?.slug;
  useEffect(() => {
    if (opened) keepRead(orgId, opened);
  }, [opened, orgId]);
  const glass = usePageGlass(read, edits);

  const error = read ? null : (page.error as { code?: string; status?: number } | null);
  if (error?.code === "wiki.no_access" || error?.status === 404)
    return <PaperScreen title="">{error.status === 404 ? <Missing slug={slug} /> : <NoAccess />}</PaperScreen>;
  const more = p
    ? moreAction(p.title, acts.pageMenu(p, pages, goBack), { label: t("wiki.more"), cancel: t("common.cancel") })
    : null;
  const actions: HeaderAction[] = [
    ...(p && edits
      ? [
          {
            icon: "pen",
            sf: "square.and.pencil",
            label: t("wiki.edit"),
            onPress: () => writeWikiPage({ slug: p.slug }),
          } satisfies HeaderAction,
        ]
      : []),
    ...(more ? [more] : []),
  ];
  return (
    <PaperScreen
      title={p?.title ?? ""}
      {...(p?.folder ? { subtitle: pathSaid(p.folder) } : {})}
      {...(actions.length > 0 ? { actions } : {})}
      chips={p ? <Chips p={p} keeps={acts.keeps(p)} /> : undefined}
      pull={pull}
      dock={<Dock shape={glass} />}
      dockHeight={glass ? DOCK.height : 0}
    >
      {read ? (
        <Loaded>
          <View style={styles.words}>
            {ticks.body.trim() ? (
              <WikiDoc
                body={withoutTitleHeading(ticks.body, read.title)}
                pages={pages}
                onOpenLink={openWikiLink}
                onToggleTask={edits ? ticks.tick : undefined}
                onHolds={edits ? ({ part }) => acts.holdsAgain(read, part) : undefined}
              />
            ) : (
              <Text variant="body" tone="muted">
                {t("mobile.wiki.blank")}
              </Text>
            )}
          </View>
          <WikiAround page={read} pages={pages} graph={graph.data} />
        </Loaded>
      ) : error ? (
        <LoadFailed error={page.error} onRetry={() => void page.refetch()} size={p ? "panel" : "page"} />
      ) : (
        <PageBones />
      )}
    </PaperScreen>
  );
}

/** The agent a change is asked of: who wrote it last, else one that wrote in it, one that uses it, the right hand. */
function usePageGlass(p: WikiPage | undefined, edits: boolean) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const say = useSayToAgent();
  const agent = useMemo(() => {
    if (!p) return null;
    const wrote = [p.updatedBy, ...p.authors].flatMap((w) => (w.type === "agent" ? w.id : []));
    const uses = (p.reads?.agents ?? []).map((r) => r.agentId);
    const asked = [...wrote, ...uses].flatMap((id) => dir.agentById.get(id) ?? []);
    const hand = rightHandOf(dir.agents);
    return [...asked, ...(hand ? [hand] : [])].find((a) => mayAsk(org, a) && writesDm(org, a)) ?? null;
  }, [p, dir.agentById, dir.agents, org]);
  const about = t("mobile.wiki.askAbout");
  const ask = useAskGlass({
    agent,
    ...(edits && agent
      ? { hint: t("mobile.live.dock.ask", agentGrammar(agent.name)), short: t("mobile.live.dock.askShort") }
      : { hint: about }),
    keep: `ask:wiki-page:${p?.id ?? ""}`,
    send: (words) => say(agent?.id ?? "", `${t("wiki.ask.message", { title: p?.title ?? "" })}\n\n${words}`),
  });
  return ask ? (ask.shape ?? ask.rest()) : null;
}

/** Who wrote it last, and what isn't as in every other page: who sees it, who changes it, what agents do with it. */
function Chips({ p, keeps }: { p: WikiPageSummary & Partial<WikiPage>; keeps: boolean }) {
  const { t, i18n } = useTranslation();
  const sheet = useSheet();
  const last = useLastChange();
  const author = useWikiAuthor()(p.updatedBy);
  const sees = useWhoSeesLabel();
  const ground = useChipGround();
  const wrote = last(p);
  // A list of people is named. One with roles or agents in it says that it is limited: its tray says to whom.
  const named = p.audience && !p.agentIds && p.audience.roleIds.length === 0 ? p.audience.userIds : null;
  const limits = named ? upperFirst(sees({ mode: "people", userIds: named }), i18n.language) : t("wiki.restricted");
  const reads = p.reads?.total ? p.reads : null;
  return (
    <>
      <PageChip
        label={wrote}
        said={[t("wiki.history"), wrote, ...(author.asked ? [author.by] : [])].join(", ")}
        leading={<Face who={p.updatedBy} size={FACE} live={false} />}
        onPress={() => openWikiHistory(p.slug)}
      />
      {p.audience || p.agentIds ? (
        <PageChip
          label={limits}
          said={`${limits}, ${t(p.audience ? "wiki.restrictedHint" : "wiki.audienceAgentsOnlyHint")}`}
          leading={(color) => <Icon name="lock" size={18} color={color} />}
          onPress={keeps ? () => sheet.open(<WikiWhoSees page={p} />) : undefined}
        />
      ) : null}
      {p.locked ? (
        <PageChip
          label={t("wiki.locked")}
          said={`${t("wiki.locked")}, ${t("wiki.lockedHint")}`}
          leading={(color) => <Icon name="shield" size={18} color={color} />}
        />
      ) : p.canEdit === false ? (
        <PageChip
          label={t("wiki.readOnly")}
          said={`${t("wiki.readOnly")}, ${t("wiki.readOnlyHint")}`}
          leading={(color) => <Icon name="eye" size={18} color={color} />}
        />
      ) : null}
      {p.agentContext ? (
        <PageChip
          label={t("wiki.context.chip")}
          said={`${t("wiki.context.chip")}, ${t("wiki.context.hint")}`}
          leading={(color) => <Icon name="agent" size={18} color={color} />}
        />
      ) : null}
      {reads ? (
        <PageChip
          label={t("wiki.uses.week", { count: reads.total })}
          said={`${t("wiki.uses.title")}, ${t("wiki.uses.week", { count: reads.total })}`}
          leading={
            <FacePile size={FACE} ground={ground}>
              {reads.agents.slice(0, FACES).map(({ agentId }) => (
                <AgentFace key={agentId} agentId={agentId} size={FACE} live={false} />
              ))}
            </FacePile>
          }
          onPress={() => sheet.open(<WikiUsesTray reads={reads} />)}
        />
      ) : null}
    </>
  );
}

/** A link to a page nobody wrote yet, or one that isn't there any more: whoever writes here makes it. */
function Missing({ slug }: { slug: string }) {
  const { t, i18n } = useTranslation();
  const look = useEmptyLook();
  const { writes } = useWikiActs();
  return (
    <EmptyState
      size="page"
      agent={look}
      title={t("wiki.missingTitle")}
      subtitle={t(writes ? "wiki.missingText" : "wiki.missingViewer")}
      {...(writes
        ? {
            action: (
              <Button
                variant="primary"
                size="sm"
                label={t("wiki.createPage")}
                onPress={() => newWikiPage({ title: capitalize(titleOfSlug(slug), i18n.language) })}
              />
            ),
          }
        : {})}
    />
  );
}

function NoAccess() {
  const { t } = useTranslation();
  return <EmptyState size="page" icon="lock" title={t("wiki.noAccessTitle")} subtitle={t("wiki.noAccessText")} />;
}

const styles = StyleSheet.create({
  words: { paddingHorizontal: PAGE_X, paddingTop: SPACE[2] },
});
