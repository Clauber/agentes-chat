import { useWikiAction, type WikiPageSummary } from "@agenteschat/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedList, Locked, SheetFoot, SheetTitle } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useUnsavedGuard } from "../settings/parts";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { FolderRow } from "./FolderRow";
import { cleanTitle, goodTitle } from "./logic";
import { TitleField } from "./TitleField";

/** What a page is called and where it is. */
export type PageName = Pick<WikiPageSummary, "title" | "folder">;

/** Another title or folder for a page of the wiki. The links to it follow, and its old address goes on leading to it. */
export function WikiNameTray({ page: p }: { page: PageName & Pick<WikiPageSummary, "slug"> }) {
  const action = useWikiAction(useOrgId());
  const save = async ({ title, folder }: PageName) => {
    let { slug } = p;
    if (folder !== p.folder) slug = (await action.mutateAsync({ type: "move", slug, folder })).slug;
    if (title !== p.title) await action.mutateAsync({ type: "rename", slug, title });
  };
  return <NameTray name={p} save={save} />;
}

/**
 * A page's title and folder, to change in a tray. `save` keeps them, and may answer with what comes once the tray is
 * gone.
 */
export function NameTray({ name: was, save }: { name: PageName; save: (name: PageName) => Promise<unknown> }) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const failed = useFailed();
  const [typed, setTyped] = useState(was.title);
  const [folder, setFolder] = useState(was.folder);
  const [saving, setSaving] = useState(false);
  const title = cleanTitle(typed);
  const changed = title !== was.title || folder !== was.folder;
  const leave = useUnsavedGuard(changed);
  const saved = useHoldWhileBusy(saving);
  const keep = async () => {
    setSaving(true);
    try {
      const then = await save({ title, folder });
      successHaptic();
      leave();
      saved(() => sheet.close(then));
    } catch (error) {
      failed(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <SheetTitle title={t("wiki.renameOrMove")} />
      <Locked when={saving}>
        <TitleField title={typed} onTitle={setTyped} autoFocus />
        <GroupedList>
          <FolderRow folder={folder} onPick={setFolder} />
        </GroupedList>
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={saving}
          disabled={!saving && (!changed || !goodTitle(title))}
          onPress={() => void keep()}
        />
      </SheetFoot>
    </>
  );
}
