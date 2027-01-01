import { type Message, useBlockedDm } from "@agenteschat/client";
import { canTalk, planKeepsOut, writesDm } from "@agenteschat/client/lib/audience";
import { draftKeyOf } from "@agenteschat/client/lib/composer-drafts";
import type { Wallpaper } from "@agenteschat/client/lib/wallpaper";
import { LinearGradient } from "expo-linear-gradient";
import {
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
} from "react";
import { useTranslation } from "react-i18next";
import { type LayoutChangeEvent, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import type { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";
import { markChatOpening, PERF_BENCH } from "@/lib/perf-bench";
import {
  Button,
  type ComposerProps,
  Locked,
  liquidHere,
  motion,
  Text,
  useLeaving,
  useReducedMotion,
  useTheme,
} from "@/ui";
import { Composer, ComposerFloat, type ComposerFloatSlot } from "@/ui/Composer";
import { chatDockAnchor, EDGE_BLUR, EdgeBlur } from "@/ui/EdgeBlur";
import { composerGlass } from "@/ui/field-surface";
import { useFootSides } from "@/ui/WindowShape";
import { BlockedHere } from "../../moderation/BlockedHere";
import { useErrorToast } from "../../shared/hooks";
import { AskDock } from "../AskDock";
import { type useAwayAsk, WaitingHereBar } from "../asks";
import { ChatPeek } from "../ChatPeek";
import { WallpaperUnder } from "../ChatWallpaper";
import { ComposerQuotes } from "../ComposerQuotes";
import type { useComposerRequest } from "../composer-request";
import { DockPillRow } from "../DockPill";
import { composerLift, dockFade } from "../dock-height";
import type { KeyboardValues } from "../list-end";
import { isPage } from "../logic";
import { RowLookContext } from "../look";
import { insertRef, refQuery } from "../mentions";
import { NoAiBanner } from "../NoAiBanner";
import type { noAiBanner } from "../no-ai-banner";
import type { QuotedMessage } from "../OriginalCard";
import { AgentPlanOwnerOnly } from "../PlanOwnerOnly";
import { ComposerQuote } from "../QuoteLine";
import { AgentLocked, AgentNoDm, FormerAgentHere, UnavailableLines } from "../ReachLines";
import { TeamStalledLine } from "../TeamStalledLine";
import { withOpacity } from "../turn";
import type { ListPlacement } from "./ChatList";
import { BOX_TOP, DOCK_SIDE } from "./constants";
import type { ValueStore } from "./hooks";
import { ChatComposer, FarGate, ToLatest, ToLatestSpot } from "./parts";
import type { ChatData } from "./useChatData";
import type { ChatRows } from "./useChatRows";
import type { ChatSend } from "./useChatSend";
import type { ConversationActions } from "./useConversationActions";
import type { FollowEnd } from "./useFollowEnd";
import { LineAskBar, LiveTypingLine, LiveWorkingLine } from "./work-line";

const COMPOSER_INPUT_ID = "chat-composer";
/** The field a message is edited in takes the keyboard as it comes, once: any number does. */
const EDIT_FOCUS = 1;
/** A style handed to an animated view (the capsule's and its neighbours' rest at the dock's sides). */
type AnimatedViewStyle = ComponentProps<typeof Animated.View>["style"];

/**
 * The conversation's dock, riding the keyboard: the agent peeking from behind it, the way back to the latest messages,
 * the "@" picker, and the composer's box with what stands over the field (the connection, a missing AI, who won't
 * answer, a request out of view, who works while there is no conversation yet) or what stands in its place. On a wide
 * page the picker and what is in the box keep to the readable column, under what is said, and in a window folded like a
 * book to the half past the fold (ADR 0212); the box's background runs across the page.
 */
export function ChatDock({
  lift,
  peekAgentId,
  showList,
  onQuote,
  placed,
  settled,
  pull,
  boxHeight,
  far,
  atEnd,
  gap,
  readHold,
  rowLook,
  unseen,
  jumpRest,
  askOpen,
  toEnd,
  floatRest,
  composerFloat,
  composerRef,
  onDockLayout,
  measureDock,
  bottomPad,
  walled,
  wallSize,
  backdrop,
  keyboardAt,
  greeting,
  greeted,
  banner,
  org,
  notices,
  member,
  awayAsk,
  seeAsk,
  asking,
  approvalsAway,
  runs,
  lineBase,
  consultData,
  canStop,
  stopRun,
  waitingFirst,
  waitingHere,
  seeWaiting,
  live,
  meId,
  threadId,
  seeConsult,
  openBrowserLine,
  lineStop,
  returnLine,
  dmAgent,
  dmFormer,
  channel,
  capsuleRest,
  placeholder,
  editing,
  cancelEdit,
  saveEdit,
  sendFromField,
  holdFromField,
  working,
  attachFromPanel,
  plusFromField,
  plusAnchor,
  composerMedia,
  channelId,
  prefill,
  captionBack,
  quoteInsert,
  replyAt,
  callStrip,
  composerNotes,
  composerQuote,
  composerAttachments,
  pending,
  canAttach,
  longFromField,
  mentionCard,
  onType,
  onText,
  onFocusField,
  orgId,
  dmAgentId,
  answers,
  voiceOn,
  afterVoice,
  voiceFromField,
  voiceAsk,
  onRecording,
  taking,
  admin,
  join,
}: Pick<
  ChatData,
  | "gap"
  | "rowLook"
  | "walled"
  | "backdrop"
  | "org"
  | "notices"
  | "member"
  | "runs"
  | "canStop"
  | "stopRun"
  | "live"
  | "lineStop"
  | "dmAgent"
  | "dmFormer"
  | "channel"
  | "working"
  | "dmAgentId"
  | "admin"
  | "join"
> &
  Pick<ChatRows, "lineBase" | "consultData"> &
  Pick<
    FollowEnd,
    | "far"
    | "atEnd"
    | "readHold"
    | "unseen"
    | "toEnd"
    | "seeAsk"
    | "waitingFirst"
    | "waitingHere"
    | "approvalsAway"
    | "seeWaiting"
  > &
  Pick<ListPlacement, "peekAgentId" | "pull"> &
  Pick<ConversationActions, "seeConsult" | "openBrowserLine" | "returnLine"> &
  Pick<
    ChatSend,
    | "editing"
    | "cancelEdit"
    | "saveEdit"
    | "sendFromField"
    | "holdFromField"
    | "attachFromPanel"
    | "plusFromField"
    | "plusAnchor"
    | "composerMedia"
    | "captionBack"
    | "quoteInsert"
    | "replyAt"
    | "composerNotes"
    | "composerQuote"
    | "composerAttachments"
    | "pending"
    | "canAttach"
    | "longFromField"
    | "mentionCard"
    | "onType"
    | "onText"
    | "onFocusField"
    | "answers"
    | "voiceOn"
    | "afterVoice"
    | "voiceFromField"
    | "voiceAsk"
    | "onRecording"
  > & {
    lift: number;
    showList: boolean;
    /** Goes to the message a quote is from. */
    onQuote: (from: QuotedMessage) => void;
    /** The list is where it opens (at its end, or at what is new): before that there is no way back to offer. */
    placed: boolean;
    settled: boolean;
    boxHeight: SharedValue<number>;
    jumpRest: AnimatedViewStyle;
    /** 1 while a request's card stands over the field, which opens to the dock's sides under it (`AskDock`). */
    askOpen: SharedValue<number>;
    floatRest: AnimatedViewStyle;
    capsuleRest: AnimatedViewStyle;
    composerFloat: ComposerFloatSlot;
    composerRef: RefObject<ComponentRef<typeof View> | null>;
    taking: RefObject<boolean>;
    onDockLayout: (e: LayoutChangeEvent) => void;
    /** Measures the dock as a commit lands, before its own layout says it (`useDockFollow`). */
    measureDock: () => void;
    bottomPad: number;
    wallSize: { width: number; height: number } | null;
    keyboardAt: ReturnType<typeof useReanimatedKeyboardAnimation>;
    /** The day's greeting (`ChannelWelcome` on the composer): over the box, the way to the end over it. */
    greeting?: ReactNode;
    /** Whether that greeting is on the screen now: it says so itself (most channels have none to show). */
    greeted: ValueStore<boolean>;
    banner: ReturnType<typeof noAiBanner>;
    /** A call going on in this conversation: who is in it and Join, over the field. */
    callStrip?: ReactNode;
    awayAsk: ReturnType<typeof useAwayAsk>;
    /** The conversation's messages, whose waiting requests the dock over the composer draws (`AskDock`). */
    asking: readonly Message[];
    meId: string | null;
    threadId: string | null;
    channelId: string;
    orgId: string;
    placeholder: string;
    prefill: ReturnType<typeof useComposerRequest> | null;
  }) {
  // Measuring builds only: where the dock's part of the screen's first render starts (`perf-bench`).
  if (PERF_BENCH) markChatOpening("dock");
  const { t } = useTranslation();
  // Somebody I blocked: their direct conversation stays readable, with the way back in the field's place (ADR 0347).
  const blockedId = useBlockedDm(orgId, channelId);
  const composerQuotes = useCallback<NonNullable<ComposerProps["quotes"]>>(
    (draft) => <ComposerQuotes {...draft} onSource={onQuote} />,
    [onQuote],
  );
  const answered = useMemo(() => composerQuote(onQuote), [composerQuote, onQuote]);
  const over = useFootSides(0);
  const sides = useFootSides(DOCK_SIDE);
  const rise = useAnimatedStyle(() => ({
    transform: [{ translateY: -composerLift(keyboardAt.height.get(), keyboardAt.progress.get(), lift) }],
  }));
  // A request waiting out of view, or one that waits elsewhere: a pill over the field, whose place the dock takes back
  // as it starts to fade.
  const pill = useLeaving(
    !member ? null : awayAsk ? (
      <LineAskBar
        away={waitingHere.length ? { ...awayAsk, more: awayAsk.more + waitingHere.length } : awayAsk}
        onSee={seeAsk}
        runs={runs}
        consults={lineBase}
        consultData={consultData}
        canStop={canStop}
        onStop={stopRun}
      />
    ) : waitingFirst ? (
      <WaitingHereBar items={waitingHere} onOpen={seeWaiting} />
    ) : null,
    useReducedMotion() ? 0 : motion.fast,
  );
  // As the dock first stands, and in the commit that puts the pill there or takes it: the list has its room by then.
  const pilled = pill.shown !== null && !pill.leaving;
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again as the pill comes and goes
  useLayoutEffect(measureDock, [measureDock, pilled]);
  // Someone works here and the conversation ends with its line, docked right over the box (`ChatScreen`'s
  // `lineDocked`), the end in view: the box's soft edge starts at its top, so the line over it reads sharp. Read
  // further up, the rows passing under the box soften past its top as ever. On a page the line stands clear of the
  // box, as a message does.
  const lineAtEnd = Boolean(
    member && showList && atEnd && !isPage(rowLook.style) && (runs.length > 0 || lineBase.length > 0),
  );
  const failed = useErrorToast();
  // Read-only messages and the join button still need a solid background in place of the glass field.
  const replacement = org?.deletion ? (
    // Being deleted, it reads as ever and takes no message, nor anyone joining (ADR 0088 §7).
    <Text variant="footnote" tone="muted" style={styles.readOnly}>
      {t("deleting.composer")}
    </Text>
  ) : member && dmAgent && !canTalk(dmAgent) ? (
    <AgentLocked agent={dmAgent} />
  ) : member && dmAgent && !writesDm(org, dmAgent) ? (
    // My roles don't write to agents in DMs (ADR 0085 addendum of 2026-12-02): the history stays readable.
    <AgentNoDm agent={dmAgent} />
  ) : member && dmAgent && planKeepsOut(dmAgent) ? (
    // Its audience takes me, but its plan answers only its owner: why, and the way out, before I write.
    <AgentPlanOwnerOnly agent={dmAgent} />
  ) : member && dmFormer ? (
    <FormerAgentHere agent={dmFormer} />
  ) : blockedId ? (
    <BlockedHere userId={blockedId} />
  ) : member && channel?.can?.post === false ? (
    // The channel's exceptions keep me from sending here (ADR 0134): reading stays open.
    <Text variant="footnote" tone="muted" style={styles.readOnly}>
      {t("channel.perms.readOnlyComposer")}
    </Text>
  ) : member ? null : (
    <>
      {admin ? (
        <Text variant="footnote" tone="muted" style={styles.readOnly}>
          {t("channel.adminReading")}
        </Text>
      ) : null}
      <Button
        variant="primary"
        wide
        label={t("mobile.chat.join")}
        disabled={join.isPending}
        onPress={() => join.mutate(undefined, { onError: failed })}
      />
    </>
  );
  return (
    <Animated.View style={[styles.composerDock, rise]} pointerEvents="box-none">
      {/* Right above the composer and its working line, in the same dock: it rides the keyboard with them and
          moves with the box in the same frame when the field grows a line (placed from the box's measured
          height it came a render later). */}
      {showList && placed ? (
        // Far up with nothing new below shows it too: the line's crossing (`far`) redraws the gate alone.
        <FarGate
          far={far}
          away={!atEnd}
          shown={gap || readHold || (!atEnd && (unseen.messages > 0 || unseen.working.length > 0))}
        >
          <ToLatestSpot pill={pilled} greeted={greeted} rest={jumpRest}>
            <ToLatest unseen={unseen} onPress={toEnd} />
          </ToLatestSpot>
        </FarGate>
      ) : null}
      {/* The day's greeting stands on the box, under the way to the end. The "@" picker, when open, comes between
          it and the box. */}
      {greeting}
      {/* The "@" picker, right above the box and outside it: the box's height insets the list, and the picker
          comes and goes with each key typed. */}
      {/* Its rest padding moves on the UI thread with the keyboard; the page's own sides are added around it. */}
      <View pointerEvents="box-none" style={[styles.overDock, { paddingLeft: over.left, paddingRight: over.right }]}>
        <Animated.View style={[styles.float, floatRest]} pointerEvents="box-none">
          <ComposerFloat slot={composerFloat} />
        </Animated.View>
      </View>
      <DockBox
        ref={composerRef}
        onLayout={onDockLayout}
        bottomPad={bottomPad}
        lead={!lineAtEnd}
        hasField={replacement === null}
        side={{ paddingLeft: sides.left, paddingRight: sides.right }}
        wall={walled && wallSize ? { ...backdrop, size: wallSize } : null}
        boxHeight={boxHeight}
        keyboardAt={keyboardAt}
        lift={lift}
      >
        {/* In front of the dock's fade and wallpaper blur, behind the field and its controls. */}
        {peekAgentId && showList && settled ? <ChatPeek agentId={peekAgentId} pull={pull} /> : null}
        {/* As wide as the field under them. Each stands on a surface of its own over the conversation. */}
        <Animated.View style={capsuleRest}>
          {/* First, on the row the way back to the latest messages shares. */}
          {pill.shown ? (
            <DockPillRow leaving={pill.leaving} there={showList && !placed}>
              {pill.shown}
            </DockPillRow>
          ) : null}
          {banner && !org?.deletion ? <NoAiBanner banner={banner} /> : null}
          {channel?.name === "general" && !threadId && !dmAgentId && !org?.deletion ? <TeamStalledLine /> : null}
          <UnavailableLines notices={notices} />
          {/* Who is working sits here only while there is no conversation yet: once there is one, it is the
              conversation's last line (`WORK_FOOTER`), scrolling with it. */}
          {member && !pill.shown && !showList ? (
            <LiveWorkingLine
              runs={runs}
              consults={lineBase}
              consultData={consultData}
              onSeeConsult={seeConsult}
              onOpenBrowser={openBrowserLine}
              stop={lineStop}
              rest={returnLine}
            />
          ) : null}
          {/* People typing or recording, right above the composer: never inside the agents' working line. */}
          {member && !pill.shown ? <LiveTypingLine typing={live.typing} meId={meId} threadId={threadId} /> : null}
        </Animated.View>
        {/* The requests waiting for me here, one card over the field and as wide as it opens to (`askOpen`), told at the
            conversation's text size as in its messages. */}
        {member ? (
          <RowLookContext.Provider value={rowLook}>
            <AskDock
              messages={asking}
              approvals={approvalsAway}
              onSee={seeWaiting}
              own={dmAgentId}
              still={showList && !placed}
              open={askOpen}
              onResize={measureDock}
            />
          </RowLookContext.Provider>
        ) : null}
        {replacement ?? (
          <Animated.View style={capsuleRest}>
            {editing ? (
              <Composer
                key={editing.message.id}
                liquid
                placeholder={t("channel.editing")}
                saves={{ label: t("common.save"), busy: editing.saving }}
                onSend={(text) => saveEdit(text)}
                hold={holdFromField}
                draftKey={editing.draftKey}
                insert={editing.insert}
                inputNativeID={COMPOSER_INPUT_ID}
                float={composerFloat}
                mentionAt={refQuery}
                insertMention={insertRef}
                mention={mentionCard}
                quotes={composerQuotes}
                focusAt={EDIT_FOCUS}
                banner={callStrip}
                notes={composerNotes}
                quote={
                  // The save can't be called back once asked.
                  <Locked when={editing.saving} keepKeyboard>
                    <ComposerQuote
                      alone
                      title={t("channel.editing")}
                      cancelLabel={t("common.cancel")}
                      onCancel={cancelEdit}
                    />
                  </Locked>
                }
                sendEmpty={editing.sendEmpty}
              />
            ) : null}
            {/* What was being written waits as it was, its files and all. Animated: such a view is never folded away. */}
            <Animated.View style={editing ? styles.waits : null}>
              <ChatComposer
                placeholder={placeholder}
                compactPlaceholder={t(threadId ? "mobile.chat.reply" : "messageRefs.message")}
                onSend={sendFromField}
                hold={holdFromField}
                working={working}
                // GIFs and stickers in the "+", with the photos, and beside the mic in the empty field.
                onPlus={plusFromField}
                onPasteImages={attachFromPanel}
                plusAnchor={plusAnchor}
                media={composerMedia}
                draftKey={draftKeyOf(channelId, threadId)}
                {...(editing ? {} : { inputNativeID: COMPOSER_INPUT_ID, float: composerFloat })}
                mentionAt={refQuery}
                insertMention={insertRef}
                prefill={prefill ?? captionBack}
                insert={quoteInsert}
                quotes={composerQuotes}
                focusAt={replyAt}
                banner={editing ? undefined : callStrip}
                notes={editing ? undefined : composerNotes}
                quote={answered}
                attachments={composerAttachments}
                sendEmpty={pending.length > 0}
                {...(canAttach ? { onLongAsFile: longFromField } : {})}
                mention={mentionCard}
                onType={onType}
                onText={onText}
                onFocusField={onFocusField}
                orgId={orgId}
                channelId={channelId}
                threadId={threadId}
                agentId={dmAgentId}
                replyTo={answers}
                authorId={meId ?? ""}
                voiceOn={voiceOn}
                onVoiceSent={afterVoice}
                prepareVoice={voiceFromField}
                voiceAsk={voiceAsk}
                onRecording={onRecording}
                taking={taking}
              />
            </Animated.View>
          </Animated.View>
        )}
      </DockBox>
    </Animated.View>
  );
}

/**
 * The glass field floats directly over the conversation. Its marker lets UIKit soften the list at the controls,
 * like the search toolbar in Chats. Solid fields keep the page color or the wallpaper aligned with the keyboard.
 */
export function DockBox({
  ref,
  onLayout,
  bottomPad,
  lead = true,
  hasField,
  side,
  wall,
  boxHeight,
  keyboardAt,
  lift,
  children,
}: {
  ref?: RefObject<ComponentRef<typeof View> | null>;
  onLayout?: (e: LayoutChangeEvent) => void;
  /** Under the field: the home indicator's room (part of it hides behind the open keyboard, `lift`). */
  bottomPad: number;
  /**
   * Allow the fade to reach above the box unless the working line stands right over it.
   */
  lead?: boolean;
  /** When false, a notice or a join button takes the place of the field. */
  hasField: boolean;
  /** The box's sides where they aren't the page's (ADR 0212): the readable column's, or past the fold. */
  side?: StyleProp<ViewStyle>;
  /** The conversation's background and the screen's size it is painted at; null without one. */
  wall: { wallpaper: Wallpaper; strength: number; size: { width: number; height: number } } | null;
  /** The box's height as laid out (`onLayout` sets it). */
  boxHeight: SharedValue<number>;
  keyboardAt: KeyboardValues;
  lift: number;
  children: ReactNode;
}) {
  const theme = useTheme();
  const c = theme.colors;
  const fade = dockFade({ lead, glass: hasField && composerGlass(liquidHere, theme) });
  return (
    <View
      ref={ref}
      collapsable={false}
      onLayout={onLayout}
      style={[styles.composer, { paddingBottom: bottomPad }, side]}
    >
      {!fade ? (
        chatDockAnchor
      ) : wall ? (
        <>
          {EDGE_BLUR ? (
            <View pointerEvents="none" style={[styles.edge, fade]}>
              <EdgeBlur edge="bottom" color={c.bg} hold={0} wash={false} style={StyleSheet.absoluteFill} />
            </View>
          ) : null}
          <WallpaperUnder
            wallpaper={wall.wallpaper}
            strength={wall.strength}
            width={wall.size.width}
            height={wall.size.height}
            box={boxHeight}
            keyboard={keyboardAt}
            lift={lift}
          />
        </>
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { top: fade.top }]}>
          <LinearGradient colors={[withOpacity(c.bg, 0), c.bg]} style={{ height: fade.height }} />
          <View style={[styles.grow, { backgroundColor: c.bg }]} />
        </View>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  waits: { display: "none" },
  edge: { position: "absolute", left: 0, right: 0 },
  composer: { paddingHorizontal: DOCK_SIDE, paddingTop: BOX_TOP },
  readOnly: { textAlign: "center", paddingHorizontal: 16, paddingVertical: 12 },
  composerDock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  // The composer's side inset, so the picker and the pills line up with the field under them.
  overDock: { zIndex: 1 },
  float: { paddingHorizontal: DOCK_SIDE },
});
