import { type PointerEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { DraftMark } from "./DraftMark";
import { MediaPins } from "./MediaPins";
import { type Mark, type MediaPin, markOf, type StageMarks } from "./marks";
import { type PdfPageProps, PdfPages, usePdfPage } from "./PdfPages";

/*
 * A PDF on its page (ADR 0208): its pages (`PdfPages`) with the comments over them.
 * Comments point at a page and, when marked, a point or an area of it.
 */

/** A comment on a page with no mark stands at its top right corner. */
const PAGE_CORNER: Mark = { x: 1, y: 0 };

export function PdfStage({
  src,
  zoom,
  marks,
  onMark,
  onPages,
  onPage,
}: {
  src: string;
  zoom: number;
  marks: StageMarks;
  onMark: (mark: Mark, page: number, canvas: HTMLCanvasElement) => void;
  /** How many pages it has, once read. */
  onPages: (count: number) => void;
  /** The page in view as it scrolls. */
  onPage: (page: number) => void;
}) {
  // A comment opened on another page: that page comes into view.
  const focus = marks.pins.find((p) => p.message.id === marks.focusId);
  return (
    <PdfPages
      src={src}
      zoom={zoom}
      tool={marks.tool}
      focus={focus?.selection.page ? { id: focus.message.id, page: focus.selection.page } : null}
      onPages={onPages}
      onPage={onPage}
      page={(props) => (
        <MarkedPage
          key={props.n}
          {...props}
          marks={marks}
          pins={marks.pins
            .filter((p) => p.selection.page === props.n)
            .map((p) => (p.selection.mark ? p : { ...p, selection: { ...p.selection, mark: PAGE_CORNER } }))}
          onMark={onMark}
        />
      )}
    />
  );
}

/** A page with its comments, and the one being marked. */
function MarkedPage({
  place,
  marks,
  pins,
  onMark,
  ...props
}: PdfPageProps & {
  marks: StageMarks;
  pins: MediaPin[];
  onMark: (mark: Mark, page: number, canvas: HTMLCanvasElement) => void;
}) {
  const { t } = useTranslation();
  const { n, width } = props;
  const { box, canvas, height } = usePdfPage(props);
  const [drag, setDrag] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (marks.tool !== "comment" || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ from: { x: e.clientX, y: e.clientY }, to: { x: e.clientX, y: e.clientY } });
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const r = box.current?.getBoundingClientRect();
    const mark = r ? markOf(drag.from, { x: e.clientX, y: e.clientY }, r) : null;
    setDrag(null);
    if (mark && canvas.current) onMark(mark, n, canvas.current);
  };
  const r = drag ? box.current?.getBoundingClientRect() : null;
  const dragging = drag && r ? markOf(drag.from, drag.to, r) : null;
  const draftHere = marks.draft && marks.draftPage === n ? marks.draft : null;

  return (
    // biome-ignore lint/a11y/useSemanticElements: a PDF's page with its pins, not a set of form fields
    <div
      ref={(el) => {
        box.current = el;
        place(el);
      }}
      className="mf-page"
      style={{ width, height }}
      role="group"
      aria-label={t("files.comments.page", { page: n })}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => drag && setDrag({ from: drag.from, to: { x: e.clientX, y: e.clientY } })}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      <canvas ref={canvas} className="mf-page__canvas" />
      <MediaPins pins={pins} focusId={marks.focusId} showResolved={marks.showResolved} onOpen={marks.onOpenPin} />
      {dragging?.w !== undefined ? <DraftMark mark={dragging} /> : draftHere && <DraftMark {...draftHere} />}
    </div>
  );
}
