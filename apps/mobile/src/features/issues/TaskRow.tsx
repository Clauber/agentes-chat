import type { Issue, UnreadTask } from "@agenteschat/client";
import { dueLabel, dueTone } from "@agenteschat/client/lib/format";
import {
  assigneeNames,
  type CardState,
  cardState,
  cardWaits,
  isOpen,
  taskAgentId,
} from "@agenteschat/client/lib/issues";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Icon, ListRow } from "@/ui";
import { router } from "@/ui/navigation";
import { useRowSize } from "@/ui/RoomyPage";
import { useRowDirectory } from "../chat/row-data";
import { Face } from "../shared/Face";
import { GroupFace } from "../shared/GroupFace";
import { useColors, useMeId, useWhen } from "../shared/hooks";
import { MentionCount, Tile } from "../shared/parts";
import { taskLine, taskTitleText } from "./logic";

/** Who has a task, as the face of its row: one of them, several in one tile, whoever works on it in their aura. */
function TaskFace({ issue: i, state, live }: { issue: Issue; state: CardState | null; live: boolean }) {
  const { avatar } = useRowSize();
  const worker = taskAgentId(i);
  const working = state?.kind === "running";
  const [who, ...others] = i.assignees;
  if (who && others.length === 0) {
    const mode = who.id !== worker ? "idle" : working ? "run" : state?.kind === "stalled" ? "rest" : "idle";
    return <Face who={who} size={avatar} live={live && who.type === "agent"} mode={mode} />;
  }
  const of = (type: "agent" | "person") => i.assignees.filter((a) => a.type === type).map((a) => a.id);
  return (
    <GroupFace
      agentIds={of("agent")}
      personIds={of("person")}
      size={avatar}
      working={working && worker ? [worker] : undefined}
    />
  );
}

export interface TaskRowProps {
  issue: Issue;
  /** Its agent moves (a long list stays light). */
  live: boolean;
  /** Its project after what it says. A project's own list leaves it out. */
  project: boolean;
  /** Replies I haven't read in its conversation, and mentions of me among them. */
  unread: number;
  mentions: number;
}

/**
 * A task in the list, as a conversation in Conversas: the face of who has it, its title on two lines at most (its screen
 * says it whole), one sentence of how it stands (`taskLine`), when it is for at the end of its title, or when it was
 * done. What waits on me or has replies I haven't read is marked as a conversation with something new. Drawn again only
 * when its task changes: a letter typed in the search redraws none of the rows that stay.
 */
export const TaskRow = memo(function TaskRow({ issue: i, live, project, unread, mentions }: TaskRowProps) {
  const { t, i18n } = useTranslation();
  const dir = useRowDirectory();
  const meId = useMeId();
  const { short } = useWhen();
  const state = cardState(i, Boolean(i.conversation?.working));
  const worker = taskAgentId(i);
  const agent = worker ? dir.anyAgent(worker) : undefined;
  const names = i.assignees.map((a) => (a.type === "person" && a.id === meId ? t("mobile.issues.you") : dir.nameOf(a)));
  const who = names.length > 0 ? assigneeNames(t, names) : t("mobile.issues.nobody");
  const title = taskTitleText(i.title);
  const line = taskLine(t, i, state, agent ? { id: agent.id, name: agent.name } : null, who);
  const place = project ? i.project?.name : undefined;
  const open = isOpen(i);
  const due = open && i.dueDate ? dueLabel(t, i18n.language, i.dueDate) : null;
  const waits = cardWaits(state);
  return (
    <ListRow
      leading={<TaskFace issue={i} state={state} live={live} />}
      title={title}
      titleLines={2}
      sub={place ? `${line} · ${place}` : line}
      time={open ? due : short(i.updatedAt)}
      {...(due && dueTone(i.dueDate ?? "") === "late" ? { timeTone: "danger" as const } : {})}
      unread={waits || unread > 0}
      {...(mentions > 0 ? { trailing: <MentionCount count={mentions} /> } : { dot: waits || unread > 0 })}
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        // The sentence names its agent. Who else has it is in the faces alone.
        i.assignees.length > 1 && !line.startsWith(who) ? who : null,
        line,
        place,
        open ? due : short(i.updatedAt),
        unread > 0 ? t("shell.unread", { count: unread }) : null,
        mentions > 0 ? t("shell.unreadMentions", { count: mentions }) : null,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={() => router.push(`/issues/${i.number}`)}
    />
  );
});

/** A task known only by what is unread in its conversation: canceled long ago, past what the list reads. */
export function UnreadTaskRow({ task }: { task: UnreadTask & { number: number; title: string } }) {
  const { t } = useTranslation();
  const c = useColors();
  const { avatar } = useRowSize();
  const title = taskTitleText(task.title);
  const words = t("shell.unread", { count: task.unread });
  return (
    <ListRow
      leading={
        <Tile size={avatar}>
          <Icon name="chat" size={24} color={c.ink2} />
        </Tile>
      }
      title={title}
      titleLines={2}
      sub={`#${task.number} · ${words}`}
      unread
      {...(task.mentions > 0 ? { trailing: <MentionCount count={task.mentions} /> } : { dot: true })}
      accessibilityRole="button"
      accessibilityLabel={[title, words, task.mentions > 0 ? t("shell.unreadMentions", { count: task.mentions }) : null]
        .filter(Boolean)
        .join(", ")}
      onPress={() => router.push(`/issues/${task.number}`)}
    />
  );
}
