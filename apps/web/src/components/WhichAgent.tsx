import type { Agent } from "@agenteschat/client";
import { useAgents } from "@agenteschat/client";
import type { Level } from "@agenteschat/client/lib/access-levels";
import { checkedLevel, levelChoices, whoCanUseText } from "@agenteschat/client/lib/connector-use";
import { checkedAtFirst, likeliestFirst } from "@agenteschat/client/lib/which-agent";
import { Button, DialogBody, DialogFooter, Locked } from "@agenteschat/ui";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LevelMenu, WhoChecks, type WhoShown } from "@/components/ConnectorDialog";
import { useConnectHere } from "@/components/connect-here";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { type ToastAction, useToast } from "@/lib/toast";

/** An agent picked as something connects, with its level. */
export interface AgentPick {
  agent: Agent;
  level: Level;
}

/**
 * How connecting a mailbox or a database ends: which agent uses it, the likeliest one listed first (`likeliestFirst`)
 * and checked (`checkedAtFirst`), at the most it may have there. "Pronto" gives it to the ones checked and to no one else;
 * "Ninguém por enquanto" ends with nobody, and so does a person with no agent to give it to. What each may read and do
 * is changed after, from the notice's "Ajustar" (`useConnectedNotice`).
 */
export function WhichAgent({
  mayGive,
  has,
  personal = false,
  levels,
  waits = false,
  under,
  give,
  leave,
  onEnd,
}: {
  mayGive: (agent: Agent) => boolean;
  /** The agents that have another of its kind; undefined while that is read. */
  has: ReadonlySet<string> | undefined;
  /** One person's own: checked only on an agent of theirs, or one that has another of theirs. */
  personal?: boolean;
  levels: readonly Level[];
  /** What shows in `under` is still being read: "Pronto" would leave it out. */
  waits?: boolean;
  /** In sight under the list, whatever its length: what starts with the agents picked, what to know before giving it. */
  under?: (picked: Agent[], list: Agent[]) => ReactNode;
  /** Saves an agent's level there; "none" takes it back. */
  give: (agentId: string, level: Level) => Promise<unknown>;
  /** What the dialog's × does here: it ends with who has it by then, and does nothing while it saves. */
  leave: RefObject<() => void>;
  /** `total`: how many agents the workspace has. */
  onEnd: (picks: AgentPick[], total: number) => void;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const forAgent = useConnectHere().agentId;
  const agents = useAgents(org.id);
  const list = useMemo(
    () => (has ? likeliestFirst((agents.data ?? []).filter(mayGive), { forAgent, has, me: me.user.id }) : []),
    [agents.data, mayGive, forAgent, has, me.user.id],
  );
  const total = agents.data?.length ?? 0;
  const [picked, setPicked] = useState<Record<string, Level> | null>(null);
  const top = checkedLevel(levels, "none") as Level;
  const first = has && checkedAtFirst(list, { personal, has, me: me.user.id });
  const now = picked ?? (first ? { [first.id]: top } : {});
  const level = (id: string): Level => now[id] ?? "none";
  const set = (ids: readonly string[], to: (id: string) => Level) =>
    setPicked({ ...now, ...Object.fromEntries(ids.map((id) => [id, to(id)])) });
  const picks = list.flatMap((agent) => (level(agent.id) === "none" ? [] : [{ agent, level: level(agent.id) }]));
  // Who has it by now: kept across tries, as one refused halfway leaves it with the agents before it.
  const given = useRef(new Map<string, AgentPick>());
  const saving = useMutation({
    mutationFn: async (to: AgentPick[]) => {
      for (const id of [...given.current.keys()]) {
        if (to.some((p) => p.agent.id === id)) continue;
        await give(id, "none");
        given.current.delete(id);
      }
      for (const p of to) {
        await give(p.agent.id, p.level);
        given.current.set(p.agent.id, p);
      }
    },
    onSuccess: (_, to) => onEnd(to, total),
  });
  leave.current = () => !saving.isPending && onEnd([...given.current.values()], total);
  const loaded = agents.isSuccess && has !== undefined;
  const nobodyToAsk = loaded && list.length === 0;
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (nobodyToAsk) end.current([], total);
  }, [nobodyToAsk, total]);
  const choices = levelChoices(levels);
  const menu = (label: string, value: Level | null, onChange: (level: Level) => void) =>
    choices.length > 0 ? (
      <LevelMenu label={label} value={value} choices={choices} busy={saving.isPending} onChange={onChange} />
    ) : null;
  const who: WhoShown = {
    list,
    loaded,
    level,
    levels: [...levels],
    busy: saving.isPending,
    save: async () => {},
    check: (ids, on) => set(ids, (id) => (on ? (checkedLevel(levels, level(id)) as Level) : "none")),
    line: (a) => a.role || null,
    tail: (a) =>
      level(a.id) === "none"
        ? null
        : menu(t("connectorUse.who.levelOf", { name: a.name }), level(a.id), (to) => set([a.id], () => to)),
    allTail: () => null,
  };
  return (
    <>
      {agents.isError && !agents.data ? (
        <DialogBody>
          <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
        </DialogBody>
      ) : loaded ? (
        <>
          <WhoChecks who={who} />
          <Locked when={saving.isPending}>
            {under?.(
              picks.map((p) => p.agent),
              list,
            )}
          </Locked>
        </>
      ) : (
        <DialogBody>
          <LoadingList count={3} />
        </DialogBody>
      )}
      <DialogFooter bar note={loaded ? t("connectorUse.who.picked", { count: picks.length }) : undefined}>
        <Button
          disabled={saving.isPending}
          onClick={() => (given.current.size > 0 ? saving.mutate([]) : onEnd([], total))}
        >
          {t("connectFlow.done.nobodyYet")}
        </Button>
        <Button
          variant="primary"
          disabled={picks.length === 0 || waits || saving.isPending}
          loading={saving.isPending}
          onClick={() => saving.mutate(picks)}
        >
          {t("connectFlow.done.ok")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** The one notice a mailbox or a database connects with: who can use it, and "Ajustar", which opens all of it. */
export function useConnectedNotice() {
  const { t } = useTranslation();
  const toast = useToast();
  return (name: string, picks: readonly AgentPick[], total: number, adjust: Omit<ToastAction, "label">) =>
    toast.show(
      t("connectors.connectedToast", { name }),
      "success",
      { label: t("connectorUse.adjust"), ...adjust },
      picks.length === 0
        ? t("connectFlow.done.nobody")
        : whoCanUseText(t, { names: picks.map((p) => p.agent.name), total }),
    );
}
