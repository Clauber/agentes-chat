import { useWikiAction, useWikiBulk, useWikiFolderAction, type WikiPageSummary } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { sameWikiAccess, wikiAccessDraft } from "@agenteschat/client/lib/wiki";
import {
  accessIn,
  cleanFolder,
  folderAccess,
  folderName,
  foldersIn,
  inFolder,
  pageAccess,
  parentFolder,
  pathSaid,
} from "@agenteschat/client/lib/wiki-places";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Icon,
  Input,
  Locked,
  SearchSelect,
  type SelectOption,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { useAccessSaid } from "./WikiAccess";
import { useWiki, type WikiPlace } from "./WikiActions";
import { bulkLine } from "./WikiBulk";

/** What is being named or put somewhere. */
export type Placing =
  | { kind: "new"; parent: string }
  | { kind: "folder"; folder: string }
  | { kind: "page"; page: WikiPageSummary }
  | { kind: "pages"; pages: WikiPageSummary[]; done?: () => void };

/** Out of every folder, in the list (no folder is named so). */
const NONE = "/";

/** Where something goes: every folder with a search, none, or a new one by its path. */
function FolderSelect({
  value,
  onChange,
  none,
  without,
  note,
}: {
  value: string | undefined;
  onChange: (folder: string) => void;
  /** What no folder is called here. */
  none: string;
  /** A folder that can't go into itself nor into one of its own. */
  without?: string;
  /** What changes with the place. */
  note?: string;
}) {
  const { t } = useTranslation();
  const { root } = useWiki();
  const known = foldersIn(root).map((f) => f.path);
  const fits = (path: string) => without === undefined || !inFolder({ folder: path }, without);
  const paths = value && !known.includes(value) ? [...known, value] : known;
  const option = (path: string): SelectOption => ({
    value: path,
    label: pathSaid(path),
    leading: <Icon name="drive" size={16} />,
  });
  const label = t("wiki.where");
  const search = t("wiki.whereSearch");
  return (
    <Field label={label} example={note}>
      <SearchSelect
        value={value === undefined ? undefined : value || NONE}
        onValueChange={(next) => onChange(next === NONE ? "" : next)}
        options={[
          { value: NONE, label: none, leading: <Icon name="book" size={16} /> },
          ...paths.filter(fits).map(option),
        ]}
        create={(typed) => {
          const path = cleanFolder(typed);
          const there = known.some((f) => f.toLowerCase() === path.toLowerCase());
          return path && !there && fits(path)
            ? {
                value: path,
                label: t("wiki.props.createFolder", { name: pathSaid(path) }),
                leading: <Icon name="plus" size={16} />,
              }
            : undefined;
        }}
        placeholder={t("wiki.whereChoose")}
        labels={{ search, searchPlaceholder: search, list: label }}
      />
    </Field>
  );
}

/** The folder every one of these pages is in; undefined when they are in several. */
const commonFolder = (pages: WikiPageSummary[]) =>
  pages.every((p) => p.folder === pages[0]?.folder) ? pages[0]?.folder : undefined;

/** Who opens it after the move, in two words, when that changes: one that follows its folder follows the next one. */
function useAccessThere(placing: Placing) {
  const { folders } = useWiki();
  const said = useAccessSaid();
  const now =
    placing.kind === "new"
      ? []
      : placing.kind === "folder"
        ? [folderAccess(folders, placing.folder)]
        : (placing.kind === "page" ? [placing.page] : placing.pages).map((p) => pageAccess(p, folders));
  return (folder: string | undefined) => {
    if (folder === undefined) return undefined;
    const { access } = accessIn(folders, folder);
    const there = wikiAccessDraft(access);
    const changes = now.some((a) => a.from !== null && !sameWikiAccess(wikiAccessDraft(a.access), there));
    return changes ? said(access) : undefined;
  };
}

/**
 * A name and a place, for all that has them: a new folder, a folder or a page renamed or moved, and many pages moved at
 * once (a place alone). A new folder opens once made.
 */
export function WikiPlaceDialog({
  placing,
  place,
  onGo,
  onClose,
}: {
  placing: Placing;
  /** Where the person is: they stay on what they renamed. */
  place: WikiPlace;
  onGo?: (to: WikiPlace) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const folders = useWikiFolderAction(org.id);
  const pageAction = useWikiAction(org.id);
  const bulk = useWikiBulk(org.id);
  const was =
    placing.kind === "new"
      ? { name: "", folder: placing.parent }
      : placing.kind === "folder"
        ? { name: folderName(placing.folder), folder: parentFolder(placing.folder) }
        : placing.kind === "page"
          ? { name: placing.page.title, folder: placing.page.folder }
          : { name: null, folder: commonFolder(placing.pages) };
  const [name, setName] = useState(was.name ?? "");
  const [folder, setFolder] = useState(was.folder);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const typed = name.trim();
  const ready = was.name === null ? folder !== was.folder : typed && (typed !== was.name || folder !== was.folder);
  const at = (path: string) => pathSaid(path) || t("wiki.outside");
  const who = useAccessThere(placing)(folder);

  const save = async () => {
    if (placing.kind === "new") {
      const made = await folders.mutateAsync({ type: "create", folder: cleanFolder(`${folder}/${typed}`) });
      onGo?.({ at: "folder", folder: made.folder });
    } else if (placing.kind === "folder") {
      const from = placing.folder;
      const moved = await folders.mutateAsync({ type: "move", from, to: cleanFolder(`${folder}/${typed}`) });
      toast.show(
        [t("wiki.folderSaved", { folder: pathSaid(moved.folder) }), bulkLine(t, { kept: moved.kept, failed: [] })]
          .filter(Boolean)
          .join(" "),
      );
      // On the folder, or on one inside it: the same place at its new address.
      if (place.at === "folder" && place.folder && inFolder(place, from)) {
        onGo?.({ at: "folder", folder: `${moved.folder}${place.folder.slice(from.length)}` });
      }
    } else if (placing.kind === "page") {
      let { page } = placing;
      if (typed !== was.name) {
        page = await pageAction.mutateAsync({ type: "rename", slug: page.slug, title: typed });
        if (place.at === "page" && place.slug === placing.page.slug) onGo?.({ at: "page", slug: page.slug });
      }
      if (folder !== undefined && folder !== was.folder) {
        await pageAction.mutateAsync({ type: "move", slug: page.slug, folder });
        toast.show(t("wiki.moved", { count: 1, folder: at(folder) }));
      } else toast.show(t("wiki.renamed"));
    } else if (folder !== undefined) {
      const r = await bulk.mutateAsync({ type: "move", ids: placing.pages.map((p) => p.id), folder });
      toast.show(
        [r.count > 0 ? t("wiki.moved", { count: r.count, folder: at(folder) }) : "", bulkLine(t, r)]
          .filter(Boolean)
          .join(" "),
        r.failed.length > 0 ? "error" : undefined,
      );
      placing.done?.();
    }
    onClose();
  };

  const title =
    placing.kind === "new"
      ? t("wiki.newFolder")
      : placing.kind === "folder"
        ? t("wiki.place", { name: folderName(placing.folder) })
        : placing.kind === "page"
          ? t("wiki.place", { name: placing.page.title })
          : t("wiki.placePages", { count: placing.pages.length });
  const isFolder = placing.kind === "new" || placing.kind === "folder";
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()} title={title} closeLabel={t("common.close")} size="sm">
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy) return;
          setBusy(true);
          setFailed(null);
          save().catch((error) => {
            setFailed(error);
            setBusy(false);
          });
        }}
      >
        <Locked when={busy}>
          <DialogBody>
            <div className="wiki-place">
              {was.name !== null && (
                <Field
                  label={isFolder ? t("drive.name") : t("wiki.form.title")}
                  error={failed ? errorText(t, failed, i18n.language) : undefined}
                >
                  <Input
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setFailed(null);
                    }}
                    onFocus={(e) => e.currentTarget.select()}
                    maxLength={isFolder ? 120 : 200}
                    autoComplete="off"
                    autoFocus
                  />
                </Field>
              )}
              <FolderSelect
                value={folder}
                onChange={(next) => {
                  setFolder(next);
                  setFailed(null);
                }}
                none={isFolder ? t("wiki.title") : t("wiki.outside")}
                without={placing.kind === "folder" ? placing.folder : undefined}
                note={who && t("wiki.placeAccess", { who })}
              />
              {was.name === null && failed !== null && (
                <p className="ac-field__error">{errorText(t, failed, i18n.language)}</p>
              )}
            </div>
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={!ready} loading={busy}>
            {placing.kind === "new"
              ? t("wiki.createFolder")
              : placing.kind === "pages"
                ? t("wiki.move")
                : t("common.save")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
