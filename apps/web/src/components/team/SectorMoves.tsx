import type { AgentGroup, TeamAgent } from "@agenteschat/client";
import { useAgentGroups, useAgentsBulk, useTeam } from "@agenteschat/client";
import { groupOf, NO_GROUP } from "@agenteschat/client/lib/agent-groups";
import { errorText } from "@agenteschat/client/lib/errors";
import { Button, Dialog, DialogBody, DialogFooter, Field, Locked, SearchField, Select, Toolbar } from "@agenteschat/ui";
import { type DragEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";

type PickedAgent = Pick<TeamAgent, "id" | "name">;
type Move =
  | { kind: "drag"; agents: PickedAgent[]; over?: string | null }
  | { kind: "confirm" | "moving"; agents: PickedAgent[]; target: string | null | undefined; error?: unknown }
  | { kind: "result"; agents: PickedAgent[]; done: string[]; unchanged: string[]; total: number; error?: unknown };

export function useSectorMoves(agents: TeamAgent[], groups: AgentGroup[], enabled: boolean) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const sectors = useAgentGroups(org.id);
  const team = useTeam(org.id);
  const bulk = useAgentsBulk(org.id);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [q, setQ] = useState("");
  const [move, setMove] = useState<Move | null>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLElement>(null);
  const busy = move?.kind === "moving";
  const selected = agents.filter((a) => picked.has(a.id));
  const target = move?.kind === "confirm" || move?.kind === "moving" ? move.target : undefined;
  const valid = (id: string | null | undefined, list = groups) =>
    id === null || (id !== undefined && list.some((g) => g.id === id));
  const changing = (list: AgentGroup[], ids: readonly PickedAgent[], id: string | null) =>
    ids.filter((a) => (groupOf(list, a.id)?.id ?? null) !== id).map((a) => a.id);
  const destination = (id: string | null | undefined) =>
    id === null ? t("agentGroups.none") : groups.find((g) => g.id === id)?.name;
  const count = target !== undefined && valid(target) && move ? changing(groups, move.agents, target).length : 0;
  const close = () => {
    if (busy) return;
    setMove(null);
    requestAnimationFrame(() =>
      (moveButton.current?.disabled ? region.current : moveButton.current)?.focus({ preventScroll: true }),
    );
  };
  const confirm = (ids: PickedAgent[], id?: string | null) => {
    if (!enabled || busy || ids.length === 0 || (id !== undefined && !valid(id))) return;
    moveButton.current?.focus({ preventScroll: true });
    setMove({ kind: "confirm", agents: ids.map(({ id, name }) => ({ id, name })), target: id });
  };
  const apply = async () => {
    if (move?.kind !== "confirm" || target === undefined || !valid(target) || count === 0) return;
    const intent = { ...move, kind: "moving" as const };
    const pending = new Set(changing(groups, intent.agents, target));
    setMove(intent);
    try {
      const fresh = await sectors.refetch();
      if (fresh.isError) throw fresh.error;
      if (!valid(target, fresh.data)) {
        setMove({ ...intent, kind: "confirm" });
        return;
      }
      const ids = changing(
        fresh.data ?? [],
        intent.agents.filter((a) => pending.has(a.id)),
        target,
      );
      const result =
        ids.length > 0
          ? await bulk.mutateAsync({ type: "sector", changes: ids.map((agentId) => ({ agentId, groupId: target })) })
          : { done: [], failed: [] };
      const refreshed = await Promise.all([sectors.refetch(), team.refetch()]);
      const latest = refreshed[0].data ?? fresh.data ?? [];
      const remaining = new Set(changing(latest, intent.agents, target));
      const unchanged = intent.agents
        .map((a) => a.id)
        .filter((id) => !remaining.has(id) && !result.done.includes(id) && !result.failed.includes(id));
      setPicked((previous) => {
        const next = new Set(previous);
        for (const { id } of intent.agents) next.delete(id);
        for (const id of result.failed) next.add(id);
        for (const id of remaining) next.add(id);
        return next;
      });
      setMove({
        kind: "result",
        agents: intent.agents,
        done: result.done,
        unchanged,
        total: pending.size,
        error: result.error ?? refreshed.find((r) => r.isError)?.error,
      });
    } catch (error) {
      setMove({ ...intent, kind: "confirm", error });
    }
  };
  const drag = move?.kind === "drag" ? move : null;
  const overCount =
    drag && drag.over !== undefined && valid(drag.over) ? changing(groups, drag.agents, drag.over).length : 0;
  const tools = (
    <>
      <Toolbar
        label={t("team.list.filterLabel")}
        search={
          <SearchField
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onClear={() => setQ("")}
            clearLabel={t("filters.clearSearch")}
            placeholder={t("team.list.search")}
            aria-label={t("team.list.search")}
          />
        }
      >
        {enabled && (
          <>
            <Button ref={moveButton} disabled={selected.length === 0 || busy} onClick={() => confirm(selected)}>
              {t("team.sectors.move.title")}
            </Button>
            {selected.length > 0 && (
              <Button disabled={busy} onClick={() => setPicked(new Set())}>
                {t("team.list.bulk.clear")}
              </Button>
            )}
            <span role="status">{t("team.agents", { count: selected.length })}</span>
          </>
        )}
      </Toolbar>
      <p role="status" className="team-sector-move-status">
        {drag?.over !== undefined
          ? overCount > 0
            ? t("team.sectors.move.confirm", { count: overCount, department: destination(drag.over) })
            : t("team.sectors.move.unchanged")
          : ""}
      </p>
      {move && move.kind !== "drag" && (
        <Dialog
          open
          size="sm"
          title={t("team.sectors.move.title")}
          closeLabel={t("common.close")}
          closeDisabled={busy}
          onOpenChange={(on) => !on && close()}
        >
          <DialogBody>
            <p>{move.agents.map((a) => a.name).join(", ")}</p>
            {move.kind === "result" ? (
              <>
                <p role="status">{t("team.sectors.move.result", { count: move.done.length, total: move.total })}</p>
                <ul>
                  {move.agents.map((a) => (
                    <li key={a.id}>
                      {a.name}
                      {": "}
                      {t(
                        move.done.includes(a.id)
                          ? "team.sectors.move.moved"
                          : move.unchanged.includes(a.id)
                            ? "team.sectors.move.unchanged"
                            : "team.sectors.move.failed",
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <Locked when={busy}>
                <Field label={t("agentPage.fields.group")} id="sector-move-target">
                  <Select
                    value={target === null ? NO_GROUP : (target ?? "")}
                    onValueChange={(value) =>
                      setMove({ ...move, kind: "confirm", target: value === NO_GROUP ? null : value, error: undefined })
                    }
                    placeholder={t("team.sectors.move.choose")}
                    options={[
                      ...groups.map((g) => ({ value: g.id, label: g.name })),
                      { value: NO_GROUP, label: t("agentGroups.none") },
                    ]}
                  />
                </Field>
                <p role="status">
                  {target !== undefined && !valid(target)
                    ? t("team.sectors.move.unavailable")
                    : count > 0
                      ? t("team.sectors.move.confirm", { count, department: destination(target) })
                      : target !== undefined
                        ? t("team.sectors.move.unchanged")
                        : t("team.sectors.move.choose")}
                </p>
              </Locked>
            )}
            {move.error != null && <p role="alert">{errorText(t, move.error)}</p>}
          </DialogBody>
          <DialogFooter>
            <Button disabled={busy} onClick={close}>
              {t(move.kind === "result" ? "common.close" : "common.cancel")}
            </Button>
            {move.kind !== "result" && (
              <Button variant="primary" disabled={busy || count === 0} loading={busy} onClick={() => void apply()}>
                {t("team.list.bulk.apply", { count })}
              </Button>
            )}
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
  return {
    tools,
    picked,
    busy,
    region,
    enabled,
    dragging: drag !== null,
    matches: (a: TeamAgent) =>
      `${a.name} ${a.handle} ${a.role}`.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()),
    pick: (id: string, on: boolean) => {
      if (busy) return;
      setPicked((before) => {
        const next = new Set(before);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    },
    row: (agentId: string) => ({
      draggable: !busy,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        if (busy) return e.preventDefault();
        const ids = picked.has(agentId) ? selected : agents.filter((a) => a.id === agentId);
        e.dataTransfer.setData("application/x-agentes-department-agents", JSON.stringify(ids.map((a) => a.id)));
        e.dataTransfer.effectAllowed = "move";
        setMove({ kind: "drag", agents: ids });
      },
      onDragEnd: () => setMove((now) => (now?.kind === "drag" ? null : now)),
    }),
    zone: (groupId: string | null) => ({
      "data-drop": (drag?.over === groupId && overCount > 0) || undefined,
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!drag || !valid(groupId) || changing(groups, drag.agents, groupId).length === 0) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (drag.over !== groupId) setMove({ ...drag, over: groupId });
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setMove((now) => (now?.kind === "drag" ? { ...now, over: undefined } : now));
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!drag || !valid(groupId)) return;
        e.preventDefault();
        if (changing(groups, drag.agents, groupId).length === 0) return setMove(null);
        confirm(drag.agents, groupId);
      },
    }),
  };
}
