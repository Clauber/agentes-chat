import type { WikiGitConflict, WikiGitConflictDetail, WikiGitResolution } from "@agenteschat/client";
import { relativeTime } from "@agenteschat/client/lib/format";
import {
  committer,
  type SidePiece,
  useWikiGitConflict,
  useWikiGitMerge,
  wikiGitSides,
} from "@agenteschat/client/lib/wiki-git-sync";
import { Alert, Button, Dialog, DialogBody, DialogFooter, Field, Icon, Locked, Textarea } from "@agenteschat/ui";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { SomeoneFace, useSomeoneName } from "./WikiGitParts";

type Choose = (resolution: WikiGitResolution, said: string) => void;

/** The two versions of a page, side by side: one of them stays, or the two are joined by hand. */
export function WikiGitCompare({
  conflict,
  host,
  busy,
  onClose,
  onChoose,
}: {
  conflict: WikiGitConflict;
  host: string;
  busy: boolean;
  onClose: () => void;
  onChoose: Choose;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const detail = useWikiGitConflict(org.id, conflict.id);
  const [unsaved, setUnsaved] = useState(false);
  return (
    <Dialog
      open
      size="lg"
      unsaved={unsaved}
      closable={!unsaved}
      onOpenChange={(open) => !open && onClose()}
      title={conflict.title}
      description={t("wiki.gitSync.compareHint")}
    >
      {detail.data ? (
        <Compare conflict={detail.data} host={host} busy={busy} onChoose={onChoose} setUnsaved={setUnsaved} />
      ) : (
        <DialogBody>
          {detail.isError ? (
            <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
          ) : (
            <LoadingList count={3} avatar={false} />
          )}
        </DialogBody>
      )}
    </Dialog>
  );
}

function Compare({
  conflict,
  host,
  busy,
  onChoose,
  setUnsaved,
}: {
  conflict: WikiGitConflictDetail;
  host: string;
  busy: boolean;
  onChoose: Choose;
  setUnsaved: (unsaved: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { revision, wikiBody, gitBody, wikiBy, gitBy, kind } = conflict;
  const name = useSomeoneName();
  const merge = useWikiGitMerge(conflict);
  const [discarding, setDiscarding] = useState(false);
  const deleted = kind === "deleted";
  const blocks = useMemo(() => (deleted ? [] : wikiGitSides(wikiBody, gitBody)), [deleted, wikiBody, gitBody]);
  const by = (someone: Parameters<typeof name>[0], at: string) =>
    t("wiki.gitSync.changedBy", { name: name(someone), when: relativeTime(t, i18n.language, at) });
  const text = (side: "wiki" | "git") => (
    <div className="wiki-git-side__text">
      {blocks.map((block, i) =>
        "fold" in block ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of a text can repeat, their order is their identity
          <small key={i}>{t("wiki.gitSync.equalLines", { count: block.fold })}</small>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of a text can repeat, their order is their identity
          <p key={i}>{marked(block[side])}</p>
        ),
      )}
    </div>
  );
  if (merge.merging) {
    const leave = () => {
      merge.discard();
      setDiscarding(false);
      setUnsaved(false);
    };
    return (
      <>
        <DialogBody>
          <Locked when={busy}>
            <Field label={t("wiki.gitSync.finalVersion")} example={t("wiki.gitSync.joinHint")}>
              <Textarea
                className="wiki-git-edit"
                rows={14}
                value={merge.body}
                onChange={({ target }) => {
                  merge.setBody(target.value);
                  setUnsaved(true);
                }}
              />
            </Field>
          </Locked>
        </DialogBody>
        <DialogFooter>
          {discarding ? (
            <>
              <span>{t("common.discardChanges")}</span>
              <Button autoFocus onClick={() => setDiscarding(false)}>
                {t("common.keepEditing")}
              </Button>
              <Button variant="danger" onClick={leave}>
                {t("common.discard")}
              </Button>
            </>
          ) : (
            <>
              <Button disabled={busy} onClick={() => (merge.dirty ? setDiscarding(true) : leave())}>
                {t("common.back")}
              </Button>
              <Button
                variant="primary"
                loading={busy}
                onClick={() => onChoose({ choice: "merge", revision, body: merge.body }, t("wiki.gitSync.joined"))}
              >
                {t("common.save")}
              </Button>
            </>
          )}
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogBody>
        <Locked when={busy}>
          <div className="wiki-git-sides">
            <Side
              face={<SomeoneFace by={wikiBy} />}
              title={t("wiki.gitSync.inWiki")}
              by={by(wikiBy, wikiBy.at)}
              action={
                <Button
                  onClick={() => onChoose({ choice: "wiki", revision }, t("wiki.gitSync.keptWiki"))}
                  aria-label={t("wiki.gitSync.keepWiki")}
                >
                  {t("wiki.gitSync.keepThis")}
                </Button>
              }
            >
              {deleted ? <div className="wiki-git-side__text">{wikiBody}</div> : text("wiki")}
            </Side>
            <Side
              face={gitBy ? <SomeoneFace by={committer(gitBy)} /> : <Icon name="gitPull" size={18} />}
              title={t("wiki.gitSync.onHost", { host })}
              by={gitBy && !deleted ? by(committer(gitBy), gitBy.at) : undefined}
              action={
                deleted ? (
                  <Button
                    variant="danger"
                    onClick={() => onChoose({ choice: "git", revision }, t("wiki.gitSync.movedToTrash"))}
                  >
                    {t("wiki.gitSync.acceptDeletion")}
                  </Button>
                ) : (
                  <Button
                    onClick={() => onChoose({ choice: "git", revision }, t("wiki.gitSync.keptHost", { host }))}
                    aria-label={t("wiki.gitSync.keepGit")}
                  >
                    {t("wiki.gitSync.keepThis")}
                  </Button>
                )
              }
            >
              {deleted ? (
                <Alert tone="neutral" iconTone="warn">
                  {t("wiki.gitSync.gitDeletedPreview")}
                </Alert>
              ) : (
                text("git")
              )}
            </Side>
          </div>
        </Locked>
      </DialogBody>
      {!deleted && (
        <DialogFooter>
          <Button variant="primary" disabled={busy} onClick={merge.begin}>
            {t("wiki.gitSync.joinBoth")}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

const marked = (pieces: SidePiece[]) =>
  pieces.map(({ text, changed }, i) => {
    const Tag = changed ? "mark" : "span";
    // biome-ignore lint/suspicious/noArrayIndexKey: parts of a text can repeat, their order is their identity
    return <Tag key={i}>{text}</Tag>;
  });

function Side({
  face,
  title,
  by,
  action,
  children,
}: {
  face: ReactNode;
  title: string;
  by?: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="wiki-git-side" aria-label={title}>
      <header>
        {face}
        <span>
          <b className="ac-captop">{title}</b>
          {by && <small>{by}</small>}
        </span>
      </header>
      {children}
      {action}
    </section>
  );
}
