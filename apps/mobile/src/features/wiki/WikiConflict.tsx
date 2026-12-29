import { ApiError, useWikiAction, type WikiPage } from "@agenteschat/client";
import { diffLines } from "@agenteschat/ui/diff";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedHeader, Locked, SheetFoot, SheetTitle } from "@/ui";
import { useFailed } from "../routines/hooks";
import { useHoldWhileBusy } from "../shared/hold-screen";
import { useOrgId } from "../shared/hooks";
import { ProseDiff } from "../shared/ProseDiff";
import { useSheet } from "../shared/SheetHost";
import { useWikiAuthor } from "./useWikiAuthor";

/**
 * What a save that was refused says: the page as somebody saved it meanwhile (`read` again), or nothing, once why it
 * failed was told.
 */
export function useSavedMeanwhile(read: () => Promise<WikiPage>) {
  const failed = useFailed();
  return async (error: unknown): Promise<WikiPage | null> => {
    if (error instanceof ApiError && error.code === "version_conflict") {
      const page = await read().catch(() => null);
      if (page) return page;
    }
    failed(error);
    return null;
  };
}

/**
 * Somebody saved the page while one wrote in it, in a tray over the writing: by whom, what is different, and which of the
 * two stays. Closed with no answer, one goes on writing.
 */
export function WikiConflict({
  mine,
  theirs: found,
  read,
  onMine,
  onTheirs,
}: {
  mine: string;
  /** The page as it is saved now. */
  theirs: WikiPage;
  read: () => Promise<WikiPage>;
  onMine: () => void;
  onTheirs: () => void;
}) {
  const { t } = useTranslation();
  const sheet = useSheet();
  const author = useWikiAuthor();
  const action = useWikiAction(useOrgId());
  const meanwhile = useSavedMeanwhile(read);
  const [theirs, setTheirs] = useState(found);
  const lines = useMemo(() => diffLines(theirs.body.split("\n"), mine.split("\n")), [theirs.body, mine]);
  const saved = useHoldWhileBusy(action.isPending);
  const keep = () =>
    void action
      .mutateAsync({ type: "update", slug: theirs.slug, input: { body: mine, baseVersion: theirs.version } })
      .then(
        () => saved(() => sheet.close(onMine)),
        async (error) => {
          const again = await meanwhile(error);
          if (again) setTheirs(again);
        },
      );
  return (
    <>
      <SheetTitle
        title={t("wiki.conflictTitle")}
        subtitle={t("wiki.conflictText", { who: author(theirs.updatedBy).by })}
      />
      <Locked when={action.isPending}>
        <GroupedHeader>{t("wiki.conflictDiff")}</GroupedHeader>
        <ProseDiff lines={lines} />
      </Locked>
      <SheetFoot>
        <Button variant="primary" wide label={t("wiki.keepMine")} loading={action.isPending} onPress={keep} />
        <Button
          variant="secondary"
          wide
          label={t("wiki.keepTheirs")}
          disabled={action.isPending}
          onPress={() => sheet.close(onTheirs)}
        />
      </SheetFoot>
    </>
  );
}
