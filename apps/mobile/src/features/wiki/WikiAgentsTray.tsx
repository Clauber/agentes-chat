import { useWikiBulk } from "@agenteschat/client";
import { joinNames } from "@agenteschat/client/lib/format";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedList, GroupedRow, Locked, SheetFoot, SheetTitle, useSheetWay } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickSeveral } from "../shared/PickerSheet";
import { agentOptions } from "../shared/pick-options";
import { useBulkSaid } from "./useWikiActs";

/**
 * Which agents read the pages that were picked, in a tray: all of them, or the ones chosen on its next page (none is a
 * choice too). The people who see each page stay as they are. `onSaved` gets the pages that couldn't be changed: in a
 * limited folder one is only narrowed further. When none could, the tray stays, for another choice.
 */
export function WikiAgentsTray({ ids, onSaved }: { ids: string[]; onSaved: (left: string[]) => void }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const said = useBulkSaid();
  const failed = useFailed();
  const { close } = useSheetWay();
  const bulk = useWikiBulk(orgId);
  /** Null: every agent. */
  const [some, setSome] = useState<string[] | null>(null);
  const names = (some ?? []).flatMap((id) => dir.agentById.get(id)?.name ?? []);
  const leave = useUnsavedGuard(some !== null);
  const saved = useHoldWhileBusy(bulk.isPending);
  const choose = () => {
    setSome((was) => was ?? []);
    void pickSeveral({
      title: t("connectorUse.who.some"),
      options: agentOptions(dir.agents, { roles: true }),
      values: some ?? [],
      apply: setSome,
    });
  };
  const save = () =>
    void bulk.mutateAsync({ type: "agents", ids, agentIds: some }).then((r) => {
      said(r, t("wiki.bulk.agentsSaved", { count: r.count }));
      if (r.count === 0) return;
      onSaved(r.failed.map((p) => p.id));
      leave();
      saved(close);
    }, failed);
  return (
    <>
      <SheetTitle title={t("wiki.bulk.agentsTitle", { count: ids.length })} hint={t("wiki.bulk.agentsText")} />
      <Locked when={bulk.isPending}>
        <GroupedList>
          <GroupedRow
            icon="agent"
            label={t("wiki.audienceAgentsAll")}
            checked={some === null}
            onPress={() => setSome(null)}
          />
          <GroupedRow
            icon="checks"
            label={t("connectorUse.who.some")}
            {...(some ? { sub: names.length > 0 ? joinNames(names, t) : t("agentPage.none"), subLines: 0 } : {})}
            checked={some !== null}
            onPress={choose}
          />
        </GroupedList>
      </Locked>
      <SheetFoot>
        <Button variant="primary" wide label={t("common.save")} loading={bulk.isPending} onPress={save} />
      </SheetFoot>
    </>
  );
}
