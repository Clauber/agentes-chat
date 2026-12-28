import {
  type DraftQuote,
  type DraftQuoteSlice,
  draftComment,
  joinDraftQuotes,
  removeDraftQuote,
  withDraftComment,
} from "@agenteschat/client/lib/quotes";
import { Button, ComposerFiles, Dialog, DialogBody, DialogFooter, Field, Textarea } from "@agenteschat/ui";
import { type RefObject, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { OriginalCard, PassageFrom, useOpenOriginal, Words } from "@/chat/OriginalCard";

const isGone = (quote: DraftQuote | null) => quote?.source?.kind === "message" && quote.source.deleted === true;

/**
 * What the message being written quotes, over its words: each passage as the card it is once sent, with what is said
 * under it (the last one's is in the field). A card opens the whole passage; Delete on it takes it out.
 */
export function DraftQuotes({
  slices,
  onChange,
  field,
}: {
  slices: readonly DraftQuoteSlice[];
  onChange: (draft: string) => void;
  field: RefObject<HTMLTextAreaElement | null>;
}) {
  const { t } = useTranslation();
  const draft = joinDraftQuotes(slices);
  const [open, setOpen] = useState<{ index: number; draft: string } | null>(null);
  // The words changed under it (sent, or written in another place): what it opened may be gone.
  if (open && open.draft !== draft) setOpen(null);
  const cards = useRef<HTMLDivElement>(null);
  const shown = slices.flatMap((slice, index) =>
    slice.kind === "quote" || (index === 0 && slice.text.trim()) ? [{ slice, index }] : [],
  );
  const change = (next: readonly DraftQuoteSlice[]) => {
    setOpen(null);
    onChange(joinDraftQuotes(next));
  };
  /** `next` without the card at `index`: the focus goes to the one that takes its place. */
  const take = (index: number, next: readonly DraftQuoteSlice[]) => {
    const at = shown.findIndex((s) => s.index === index);
    change(next);
    requestAnimationFrame(() => {
      const left = cards.current?.querySelectorAll<HTMLElement>("button.fwd") ?? [];
      (left[Math.min(at, left.length - 1)] ?? field.current)?.focus();
    });
  };
  const remove = (index: number) => take(index, removeDraftQuote(slices, index));
  const save = (index: number, text: string) => {
    const next = withDraftComment(slices, index, text);
    if (slices[index]?.kind === "quote" || text.trim()) change(next);
    else take(index, next);
  };
  const seen = new Map<string, number>();
  let number = 0;
  return (
    <div ref={cards} className="draft-quotes">
      <ComposerFiles>
        {shown.map(({ slice, index }) => {
          const nth = (seen.get(slice.text) ?? 0) + 1;
          seen.set(slice.text, nth);
          const quote = slice.kind === "quote" ? slice.quote : null;
          return (
            <OriginalCard
              key={quote ? `${nth}:${slice.text}` : "opening"}
              size="quote"
              own={false}
              {...(isGone(quote) ? { gone: "quote" } : {})}
              onOpen={() => setOpen({ index, draft })}
              {...(quote
                ? {
                    onRemove: () => remove(index),
                    note: index + 2 < slices.length ? draftComment(slices, index).trim() : "",
                  }
                : {})}
              name={quote ? `${t("channel.draftQuote.title")} ${++number}` : t("channel.draftQuote.opening")}
            >
              {quote && <PassageFrom source={quote.source} />}
              <Words>{quote ? quote.text : slice.text.trim()}</Words>
            </OriginalCard>
          );
        })}
      </ComposerFiles>
      {open && slices[open.index] && (
        <DraftQuoteDialog
          slices={slices}
          index={open.index}
          onClose={() => setOpen(null)}
          onSave={(text) => save(open.index, text)}
          onRemove={() => remove(open.index)}
        />
      )}
    </div>
  );
}

/** A passage whole, and what is said under it; for the words a draft opens with, those words. */
function DraftQuoteDialog({
  slices,
  index,
  onClose,
  onSave,
  onRemove,
}: {
  slices: readonly DraftQuoteSlice[];
  index: number;
  onClose: () => void;
  onSave: (text: string) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const slice = slices[index];
  const quote = slice?.kind === "quote" ? slice.quote : null;
  const source = quote?.source?.kind === "message" ? quote.source : null;
  const gone = isGone(quote);
  const written = draftComment(slices, index);
  const [text, setText] = useState(written);
  const openOriginal = useOpenOriginal({ messageId: source?.messageId ?? "", threadId: source?.threadId ?? null });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(quote ? "channel.draftQuote.title" : "channel.draftQuote.opening")}
      size="sm"
      unsaved={text !== written}
    >
      <DialogBody className="draft-quote">
        {quote && (
          <OriginalCard own={false} {...(gone ? { gone: "quote" } : {})}>
            <PassageFrom source={quote.source} className="fwd__head" />
            <p className="draft-quote__words" dir="auto">
              {quote.text}
            </p>
          </OriginalCard>
        )}
        <Field label={t(quote ? "channel.draftQuote.comment" : "channel.draftQuote.opening")}>
          <Textarea autoGrow rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </DialogBody>
      <DialogFooter
        note={
          quote ? (
            <Button variant="ghost" className="ac-btn--danger" onClick={onRemove}>
              {t("channel.draftQuote.remove")}
            </Button>
          ) : undefined
        }
      >
        {source && !gone && (
          <Button
            onClick={() => {
              if (text === written) onClose();
              else onSave(text);
              openOriginal();
            }}
          >
            {t("channel.draftQuote.source")}
          </Button>
        )}
        <Button variant="primary" disabled={text === written} onClick={() => onSave(text)}>
          {t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
