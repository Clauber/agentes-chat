import { type Issue, type IssueConversationRef, keys, useApi, useTaskUnread } from "@agenteschat/client";
import { mayAsk } from "@agenteschat/client/lib/audience";
import { draftKeyOf } from "@agenteschat/client/lib/composer-drafts";
import { taskAgentId } from "@agenteschat/client/lib/issues";
import { useQueryClient } from "@tanstack/react-query";
import { memo, useMemo, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { drafts } from "@/lib/drafts";
import { useOrg } from "@/providers/org";
import { DOCK, type DockShape } from "@/ui";
import { router } from "@/ui/navigation";
import { useTalkMessages, useTalkRuns } from "../live-files/talk/hooks";
import { useAskGlass } from "../shared/AskGlass";
import { useDirectory, useErrorToast, useOrgId } from "../shared/hooks";
import { useLatest } from "../shared/parts";
import { TalkRests } from "../shared/TalkRests";
import { useSayIn } from "../shared/useSayIn";
import { taskConversationHref } from "./logic";

/** Where the words for a task's conversation wait while there is none. */
const unmadeKey = (taskId: string) => `ask:task:${taskId}`;
/** Where the words not sent are kept: with the conversation's own field, once there is one. */
const wordsKey = ({ id, conversation }: Pick<Issue, "id" | "conversation">) =>
  conversation ? draftKeyOf(conversation.channelId, conversation.rootId) : unmadeKey(id);

/**
 * The glass at a task's foot, over its conversation (ADR 0145), made on first use: it says what an agent is doing there,
 * what was said and not read, or that one may talk about the task; pressed, it is the place to write. What is said there
 * reaches the task's agent by itself, so nobody has to be named. `open`: to the conversation, at a message when one is
 * named.
 */
export function useTaskGlass(i: Issue): { shape: DockShape | null; open: (messageId?: string | null) => void } {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const api = useApi();
  const qc = useQueryClient();
  const { org } = useOrg();
  const dir = useDirectory();
  const sayIn = useSayIn();
  const failed = useErrorToast();
  // As the server picks whom a message there is for: who has it, else the agent that made it.
  const worker = taskAgentId(i) ?? (i.createdBy.type === "agent" ? i.createdBy.id : null);
  const found = worker ? dir.agentById.get(worker) : undefined;
  const agent = found && !found.former && mayAsk(org, found) ? found : null;
  const talk = i.conversation ?? null;

  const conversation = useLatest(async (): Promise<IssueConversationRef> => {
    if (talk) return talk;
    const made = await api.issues.conversation(orgId, i.id);
    // What was being written goes with it, before its field first reads it.
    const waiting = drafts.get(unmadeKey(i.id));
    if (waiting) {
      drafts.set(draftKeyOf(made.channelId, made.rootId), waiting);
      drafts.set(unmadeKey(i.id), "");
    }
    qc.setQueryData<Issue>(keys.issue(orgId, i.number), (now) =>
      now && !now.conversation
        ? { ...now, conversation: { ...made, count: 0, lastAt: null, participants: [], working: false } }
        : now,
    );
    return made;
  });
  // One at a time: a second tap while the first is still opening would push it twice.
  const opening = useRef(false);
  const open = useLatest((messageId?: string | null) => {
    if (opening.current) return;
    opening.current = true;
    conversation()
      .then((at) => router.push(taskConversationHref(at, messageId)), failed)
      .finally(() => {
        opening.current = false;
      });
  });
  const send = async (body: string) => {
    const at = await conversation();
    const how = await sayIn({
      channelId: at.channelId,
      threadId: at.rootId,
      body,
      calls: agent ? [agent.id] : [],
    });
    void qc.invalidateQueries({ queryKey: keys.issue(orgId, i.number) });
    return { how, open: () => open() };
  };

  const hint = t("issues.conversation.start");
  const short = t("mobile.issues.talk");
  const ask = useAskGlass({ agent, alone: true, hint, short, keep: wordsKey(i), send, long: () => open() });
  const write = useLatest(() => ask?.write());
  const read = useLatest(() => open());
  // Who can't write there still reads what was said.
  const rest: DockShape | null =
    ask || talk?.count
      ? {
          key: "rest",
          height: DOCK.height,
          content: (
            <TaskRests
              issue={i}
              agentId={agent?.id ?? null}
              hint={hint}
              short={short}
              writes={ask !== null}
              onWrite={write}
              onOpen={read}
            />
          ),
        }
      : null;
  return { shape: ask?.shape ?? rest, open };
}

/** The glass with nothing in one's hands. It hears the conversation by itself, so its news never draws the page. */
const TaskRests = memo(function TaskRests({
  issue: i,
  ...glass
}: {
  issue: Issue;
  agentId: string | null;
  hint: string;
  short: string;
  writes: boolean;
  onWrite: () => void;
  onOpen: () => void;
}) {
  const orgId = useOrgId();
  const qc = useQueryClient();
  const talk = i.conversation ?? null;
  const messages = useTalkMessages(talk);
  const atWork = useTalkRuns(talk, () => void qc.invalidateQueries({ queryKey: keys.issue(orgId, i.number) }));
  // The page says it above, step by step.
  const told = i.work?.runId;
  const tracked = i.backgroundWork?.runId;
  const runs = useMemo(
    () => atWork.filter(({ runId }) => runId !== told && runId !== tracked),
    [atWork, told, tracked],
  );
  const { unread, mentions } = useTaskUnread(orgId, i.id);
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.get(wordsKey(i)));
  return (
    <TalkRests
      {...glass}
      draft={draft}
      runs={runs}
      messages={messages}
      count={talk?.count ?? 0}
      unread={unread}
      mentions={mentions}
    />
  );
});
