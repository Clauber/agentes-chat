import { EmptyState, scrollMotion, watchNear } from "@agenteschat/ui";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PDF_FILES, pdfJs } from "@/lib/pdf";
import "./media.css";

/*
 * A PDF's pages, one under another, drawn by pdf.js (`@/lib/pdf`). It knows nothing of the workspace, so a public
 * link's page shows a PDF with it too; the comments over the pages are `PdfStage`'s.
 */

/** The widest a page is drawn at the zoom of 1 (pixels). */
const PAGE_MAX_W = 880;
const PAGE_GAP = 24;
/**
 * What one request for a part of the file reads. Each counts to a public link's limit per network (ADR 0302), and
 * pdf.js's own 64 KB spent most of a minute's on one long PDF.
 */
const RANGE_BYTES = 1024 * 1024;
const SIDE = 40;

export interface PdfPageProps {
  doc: PDFDocumentProxy;
  n: number;
  width: number;
  /** The height over the width until the page itself is read. */
  aspect: number;
  /** Tells the pages where this one stands. */
  place: (el: HTMLDivElement | null) => void;
}

export function PdfPages({
  src,
  zoom = 1,
  side = SIDE,
  tool,
  focus,
  loading,
  onPages,
  onPage,
  page = (props) => <PdfPage key={props.n} {...props} />,
}: {
  src: string;
  zoom?: number;
  /** The room on each side of a page. */
  side?: number;
  tool?: string;
  /** Brings a page into view, once for each `id`. */
  focus?: { id: string; page: number } | null;
  /** Shown until the PDF is read. */
  loading?: ReactNode;
  /** How many pages it has, once read. */
  onPages?: (count: number) => void;
  /** The page in view as it scrolls. */
  onPage?: (page: number) => void;
  /** Draws a page in place of the plain one. */
  page?: (props: PdfPageProps) => ReactNode;
}) {
  const { t } = useTranslation();
  const scroller = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  // The first page's proportions stand for the pages not read yet (most PDFs have one size).
  const [aspect, setAspect] = useState(1.294);
  const pages = useRef(new Map<number, HTMLDivElement>());

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let gone = false;
    let task: { destroy(): Promise<void> } | null = null;
    setFailed(false);
    pdfJs
      .load()
      .then((lib) => {
        const loading = lib.getDocument({ url: src, rangeChunkSize: RANGE_BYTES, ...PDF_FILES });
        task = loading;
        return loading.promise;
      })
      .then(async (d) => {
        if (gone) return;
        const first = await d.getPage(1).catch(() => null);
        const v = first?.getViewport({ scale: 1 });
        if (gone) return;
        if (v && v.width > 0) setAspect(v.height / v.width);
        setDoc(d);
        onPages?.(d.numPages);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      void task?.destroy();
    };
  }, [src, onPages]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once per `id`
  useEffect(() => {
    if (focus) pages.current.get(focus.page)?.scrollIntoView({ block: "start", behavior: scrollMotion() });
  }, [focus?.id, doc]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el || !onPage) return;
    const middle = el.scrollTop + el.clientHeight / 3;
    let shown = 1;
    for (const [n, page] of pages.current) if (page.offsetTop <= middle) shown = Math.max(shown, n);
    onPage(shown);
  };

  const pageW = Math.max(200, Math.min(PAGE_MAX_W, width - side * 2) * zoom);
  if (failed) {
    return (
      <div className="mf-stage mf-stage--pdf mf-stage--failed">
        <EmptyState size="panel" icon="file" title={t("files.comments.pdfFailed")} />
      </div>
    );
  }
  return (
    <div ref={scroller} className="mf-stage mf-stage--pdf" data-tool={tool} onScroll={onScroll}>
      {!doc && loading}
      <div className="mf-pages" style={{ gap: PAGE_GAP }}>
        {doc &&
          Array.from({ length: doc.numPages }, (_, i) => i + 1).map((n) =>
            page({
              doc,
              n,
              width: pageW,
              aspect,
              place: (el) => {
                if (el) pages.current.set(n, el);
                else pages.current.delete(n);
              },
            }),
          )}
      </div>
    </div>
  );
}

/**
 * One page: its box at once (the first page's proportions until its own are read), read and drawn when it comes near
 * the screen, and its drawing let go when it goes far (a long PDF never holds every page's pixels).
 */
export function usePdfPage({ doc, n, width, aspect }: Omit<PdfPageProps, "place">): {
  box: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  height: number;
} {
  const box = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [near, setNear] = useState(n <= 2);

  // Read once it first comes near.
  useEffect(() => {
    if (!near || page) return;
    let gone = false;
    void doc
      .getPage(n)
      .then((p) => !gone && setPage(p))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [doc, n, near, page]);

  // Near the screen (a screen's height or so around it): drawn; far: its pixels let go.
  useEffect(() => (box.current ? watchNear(box.current, setNear, 1200) : undefined), []);

  const base = page?.getViewport({ scale: 1 });
  const baseW = base?.width ?? 0;
  const height = base ? (width * base.height) / base.width : width * aspect;

  useEffect(() => {
    const c = canvas.current;
    if (c && !near) {
      c.width = 0;
      c.height = 0;
      return;
    }
    if (!page || !near || !c || !baseW) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: (width / baseW) * dpr });
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    let task: RenderTask | null = null;
    try {
      task = page.render({ canvas: c, viewport });
      task.promise.catch(() => undefined);
    } catch {
      // A page pdf.js can't draw stays blank; the rest still show.
    }
    return () => task?.cancel();
  }, [page, near, width, baseW]);

  return { box, canvas, height };
}

/** A page with nothing over it. */
function PdfPage({ place, ...props }: PdfPageProps) {
  const { t } = useTranslation();
  const { box, canvas, height } = usePdfPage(props);
  return (
    <div
      ref={(el) => {
        box.current = el;
        place(el);
      }}
      className="mf-page"
      style={{ width: props.width, height }}
    >
      <canvas
        ref={canvas}
        className="mf-page__canvas"
        role="img"
        aria-label={t("files.comments.page", { page: props.n })}
      />
    </div>
  );
}
