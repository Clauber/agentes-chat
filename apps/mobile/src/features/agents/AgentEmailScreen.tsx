import {
  type Agent,
  type AgentEmailHealth,
  type AgentEmailThread,
  useAgentEmail,
  useAgentEmailActions,
  useAgentEmailMutations,
  useAgentEmailSettings,
  useAllAgents,
  useSettled,
} from "@agenteschat/client";
import {
  asksLine,
  EMAIL_FILTER,
  EMAIL_FOLDERS,
  EMAIL_SEARCH_MAX,
  type EmailAsk,
  type EmailFolder,
  type EmailNames,
  emailAudienceLine,
  emailHealthNotice,
  emailNames,
  emailWho,
  rowMark,
  shownEmailState,
} from "@agenteschat/client/lib/agent-email";
import { canEditAudience, editsAgent } from "@agenteschat/client/lib/audience";
import { isolate } from "@agenteschat/client/lib/format";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { breaksAfterAt, sentLine } from "@agenteschat/client/lib/text";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { useOrg } from "@/providers/org";
import {
  ACT_LINE,
  Button,
  Disclosure,
  EmptyState,
  type HeaderAction,
  type IconName,
  InlineIcon,
  LIST_TIME,
  LineIcon,
  Notice,
  Pressable,
  Refreshing,
  RowPressable,
  SCREEN_X,
  SearchField,
  Segmented,
  SkeletonList,
  type SwipeAction,
  SwipeRow,
  Text,
  textLineOf,
  useFontScale,
  useReducedMotion,
  useToast,
} from "@/ui";
import { AMONG_OTHERS } from "@/ui/entrances";
import { router } from "@/ui/navigation";
import { controlRadius } from "@/ui/radius";
import { SPACE, TOUCH } from "@/ui/rhythm";
import { rowLines } from "@/ui/type-scale";
import { openAgentAi } from "../ai/AgentAiScreen";
import { usePlanHold } from "../ai/parts";
import { chatHref } from "../links/logic";
import { openRightHandSettings } from "../right-hand/SettingsScreen";
import { useFailed } from "../routines/hooks";
import { chooseAction, Gap } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import {
  useColors,
  useDirectory,
  useMeId,
  useMyRoleIds,
  useOwnerRoles,
  usePullRefresh,
  useRefetchOnReturn,
  useWhen,
} from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { changesAgentAi } from "../shared/owner";
import { PaperScreen } from "../shared/PaperScreen";
import { copyText } from "../shared/parts";
import { openAgentEmailSettings } from "./AgentEmailSettingsScreen";
import { openAgentEmailThread } from "./AgentEmailThreadScreen";
import { LINE_ICON, quotedSubject, startOf } from "./agent-email";
import { openSetupStep } from "./setup/SetupStepScreen";

/** How long the search waits for the typing to rest before it asks the server. */
const SEARCH_AFTER_MS = 300;

/** Opens an agent's email. */
export const openAgentEmail = (id: string) => router.push({ pathname: "/agent-email/[id]", params: { id } });

/** Copies an email address, and says so where the system doesn't. */
export function useCopyAddress() {
  const { t } = useTranslation();
  const toast = useToast();
  return (address: string) =>
    void copyText(address, { confirm: () => toast({ title: t("agentEmail.copied"), icon: "check" }) });
}

/** The names a stranger's email can't pass for here (`emailWho`): the workspace's, its people's and its agents'. */
export function useEmailNames() {
  const { org } = useOrg();
  const { agents, memberById } = useDirectory();
  return useMemo(
    () =>
      emailNames([
        { name: org?.name ?? "" },
        ...agents.map((agent) => ({ name: agent.name, email: agent.email?.address ?? undefined })),
        ...memberById.values(),
      ]),
    [org?.name, agents, memberById],
  );
}

/** `emailAudienceLine` with the names the phone knows. */
export function useAnswersLine() {
  const { t } = useTranslation();
  const { memberById } = useDirectory();
  const roles = useOwnerRoles();
  return (agent: Agent, at: Parameters<typeof emailAudienceLine>[2]) =>
    emailAudienceLine(
      t,
      agent,
      at,
      (id) => memberById.get(id)?.name,
      (id) => roles?.find((r) => r.id === id)?.name,
    );
}

/** A conversation to Spam, with the way back in the toast. */
export function useMoveToSpam(agentId: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useFailed();
  const { setSpam } = useAgentEmailActions(useOrg().orgId, agentId);
  // Not in the call's own callbacks, which go with the screen that made it.
  const move = (id: string, spam: boolean) => setSpam.mutateAsync({ id, spam });
  return (id: string) =>
    move(id, true).then(
      () =>
        toast({
          title: t("agentEmail.spam.done"),
          action: { label: t("agentPage.undo"), onPress: () => void move(id, false).catch(failed) },
        }),
      failed,
    );
}

/** Many of the workspace's emails come back or are marked as spam, or sending stopped for it. `gap`: room above it. */
export function EmailHealthNotice({ health, gap = false }: { health: AgentEmailHealth | undefined; gap?: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const notice = emailHealthNotice(t, i18n.language, health, org?.name ?? "");
  if (!notice) return null;
  return (
    <>
      {gap ? <Gap /> : null}
      <Notice icon="info" tone={notice.paused ? "danger" : "neutral"} style={styles.notice}>
        <Text variant="small" tone="ink" style={styles.strong}>
          {notice.title}
        </Text>
        <Text variant="small" tone="ink2">
          {notice.text}
        </Text>
      </Notice>
    </>
  );
}

/** In place of an agent's email that can't be shown: the agents still load, they didn't, or it isn't there. */
export function NoAgentEmail({ rows }: { rows: number }) {
  const { t } = useTranslation();
  const agents = useAllAgents(useOrg().orgId);
  if (useDirectory().loading) return <SkeletonList rows={rows} />;
  if (agents.isError && !agents.data)
    return <LoadFailed size="page" error={agents.error} onRetry={() => void agents.refetch()} />;
  return <EmptyState size="page" icon="mail" title={t("common.gone")} />;
}

/** What waits for the person, in one line that opens that very request, or the question where it is answered. */
export function AsksLine({ ask, children }: { ask: EmailAsk; children: string }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push(
          "question" in ask
            ? chatHref(ask.question.channelId, null, ask.question.messageId)
            : `/approval/${ask.approvalId}`,
        )
      }
      style={({ pressed }) => [styles.note, styles.asks, pressed ? styles.pressed : null]}
    >
      <LineIcon name="clock" variant="small" size={16} color={c.amberInk} />
      <Text variant="small" tone="ink" style={styles.grow}>
        {children}
      </Text>
      <Disclosure />
    </Pressable>
  );
}

/** The plate what stops the email and what waits stand on, a line each. */
export function EmailNotes({ children }: { children: ReactNode }) {
  return <View style={[styles.notes, { backgroundColor: useColors().plate }]}>{children}</View>;
}

/**
 * An agent's own email (ADR 0333), as the web's Email tab: its address, the folders every mail app has, one open at a
 * time, and a conversation in two lines, who with and when, then what about. What stops the email or waits for the
 * person is said over them. For who edits the agent (the server refuses the rest). Every name, subject and text here
 * was typed by a stranger: shown as text, the characters that turn its direction written out. `from`: the folder it
 * opens on.
 */
export function AgentEmailScreen({ id, from = "inbox" }: { id: string; from?: EmailFolder }) {
  const { t, i18n } = useTranslation();
  const { orgId, org } = useOrg();
  const held = usePlanHold(orgId, org) !== null;
  const dir = useDirectory();
  const c = useColors();
  const meId = useMeId();
  const myRoleIds = useMyRoleIds();
  const failed = useFailed();
  const agent = dir.agentById.get(id);
  const reads = Boolean(agent?.email) && editsAgent(agent);
  const settings = useAgentEmailSettings(orgId, id, reads);
  const { update } = useAgentEmailMutations(orgId);
  const { markRead, markUnread, markAllRead } = useAgentEmailActions(orgId, id);
  const moveToSpam = useMoveToSpam(id);
  const copyAddress = useCopyAddress();
  const answersLine = useAnswersLine();
  const names = useEmailNames();
  const [folder, setFolder] = useState<EmailFolder>(from);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const search = useSettled(q, SEARCH_AFTER_MS).trim();
  const list = useAgentEmail(orgId, id, { filter: EMAIL_FILTER[folder], q: search, enabled: reads });
  useRefetchOnReturn(list.refetch);
  const pull = usePullRefresh(() => Promise.allSettled([settings.refetch(), list.refetch()]));
  // What is on its way to the server, by conversation: one that is marked isn't marked again until it is there, and one
  // that is moved is off the list at once, and back if the server refuses.
  const [going, setGoing] = useState<ReadonlyMap<string, "mark" | "move">>(new Map());
  // The same by now, for a menu that was opened before: it keeps the `going` of then.
  const [goingNow] = useState(() => new Set<string>());
  const threads = useMemo(
    () => list.data?.pages.flatMap((p) => p.threads).filter((thread) => going.get(thread.id) !== "move") ?? [],
    [list.data, going],
  );
  const during = async (thread: string, what: "mark" | "move", done: Promise<unknown>) => {
    goingNow.add(thread);
    setGoing((now) => new Map(now).set(thread, what));
    await done;
    goingNow.delete(thread);
    setGoing((now) => new Map([...now].filter(([one, its]) => one !== thread || its !== what)));
  };
  const motion = useReducedMotion() ? null : AMONG_OTHERS;
  const title = t("agentPage.tabs.email");

  if (!agent || !reads) {
    return (
      <PaperScreen title={title}>
        <NoAgentEmail rows={5} />
      </PaperScreen>
    );
  }

  const first = list.data?.pages[0];
  const counts = first?.counts;
  const state = settings.data?.state ?? agent.email?.state ?? "off";
  const address = settings.data?.address ?? agent.email?.address ?? "";
  const writers = settings.data?.writers;
  const said = shownEmailState(state, held);
  const facts = { ...agentGrammar(agent.name), org: org?.name ?? "" };
  // On its way back from a folder or a search with nothing in it, the list isn't empty: it hasn't come yet.
  const coming = list.isPending || (list.isPlaceholderData && threads.length === 0);
  const any = threads.length > 0 || coming || folder !== "inbox" || Boolean(search) || Boolean(counts?.all);
  const turnOn =
    state === "off" || state === "failed"
      ? {
          label: t(state === "failed" ? "common.retry" : "agentEmail.off.turnOn"),
          loading: update.isPending,
          onPress: () => update.mutate({ agentId: id, enabled: true }, { onError: failed }),
        }
      : undefined;
  const elsewhere = folder === "inbox" ? "sent" : "inbox";
  const health = emailHealthNotice(t, i18n.language, first?.health, facts.org);
  const count = { inbox: counts?.unread, sent: 0, spam: counts?.held };

  // From the agent as it is now: what was read with the emails is from before a change made here.
  const answers = answersLine(agent, { writers, notice: first?.notice });

  // One at a time, the one that stops the most first.
  const note =
    first?.notice === "workspace_paused" && (state === "on" || state === "creating") ? (
      <EmailNote icon="pause">{t("agentEmail.notice.workspacePaused", facts)}</EmailNote>
    ) : any && state !== "on" ? (
      <EmailNote icon="mail" action={turnOn}>
        {t(`agentEmail.${said}.title`, facts)}
      </EmailNote>
    ) : first?.notice === "plan" && state === "on" && !health?.paused ? (
      <EmailNote
        icon="info"
        why={t("agentEmail.notice.outsideWhy")}
        action={
          changesAgentAi(dir.memberById, meId, agent)
            ? { label: t("agentEmail.notice.changePlan"), onPress: () => openAgentAi(id) }
            : undefined
        }
      >
        {t("agentEmail.notice.outside", facts)}
      </EmailNote>
    ) : health ? (
      <EmailNote icon="info" why={health.text} urgent={health.paused}>
        {health.title}
      </EmailNote>
    ) : first?.notice === "audience" && answers && state === "on" ? (
      <EmailNote
        icon="members"
        quiet
        action={
          canEditAudience(org ?? undefined, agent, meId ?? "", myRoleIds)
            ? {
                label: t("agentSetup.change"),
                onPress: () => (isRightHand(agent) ? openRightHandSettings() : openSetupStep(id, "who")),
              }
            : undefined
        }
      >
        {answers}
      </EmailNote>
    ) : null;
  const asks =
    folder === "inbox" && !search && first ? asksLine(t, first, agent.name, (s) => quotedSubject(t, s)) : null;

  const mark = (thread: AgentEmailThread) => {
    if (goingNow.has(thread.id)) return;
    const done = thread.unread
      ? markRead.mutateAsync({ id: thread.id, asOf: first?.asOf })
      : markUnread.mutateAsync(thread.id);
    void during(thread.id, "mark", done.catch(failed));
  };
  const toSpam = (thread: AgentEmailThread) => void during(thread.id, "move", moveToSpam(thread.id));
  // A server that says no `asOf` is older than all of it.
  const acts = folder !== "sent" && Boolean(first?.asOf);
  const menu = (thread: AgentEmailThread) =>
    chooseAction(
      emailWho(thread.name, thread.address, names),
      [
        {
          label: t(thread.unread ? "contextMenu.markRead" : "contextMenu.markUnread"),
          icon: thread.unread ? ("read" as const) : ("unread" as const),
          onPress: () => mark(thread),
        },
        ...(folder === "inbox"
          ? [{ label: t("agentEmail.spam.move"), icon: "eyeoff" as const, onPress: () => toSpam(thread) }]
          : []),
        ...(folder === "inbox" && counts?.unread
          ? [
              {
                label: t("notifications.readAll"),
                icon: "checks" as const,
                onPress: () => markAllRead.mutate(first?.asOf, { onError: failed }),
              },
            ]
          : []),
      ],
      t("common.cancel"),
    );
  const endSearch = () => {
    setQ("");
    setSearching(false);
  };
  const actions: HeaderAction[] = [
    { icon: "gear", sf: "gearshape", label: t("agentEmail.settings"), onPress: () => openAgentEmailSettings(id) },
  ];
  if (any)
    actions.unshift({
      icon: "search",
      sf: "magnifyingglass",
      label: t("agentEmail.search"),
      onPress: searching ? endSearch : () => setSearching(true),
    });

  return (
    <PaperScreen title={title} pull={pull} actions={actions}>
      <View style={styles.head}>
        {searching ? (
          <SearchField
            value={q}
            onChangeText={setQ}
            onCancel={endSearch}
            showCancel
            autoFocus
            placeholder={t(`agentEmail.searchIn.${folder}`)}
            maxLength={EMAIL_SEARCH_MAX}
          />
        ) : address && said !== "held" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("agentEmail.copy")}: ${address}`}
            onPress={() => copyAddress(address)}
            style={({ pressed }) => [styles.address, pressed ? styles.pressed : null]}
          >
            <Text variant="callout" style={styles.strong}>
              {breaksAfterAt(address)}
              <InlineIcon name="copy" variant="callout" color={c.muted} after />
            </Text>
          </Pressable>
        ) : null}
        {any ? (
          <Segmented
            wide="fit"
            items={EMAIL_FOLDERS.map((key) => ({
              key,
              label: t(`agentEmail.folder.${key}`),
              ...(count[key] ? { count: count[key], max: 99 } : {}),
            }))}
            value={folder}
            onChange={(key) => setFolder(key as EmailFolder)}
          />
        ) : null}
        {note || asks ? (
          <EmailNotes>
            {note}
            {asks ? <AsksLine ask={asks.ask}>{asks.text}</AsksLine> : null}
          </EmailNotes>
        ) : null}
      </View>
      <Refreshing busy={list.isPlaceholderData} label={t("common.loading")}>
        {coming && list.fetchStatus === "paused" ? (
          <LoadFailed title={t("common.offline")} onRetry={() => void list.refetch()} />
        ) : list.isError && !list.data ? (
          <LoadFailed error={list.error} onRetry={() => void list.refetch()} />
        ) : coming ? (
          <SkeletonList rows={5} />
        ) : threads.length > 0 ? (
          // Another folder is another list: it comes whole, with nothing of the last one leaving through it.
          <LayoutAnimationConfig key={folder} skipEntering skipExiting>
            <View collapsable={false}>
              {threads.map((thread) => (
                <Animated.View key={thread.id} {...motion}>
                  <ThreadRow
                    thread={thread}
                    agent={agent.name}
                    names={names}
                    folder={folder}
                    going={going.has(thread.id)}
                    onOpen={() => openAgentEmailThread(id, thread.id, folder)}
                    onMark={acts ? () => mark(thread) : undefined}
                    // Nothing in Spam: a blind swipe would let the agent read what was held back.
                    onSpam={acts && folder === "inbox" ? () => toSpam(thread) : undefined}
                    onMenu={acts ? () => menu(thread) : undefined}
                  />
                </Animated.View>
              ))}
            </View>
          </LayoutAnimationConfig>
        ) : search ? (
          <EmptyState
            size="panel"
            icon="search"
            title={t(`agentEmail.notFound.${folder}`, { q: search })}
            action={
              <Button
                variant="secondary"
                size="sm"
                wrap
                label={t(`agentEmail.searchIn.${elsewhere}`)}
                onPress={() => setFolder(elsewhere)}
              />
            }
          />
        ) : any ? (
          <EmptyState
            size="panel"
            title={t(`agentEmail.empty.${folder}`)}
            {...(folder === "spam" ? { subtitle: t("agentEmail.dialog.whoHelp", facts) } : {})}
          />
        ) : state === "on" ? (
          <EmptyState
            size="panel"
            agent={agentLook(agent)}
            title={t("agentEmail.empty.title")}
            {...(writers
              ? {
                  subtitle: t(
                    writers === "team"
                      ? "agentEmail.empty.textTeam"
                      : writers !== "list"
                        ? "agentEmail.empty.text"
                        : settings.data?.writerRules.length
                          ? "agentEmail.empty.textList"
                          : "agentEmail.nobody",
                    facts,
                  ),
                }
              : {})}
          />
        ) : (
          <EmptyState
            size="panel"
            agent={agentLook(agent)}
            mood="thinking"
            title={t(`agentEmail.${said}.title`, facts)}
            {...(said === "held"
              ? {}
              : { subtitle: t(said === "off" ? "agentEmail.off.textNew" : `agentEmail.${said}.text`, facts) })}
            {...(turnOn ? { action: <Button variant="primary" size="sm" wrap {...turnOn} /> } : {})}
          />
        )}
        {list.hasNextPage && !coming ? (
          <View style={styles.more}>
            <Button
              variant="secondary"
              size="sm"
              label={t("audit.loadMore")}
              loading={list.isFetchingNextPage}
              onPress={() => void list.fetchNextPage()}
            />
          </View>
        ) : null}
      </Refreshing>
    </PaperScreen>
  );
}

/** What keeps the agent from its email, on one short line, the reason behind "Why" and the way out beside it. */
function EmailNote({
  icon,
  why,
  action,
  urgent = false,
  quiet = false,
  children,
}: {
  icon: IconName;
  why?: string;
  action?: { label: string; loading?: boolean; onPress: () => void };
  urgent?: boolean;
  /** How the agent is set, with nothing to put right. */
  quiet?: boolean;
  children: string;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.note} accessibilityRole={urgent ? "alert" : undefined}>
      <LineIcon name={icon} variant="small" size={16} color={quiet ? c.ink : c.amberInk} />
      <View style={styles.grow}>
        <View style={[ACT_LINE.row, styles.line]}>
          <Text variant="small" tone="ink" style={ACT_LINE.text}>
            {children}
          </Text>
          {why ? (
            <Button
              variant="text"
              size="sm"
              muted
              label={t("agentEmail.notice.why")}
              expanded={open}
              onPress={() => setOpen(!open)}
            />
          ) : null}
          {action ? <Button variant="text" size="sm" {...action} /> : null}
        </View>
        {why && open ? (
          <Text variant="small" tone="muted">
            {why}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/**
 * One conversation: who and when, then what about and how it starts. Read or not is the dot and the weight of the name,
 * and there is one other mark at most (`rowMark`). As in the inbox, a swipe to the right marks it read or unread, one to
 * the left takes it away, to Spam, and a hold has the rest; a screen reader has them all as the row's actions.
 */
function ThreadRow({
  thread,
  agent,
  names,
  folder,
  going,
  onOpen,
  onMark,
  onSpam,
  onMenu,
}: {
  thread: AgentEmailThread;
  agent: string;
  names: EmailNames;
  folder: EmailFolder;
  /** What was done to it is on its way to the server. */
  going: boolean;
  onOpen: () => void;
  onMark: (() => void) | undefined;
  onSpam: (() => void) | undefined;
  onMenu: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const c = useColors();
  const when = useWhen();
  const fontScale = useFontScale();
  const lines = rowLines(fontScale);
  const sent = folder === "sent";
  const unread = Boolean(thread.unread) && !sent;
  const mark = rowMark(t, thread, folder);
  const who = emailWho(thread.name, thread.address, names);
  const name = sent ? t("agentEmail.sentTo", { name: isolate(who) }) : isolate(who);
  const subject = sentLine(thread.subject) || t("approval.email.noSubject");
  const start = startOf(thread.snippet);
  // A mark, not "Ada:", which a stranger's own words could start with. In Sent they are always the agent's.
  const ours = Boolean(start) && thread.lastIsOurs && !sent;
  const time = when.short(thread.at);
  const read: SwipeAction | undefined = onMark && {
    label: t(unread ? "contextMenu.markRead" : "contextMenu.markUnread"),
    word: t(unread ? "mobile.chats.swipe.read" : "mobile.chats.swipe.unread"),
    icon: unread ? "read" : "unread",
    onAction: onMark,
  };
  const spam: SwipeAction | undefined = onSpam && {
    label: t("agentEmail.spam.move"),
    word: t("agentEmail.folder.spam"),
    icon: "eyeoff",
    onAction: onSpam,
  };
  const row = (
    <RowPressable
      style={styles.row}
      hold
      accessibilityRole="button"
      accessibilityLabel={[
        unread && t("agentEmail.unread"),
        name,
        subject,
        ours ? `${agent}: ${start}` : start,
        mark?.text,
        time,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={onOpen}
      {...(onMenu
        ? {
            onLongPress: onMenu,
            accessibilityActions: [
              ...(read ? [{ name: "read", label: read.label }] : []),
              ...(spam ? [{ name: "spam", label: spam.label }] : []),
              { name: "longpress", label: t("common.more") },
            ],
            onAccessibilityAction: ({ nativeEvent: { actionName } }) =>
              (actionName === "read" ? read?.onAction : actionName === "spam" ? spam?.onAction : onMenu)?.(),
          }
        : {})}
    >
      <View style={styles.top}>
        <Text variant="body" numberOfLines={lines} style={[styles.grow, unread ? styles.unread : null]}>
          {name}
        </Text>
        <Text variant="footnote" tone="muted" style={LIST_TIME}>
          {mark ? (
            <InlineIcon
              name={mark.sign === "alert" ? LINE_ICON.alert : LINE_ICON.clock}
              variant="footnote"
              color={mark.sign === "alert" ? c.danger : c.amberInk}
            />
          ) : null}
          {mark ? ` ${time}` : time}
        </Text>
      </View>
      <View style={styles.about}>
        <Text variant="small" tone="ink2" numberOfLines={lines} style={styles.grow}>
          {isolate(subject)}
          {start ? (
            <Text variant="small" tone="muted">
              {"  "}
              {ours ? <InlineIcon name="replyTo" variant="small" color={c.muted} /> : null}
              {isolate(start)}
            </Text>
          ) : null}
        </Text>
        {/* Under the time, on the first line, as a list row's (`ListRow`): a read one has no room kept for it. */}
        {unread ? (
          <View style={[styles.end, { height: textLineOf("small", fontScale).height }]}>
            <View style={[styles.dot, { backgroundColor: c.ink }]} />
          </View>
        ) : null}
      </View>
    </RowPressable>
  );
  return (
    <SwipeRow left={read} right={spam} still={going}>
      {/* The swipe's keys stand under the row, so the row is opaque. */}
      <View style={{ backgroundColor: c.bg }}>{row}</View>
    </SwipeRow>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: SCREEN_X, paddingBottom: SPACE[2], gap: SPACE[3] },
  notice: { marginBottom: 0 },
  strong: { fontWeight: "600" },
  address: { minHeight: TOUCH, justifyContent: "center" },
  pressed: { opacity: 0.6 },
  notes: { borderRadius: controlRadius(TOUCH), paddingVertical: SPACE[1] },
  note: { flexDirection: "row", gap: SPACE[2], paddingHorizontal: SPACE[3], paddingVertical: SPACE[2] },
  asks: { alignItems: "center" },
  line: { columnGap: SPACE[4] },
  grow: { flex: 1, minWidth: 0 },
  row: { paddingHorizontal: SCREEN_X, paddingVertical: SPACE[3] },
  about: { flexDirection: "row", alignItems: "flex-start", gap: SPACE[3] },
  end: { justifyContent: "center" },
  dot: { width: 10, height: 10, borderRadius: 5 },
  top: { flexDirection: "row", alignItems: "baseline", gap: SPACE[3] },
  unread: { fontWeight: "700" },
  more: { alignItems: "center", paddingTop: SPACE[4] },
});
