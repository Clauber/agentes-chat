import {
  type Routine,
  type RoutineAhead,
  useModels,
  useRoutineAction,
  useRoutineModel,
  useRoutines,
} from "@agenteschat/client";
import { ownActionName, routineVaultKey, splitOwnActions } from "@agenteschat/client/lib/approval-words";
import { formatTokensShort, formatUsd } from "@agenteschat/client/lib/format";
import { can } from "@agenteschat/client/lib/permissions";
import {
  AGENTS_MODEL,
  pickedRoutineModel,
  routineModelRows,
  routineModelSeen,
  routineModelText,
} from "@agenteschat/client/lib/routine-model";
import { healthWords, usageParts, whereItRuns } from "@agenteschat/client/lib/routine-view";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow, SheetTitle, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { approvalTitleText, useCancelAhead } from "../approvals/parts";
import { useDirectory, useNamesComputers, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";
import { useSheet } from "../shared/SheetHost";
import { usePicked } from "../shared/usePicked";
import { useFailed, useSay } from "./hooks";
import { zoneOf } from "./logic";
import { nextLabel } from "./rule";

/**
 * What a routine runs with and what it does without asking, a row each: its model, its computer, its week, its own
 * actions and its Vault keys, which open in a tray where each is taken off alone. Null for who sees none of it.
 */
export function useRoutineSettings(r: Routine): ReactElement | null {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const say = useSay();
  const sheet = useSheet();
  const own = splitOwnActions(r.ownActions ?? []);
  // Only where the workspace has more than one computer, by its name.
  const runsOn = whereItRuns(r.brain, useNamesComputers());
  const health = healthWords(r.health);
  const usage = usageParts(r.usage, can(org, "view_usage"));
  const used = usage
    ? [
        t("routines.usage.runs", { count: usage.runs }),
        usage.tokens !== null
          ? t("routines.usage.tokens", { tokens: formatTokensShort(t, i18n.language, usage.tokens) })
          : null,
        usage.costUsd !== null ? t("routines.usage.cost", { cost: formatUsd(i18n.language, usage.costUsd) }) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const model = routineModelSeen(r);
  if (!model && !runsOn && !health && !used && !r.canSeeDetails) return null;
  const alone = t("routines.panel.ownActions");
  return (
    <GroupedList>
      {model ? <ModelRow key="model" routine={r} /> : null}
      {runsOn ? <GroupedRow key="on" icon="laptop" label={t("routines.panel.runsOn")} value={runsOn} /> : null}
      {health || used ? (
        <GroupedRow
          key="week"
          icon="chart"
          label={health ? health.map(say).join(" · ") : t("routines.panel.usage")}
          labelLines={0}
          {...(used ? { sub: used, subLines: 0 } : {})}
        />
      ) : null}
      {r.canSeeDetails ? (
        own.apps.length > 0 ? (
          <GroupedRow
            key="own"
            icon="bolt"
            label={alone}
            value={String(own.apps.length)}
            chevron
            onPress={() => sheet.open(<AloneTray routine={r} what="apps" />)}
          />
        ) : (
          <GroupedRow
            key="own"
            icon="bolt"
            label={alone}
            hint={{ name: t("common.about", { label: alone }), text: t("routines.ownActions.none") }}
            status={t("routines.ownActions.noneShort")}
            subLines={0}
          />
        )
      ) : null}
      {r.canSeeDetails && own.keys.length > 0 ? (
        <GroupedRow
          key="keys"
          icon="key"
          label={t("routines.vaultKeys.title")}
          value={String(own.keys.length)}
          chevron
          onPress={() => sheet.open(<AloneTray routine={r} what="keys" />)}
        />
      ) : null}
    </GroupedList>
  );
}

/**
 * The model its runs think with (ADR 0331), a widget's routine's too: its agent's, or one its agent's AI offers. Who may
 * change the routine picks it, saved at once; anyone else reads it while it has one of its own.
 */
function ModelRow({ routine: r }: { routine: Routine }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const agent = useDirectory().nameOf({ type: "agent", id: r.agentId });
  const failed = useFailed();
  const offered = useRoutineModel(orgId, r.id, r.canManage);
  const models = useModels().data?.models ?? [];
  const action = useRoutineAction(orgId);
  const { picked, save } = usePicked<string>();
  const label = t("routines.panel.model");
  const rows = routineModelRows(t, r, agent, offered.data, models);
  const now = picked ?? rows.find((m) => m.checked)?.value ?? AGENTS_MODEL;
  const pick = async () => {
    // Pressed before what its agent's AI offers came: it waits for it.
    const view = offered.data ?? (await offered.refetch()).data;
    if (!view) return failed(null);
    const choices = routineModelRows(t, r, agent, view, models);
    const model = await pickOne({
      title: label,
      note: t("routines.model.hint"),
      options: choices.map((m) => ({
        key: m.value,
        label: m.label,
        ...(m.sub ? { sub: m.sub } : {}),
        ...(m.maker ? { keywords: m.maker } : {}),
      })),
      value: now,
      search: choices.length > 6,
      lit: true,
    });
    if (model === null || model === now) return;
    const patch = { model: pickedRoutineModel(model) };
    save(model, () => action.mutateAsync({ type: "update", id: r.id, patch })).catch(failed);
  };
  return (
    <GroupedRow
      icon="brain"
      label={label}
      value={(picked && rows.find((m) => m.value === picked)?.label) || routineModelText(t, r, agent)}
      {...(r.canManage ? { menu: true, onPress: () => void pick() } : {})}
    />
  );
}

/**
 * What each run does in its apps without asking, or the Vault keys its commands use: who may change the routine takes
 * each off alone, with a way to put it back.
 */
function AloneTray({ routine, what }: { routine: Routine; what: "apps" | "keys" }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const failed = useFailed();
  const sheet = useSheet();
  const action = useRoutineAction(orgId);
  const r = useRoutines(orgId).data?.find((x) => x.id === routine.id) ?? routine;
  const before = r.ownActions ?? [];
  const own = splitOwnActions(before);
  const set = (ownActions: string[], onSuccess?: () => void) =>
    void action.mutateAsync({ type: "update", id: r.id, patch: { ownActions } }).then(onSuccess, failed);
  const askAgain = (dropped: (action: string) => boolean) => {
    set(
      before.filter((a) => !dropped(a)),
      () =>
        toast({
          title: t("agentPage.access.always.removed", { name: dir.nameOf({ type: "agent", id: r.agentId }) }),
          icon: "check",
          action: { label: t("members.undo"), onPress: () => set(before) },
        }),
    );
    // The last one of them: there is nothing left to show.
    if (own[what].length === 1) sheet.close();
  };
  return (
    <>
      <SheetTitle
        title={t(what === "apps" ? "routines.panel.ownActions" : "routines.vaultKeys.title")}
        subtitle={t(what === "apps" ? "routines.ownActions.hintShort" : "routines.vaultKeys.hint")}
        {...(what === "apps" ? { hint: t("routines.ownActions.hint") } : {})}
      />
      <GroupedList>
        {own[what].map((name) => {
          const said = what === "apps" ? ownActionName(t, name) : name;
          return (
            <GroupedRow
              key={name}
              label={said}
              labelLines={0}
              {...(what === "keys" ? { icon: "key" as const } : {})}
              {...(r.canManage
                ? {
                    remove: {
                      label:
                        what === "apps"
                          ? t("routines.ownActions.remove", { action: said })
                          : t("routines.vaultKeys.remove", { key: said }),
                      onPress: () => askAgain((a) => (what === "apps" ? a === name : routineVaultKey(a) === name)),
                    },
                    disabled: action.isPending,
                  }
                : {})}
            />
          );
        })}
      </GroupedList>
    </>
  );
}

/**
 * An action prepared for one of its runs (`schedule_action`): what it does and when, opening its request; the "×"
 * withdraws it (it won't run) for whoever may.
 */
export function AheadRow({ action: a, routine: r }: { action: RoutineAhead; routine: Routine }) {
  const { t, i18n } = useTranslation();
  const cancel = useCancelAhead();
  const title = approvalTitleText(t, { ...a, email: null });
  return (
    <GroupedRow
      icon={a.status === "approved" ? "clock" : "wait"}
      label={title}
      sub={t(a.status === "approved" ? "routines.ahead.approved" : "routines.ahead.pending", {
        when: nextLabel(i18n.language, a.runAt, zoneOf(r)),
      })}
      onPress={() => router.push(`/approval/${a.id}`)}
      {...(a.canCancel && !cancel.pending
        ? { remove: { label: `${t("approval.ahead.cancel")}: ${title}`, onPress: () => cancel.cancel(a.id) } }
        : {})}
    />
  );
}
