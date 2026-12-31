import type { WikiPageSummary } from "@agenteschat/client";
import { folderAccess, pageAccess, wikiAccessKind } from "@agenteschat/client/lib/wiki-places";
import { Icon } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useWiki } from "./WikiActions";

/** A small mark after a name: only some people open it (a lock), or not everyone who opens it edits it (an eye). */
function Mark({ limited, reads }: { limited: boolean; reads: boolean }) {
  const { t } = useTranslation();
  if (!limited && !reads) return null;
  const label = t(limited ? "wiki.restricted" : "wiki.readOnly");
  return (
    <span className="wiki-mark" title={label}>
      <Icon name={limited ? "lock" : "eye"} size={14} />
      <span className="ac-visually-hidden">{label}</span>
    </span>
  );
}

/** A folder's, when its access is its own: what is inside it follows. */
export function FolderMark({ folder }: { folder: string }) {
  const { access, from } = folderAccess(useWiki().folders, folder);
  const kind = from === null ? wikiAccessKind(access) : "open";
  return <Mark limited={kind === "restricted"} reads={kind === "view"} />;
}

/** A page's, when its access is its own; `out`: out of its folder's sight (a list of the whole wiki), its folder's too. */
export function PageMark({ page, out = false }: { page: WikiPageSummary; out?: boolean }) {
  const { access, from } = pageAccess(page, useWiki().folders);
  const kind = from === null || out ? wikiAccessKind(access) : "open";
  return <Mark limited={kind === "restricted"} reads={kind === "view" || Boolean(page.locked)} />;
}
