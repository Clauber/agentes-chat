import { useWikiAction, useWikiTree, type WikiMessageSource } from "@agenteschat/client";
import { errorCode, errorText } from "@agenteschat/client/lib/errors";
import { pathSaid } from "@agenteschat/client/lib/wiki-places";
import { Button, Dialog, DialogBody, DialogFooter, Icon, Locked, SearchField } from "@agenteschat/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/** The block appended to the page: the text as a quote, then where it came from. */
export const wikiBlock = (text: string, from: string) =>
  `${text
    .trim()
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n")}\n\n_${from}_`;

/**
 * "Salvar na wiki": pick a page (search) or create one with the typed title;
 * the text goes at the end with a line saying where it came from (and the
 * server records the backlink from `source`). What was said in a private
 * conversation makes a page only its people see, and goes to a page others
 * read once the person says so.
 */
export function SaveToWikiDialog({
  open,
  onClose,
  text,
  source,
  from,
}: {
  open: boolean;
  onClose: () => void;
  text: string;
  source: WikiMessageSource;
  /** "de uma mensagem em #eng". */
  from: string;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const tree = useWikiTree(org.id, open);
  const action = useWikiAction(org.id);
  const [q, setQ] = useState("");
  /** A page more people read than the conversation, waiting for a yes. */
  const [wider, setWider] = useState<{ slug: string; title: string }>();
  useEffect(() => {
    if (!open) return;
    setQ("");
    setWider(undefined);
  }, [open]);
  const query = q.trim();
  const pages = (tree.data ?? []).filter((p) => !query || p.title.toLowerCase().includes(query.toLowerCase()));
  const exact = (tree.data ?? []).some((p) => p.title.toLowerCase() === query.toLowerCase());
  const block = wikiBlock(text, from);
  const failed = (error: Error) => toast.show(errorText(t, error, i18n.language), "error");
  const appendTo = (slug: string, title: string, agreed?: boolean) =>
    action.mutate(
      { type: "append", slug, text: block, source, wider: agreed },
      {
        onSuccess: () => {
          toast.show(t("wiki.savedTo", { title }));
          onClose();
        },
        onError: (error) => (errorCode(error) === "wiki.wider_audience" ? setWider({ slug, title }) : failed(error)),
      },
    );
  const saveNew = (title: string) =>
    action.mutate(
      { type: "save", title, text: block, source },
      {
        onSuccess: (page) => {
          toast.show(
            t(page.audience && !page.audienceFolder ? "wiki.savedForRoom" : "wiki.savedTo", { title: page.title }),
          );
          onClose();
        },
        onError: failed,
      },
    );
  if (wider)
    return (
      <Dialog
        open={open}
        size="sm"
        onOpenChange={(o) => !o && onClose()}
        title={t("wiki.widerTitle", { title: wider.title })}
        description={t("wiki.widerText")}
      >
        <DialogFooter>
          <Button disabled={action.isPending} onClick={() => setWider(undefined)}>
            {t("common.back")}
          </Button>
          <Button variant="primary" loading={action.isPending} onClick={() => appendTo(wider.slug, wider.title, true)}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </Dialog>
    );
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("wiki.saveTitle")}
      description={t("wiki.saveText")}
      closeLabel={t("common.close")}
    >
      <Locked when={action.isPending}>
        <DialogBody>
          <SearchField
            size="sm"
            aria-label={t("wiki.savePick")}
            placeholder={t("wiki.search")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onClear={() => setQ("")}
            clearLabel={t("filters.clearSearch")}
          />
          {/* biome-ignore lint/a11y/useSemanticElements: a scroll region of page choices */}
          <div className="save-wiki__list" role="region" aria-label={t("wiki.savePick")}>
            {tree.isLoading && <LoadingList count={4} avatar={false} />}
            {tree.isError && !tree.data && <ErrorState error={tree.error} onRetry={() => void tree.refetch()} />}
            {pages.map((p) => (
              <button key={p.slug} type="button" className="save-wiki__page" onClick={() => appendTo(p.slug, p.title)}>
                <Icon name="book" size={14} />
                <span>{p.title}</span>
                {p.folder && <span className="small muted">{pathSaid(p.folder)}</span>}
              </button>
            ))}
            {query && tree.data && !exact && (
              <button type="button" className="save-wiki__page save-wiki__page--new" onClick={() => saveNew(query)}>
                <Icon name="plus" size={14} />
                <span>{t("wiki.saveNew", { title: query })}</span>
              </button>
            )}
          </div>
        </DialogBody>
      </Locked>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
      </DialogFooter>
    </Dialog>
  );
}
