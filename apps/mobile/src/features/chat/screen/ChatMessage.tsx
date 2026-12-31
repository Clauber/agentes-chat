import type { Message, MessageReceipt, ThreadInfo } from "@agenteschat/client";
import { runPosition } from "@agenteschat/client/lib/chat";
import type { WorkMove } from "@agenteschat/client/lib/long-work";
import { routineReplyOf } from "@agenteschat/client/lib/routines";
import { memo, useCallback, useContext, useMemo, useState } from "react";
import { View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { markChatOpening, PERF_BENCH } from "@/lib/perf-bench";
import { FoldedMessage } from "../../moderation/BlockedHere";
import { PushOfferLine } from "../../push/PushOfferLine";
import { FanStrip } from "../../queue/parts";
import { useColors } from "../../shared/hooks";
import { AgentReceiptLine, EveryoneLine } from "../AgentReceipts";
import { OpenedMessagesContext } from "../ClippedMessage";
import type { HoldList } from "../hold/logic";
import { HoldPartsContext } from "../hold/store";
import { useMessageHold } from "../hold/useMessageHold";
import { keepOpen, keptOpen } from "../kept-sizes";
import { isPage } from "../logic";
import { useRowLook } from "../look";
import { MessageRow } from "../MessageRow";
import type { QuotedMessage } from "../OriginalCard";
import { ReportRow } from "../RoutineReport";
import { useRowDirectory, useRowFolds } from "../row-data";
import { SwipeReply } from "../SwipeReply";
import type { MessageActionsContext, MessageChanges } from "../sheets";
import { ENTER } from "./constants";
import type { MessageItem } from "./rows";

const foldedKey = (id: string) => `folded:${id}`;

/** What every message row of the conversation is handed alike: callbacks that keep their identity. */
export interface RowHands {
  onReply: (m: Message) => void;
  /** "Select text" in its menu: its words open in place, to copy or quote a passage of them. */
  onSelectText: (m: Message) => void;
  onMission: (goal: string, threadId: string) => void;
  onRemind: (m: Message) => void;
  onMoveWork: (change: WorkMove) => void;
  changes: MessageChanges;
  /** "+" beside a held message's quick reactions: every other emoji (`ReactionPicker`). */
  onMoreReactions: (m: Message) => void;
  onRetry: (m: Message) => void;
  onDiscard: (m: Message) => void;
  onQuote: (reply: QuotedMessage) => void;
  onResend: (m: Message) => Promise<unknown> | undefined;
  onOfferDone: () => void;
}

/**
 * A message's row with what stands around it: the swipe that answers it, the hold that lifts it with its reactions
 * and its actions (ADR 0310), and under it the strip of the agents it called, its receipt's line and the
 * notifications' offer. Kept as it was unless what is its own changes: a receipt arriving, a thread's link or the lit
 * row redraw that one row, never every row on screen. Its actions are built only once it is held (`HoldMenu`). A row
 * mounted again as it scrolls back into view plays nothing in again (`skipEntering`); what shows up on it later still
 * comes in. One that scrolls away takes all of it along (`skipExiting`): a part fading out by itself would hold the old
 * row up where the list already draws another.
 */
export const ChatMessage = memo(function ChatMessage({
  item,
  fresh,
  lit,
  isThread,
  meId,
  canReply,
  canMission,
  thread,
  replying,
  menuThread,
  aboveThread,
  markReceipt,
  seenBy,
  tail,
  fanReceipt,
  line,
  lineReceipt,
  connectInline,
  offer,
  list,
  hands,
}: {
  item: MessageItem;
  /** Just arrived at the bottom: it rises in, but for a reply that starts with the face its working line had. */
  fresh: boolean;
  /** The message gone to, lit for a moment. */
  lit: boolean;
  isThread: boolean;
  meId: string | null;
  canReply: boolean;
  canMission: boolean;
  /** The thread it starts, a link under it in the conversation. */
  thread: ThreadInfo | undefined;
  /** The agents replying in the thread under it before it has a link, comma-joined (`replyingUnder`). */
  replying: string | undefined;
  /** The thread its menu works with: the one it starts or the one it is in. */
  menuThread: ThreadInfo | undefined;
  aboveThread: boolean;
  /** The agents' receipt its mark shows, on the row that wears it. */
  markReceipt: MessageReceipt | undefined;
  seenBy: string | undefined;
  /** The conversation's last message, on a page (`tailKeyOf`): mine says there when it was sent and who saw it. */
  tail: boolean;
  /** The receipt of an agent's message that called several agents, or of a mention of everyone. */
  fanReceipt: MessageReceipt | undefined;
  /** Its receipt's line under it (the one message that has it), with that receipt. */
  line: boolean;
  lineReceipt: MessageReceipt | undefined;
  connectInline: boolean;
  /** The notifications' offer under it. */
  offer: boolean;
  /** The list it is in, asked as it is held. */
  list: HoldList;
  hands: RowHands;
}) {
  const m = item.message;
  // Measuring builds only: when the opening's first message row drew (`perf-bench`).
  if (PERF_BENCH) markChatOpening("firstRow");
  const c = useColors();
  const dir = useRowDirectory();
  const { onReply, onSelectText, onMission, onRemind, onMoveWork, onMoreReactions, changes } = hands;
  const reply = useCallback(() => onReply(m), [onReply, m]);
  // A page keeps a routine's own report in the message's menu: picked, the message opens with it over its words.
  const opened = useContext(OpenedMessagesContext);
  const routine = routineReplyOf(m);
  const answers = item.stack === "first" || item.stack === "line" ? null : routine?.noticeId;
  const page = isPage(useRowLook().style);
  const [reportAsked, setReportAsked] = useState(0);
  const onReport = useMemo(
    () =>
      answers && page && opened
        ? () => {
            keepOpen(`report:${m.id}`, true);
            opened.open(m.id);
            setReportAsked((times) => times + 1);
          }
        : undefined,
    [answers, page, opened, m.id],
  );
  const menu = useMemo<MessageActionsContext>(
    () => ({
      message: m,
      canMission,
      inThread: isThread,
      thread: menuThread,
      onMission,
      onRemind,
      onReply: canReply ? onReply : undefined,
      onMoveWork: canReply ? onMoveWork : undefined,
      changes,
      // Its words in a sheet to select: copied anywhere, quoted where I can write (`SelectTextSheet`).
      onSelectText,
      onMoreReactions: m.local ? undefined : onMoreReactions,
      onReport,
    }),
    [
      m,
      canMission,
      isThread,
      menuThread,
      onMission,
      onRemind,
      onMoveWork,
      canReply,
      onReply,
      onSelectText,
      onMoreReactions,
      changes,
      onReport,
    ],
  );
  // Of somebody I blocked: one line, until I ask for this one (kept while the app runs, as an opened part is). Shown,
  // it says whose it is, though the one above is theirs too.
  const folds = useRowFolds(m.author);
  const [asked, setAsked] = useState(() => keptOpen(foldedKey(m.id)));
  const grouped = item.grouped && !folds;
  // Held still, it lifts over the conversation (ADR 0310). A message still on its way is held too: its menu holds
  // what works before the server has it. The place a deleted one keeps has nothing to do.
  const hold = useMessageHold({ context: menu, mine: m.author.id === meId, list, off: m.deleted === true });
  // A routine's earlier report of the day is a line (`stackReports`), under the same hold and the same swipe.
  const row =
    item.stack === "first" || item.stack === "line" ? (
      <ReportRow message={m} headTime={item.headTime} lit={lit} onLongPress={hold.open} />
    ) : (
      <MessageRow
        message={m}
        grouped={grouped}
        run={runPosition(grouped, item.continued ?? false)}
        above={item.above}
        aboveThread={aboveThread}
        works={item.works}
        before={item.before}
        elsewhere={item.elsewhere}
        linedTasks={item.linedTasks}
        onCard={item.onCard}
        wordless={item.wordless}
        named={item.named}
        sharedRoot={item.sharedRoot}
        meId={meId}
        thread={thread}
        replying={replying}
        inThread={isThread}
        canReply={canReply}
        {...(hold.open ? { onLongPress: hold.open } : {})}
        onRetry={hands.onRetry}
        onDiscard={hands.onDiscard}
        onQuote={hands.onQuote}
        receipt={markReceipt}
        seenBy={seenBy}
        tail={tail}
        lit={lit && routine !== null}
        reportAsked={reportAsked}
      />
    );
  const parts = (
    <>
      {/* Swipe right to answer it (a quote above the field), once a finger that moved has failed the hold; hold it to
          lift it with its reactions and its actions. A message still on its way can't be swiped, and its menu offers
          only copying its words; the same views stand around it either way, so it isn't drawn again when it turns
          sent. The hold draws the plain view around the row (the row can be a fragment: a pair row, a quote). */}
      <SwipeReply enabled={canReply && !m.local && !m.deleted} onReply={reply} waitFor={hold.gesture}>
        <GestureDetector gesture={hold.gesture}>
          <Animated.View style={hold.style}>
            <LayoutAnimationConfig skipExiting>
              <View ref={hold.rowRef} collapsable={false}>
                <HoldPartsContext.Provider value={hold.parts}>{row}</HoldPartsContext.Provider>
              </View>
            </LayoutAnimationConfig>
          </Animated.View>
        </GestureDetector>
      </SwipeReply>
      <LayoutAnimationConfig skipEntering>
        {m.author.type === "agent" && m.mentionedAgentIds.length > 1 ? (
          <FanStrip message={m} receipt={fanReceipt} />
        ) : null}
        {m.meta?.everyoneShape ? <EveryoneLine message={m} receipt={fanReceipt} mine={m.author.id === meId} /> : null}
        {line && !m.deleted ? (
          <AgentReceiptLine
            message={m}
            receipt={lineReceipt}
            mine={m.author.id === meId}
            connectInline={connectInline}
            onRetry={hands.onResend}
          />
        ) : null}
        {offer ? <PushOfferLine agent={dir.nameOf(m.author)} onDone={hands.onOfferDone} /> : null}
      </LayoutAnimationConfig>
    </>
  );
  const litStyle = lit ? { backgroundColor: c.sunken } : undefined;
  // My own words are there at once, whole (as every chat app's): only someone else's rise in. Only a row that mounts
  // fresh is an animated view, for its whole life (a view that changed kind would mount the row again): the rows a
  // scroll mounts, nearly all of them, are plain views.
  const [risesIn] = useState(() => fresh && m.author.id !== meId);
  if (folds && !asked)
    return (
      <View style={litStyle}>
        <FoldedMessage
          onShow={() => {
            keepOpen(foldedKey(m.id), true);
            setAsked(true);
          }}
        />
      </View>
    );
  return risesIn ? (
    <Animated.View entering={ENTER} style={litStyle}>
      {parts}
    </Animated.View>
  ) : (
    <View style={litStyle}>{parts}</View>
  );
});
