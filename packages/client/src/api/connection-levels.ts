import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { Level } from "../lib/access-levels";
import { type ConnectionLevelChange, saveConnectionLevels, withConnection } from "../lib/connection-levels";
import { useApi } from "./context";
import { keys } from "./keys";
import { refreshConnectionUsers } from "./queries";
import type { AgentAccess } from "./types";

/**
 * "Quem usa" of a connection, saved at each pick: a check, "Selecionar todos", a level. What is picked shows at once
 * (`picked`) and nothing waits for a save: what is picked while one runs goes together in the next. The agents' cached
 * access takes what the server answers, so no agent is read again.
 */
export function useConnectionLevels(
  orgId: string,
  connectionId: string,
  told: { saved?: () => void; failed: (error: unknown, agentIds: string[]) => void },
) {
  const api = useApi();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Readonly<Record<string, Level>>>({});
  const waiting = useRef(new Map<string, Level>());
  const running = useRef(false);

  const send = async () => {
    const batch = [...waiting.current].map(([id, to]) => ({ id, to }));
    waiting.current.clear();
    const { saved, error } = await saveConnectionLevels(api, orgId, connectionId, batch);
    const read = saved
      .map((s) => ({ s, queryKey: keys.agentAccess(orgId, s.agentId) }))
      .filter(({ queryKey }) => qc.getQueryData(queryKey) !== undefined);
    // A read that began before the save would bring back what it changed.
    await Promise.all(read.map(({ queryKey }) => qc.cancelQueries({ queryKey, exact: true })));
    for (const { s, queryKey } of read)
      qc.setQueryData<AgentAccess>(queryKey, (tree) => tree && withConnection(tree, connectionId, s));
    // One picked again meanwhile stays as picked: it goes in the next save.
    const again = new Set(waiting.current.keys());
    const done = new Set(batch.map((c) => c.id).filter((id) => !again.has(id)));
    setPicked((now) => Object.fromEntries(Object.entries(now).filter(([id]) => !done.has(id))));
    if (error === undefined) told.saved?.();
    else
      told.failed(
        error,
        batch.map((c) => c.id).filter((id) => !saved.some((s) => s.agentId === id)),
      );
    return error === undefined;
  };

  const save = async (changes: readonly ConnectionLevelChange[]) => {
    if (changes.length === 0) return;
    for (const c of changes) waiting.current.set(c.id, c.to);
    setPicked((now) => ({ ...now, ...Object.fromEntries(changes.map((c) => [c.id, c.to])) }));
    if (running.current) return;
    running.current = true;
    let whole = true;
    try {
      while (waiting.current.size > 0) whole = (await send()) && whole;
    } finally {
      running.current = false;
    }
    // What one connection's save says nothing of (a level lowered under "every tool" names the rest) is read again when
    // it is next opened; at once only after a refusal, which may mean an agent or a right changed elsewhere.
    void qc.invalidateQueries({ queryKey: keys.access(orgId), refetchType: whole ? "none" : "active" });
    refreshConnectionUsers(qc, orgId);
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "org" && q.queryKey[4] === "scopes" });
  };
  return { picked, save };
}
