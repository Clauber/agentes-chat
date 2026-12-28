import { BoundedMap, Button, cx } from "@agenteschat/ui";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CodeBlock } from "@/components/CodeBlock";
import { useDarkTheme } from "@/lib/grow";
import { type Drawing, drawWithMermaid, mermaidDrawable, mermaidRunsApart, svgDrawing } from "@/lib/mermaid";

/** Source → SVG markup in the page's theme. Swappable for tests (the real one needs a browser layout engine). */
export type MermaidRenderer = (id: string, source: string, dark: boolean) => Promise<string>;

/** Drawings kept for the page's life: each is a whole SVG, and a long session meets many. */
const DRAWINGS_KEPT = 50;

let renderer: MermaidRenderer = drawWithMermaid;
let runsApart = mermaidRunsApart;
let counter = 0;
/** One drawing at a time: mermaid keeps its settings (the theme) in one global, read while it draws. */
let queue: Promise<void> = Promise.resolve();

/**
 * Diagrams already drawn, by theme and source, and those mermaid couldn't draw (null): shown again (the streamed answer
 * giving way to the message, a page opened again) they show at once, and mermaid isn't asked again.
 */
const drawn = new BoundedMap<string, Drawing | null>(DRAWINGS_KEPT);

/** On a shared thread, only small diagrams of these types start automatically on wiki pages. */
function smallWikiDiagram(source: string): boolean {
  if (source.length > 2000 || /%%\{|@\{|^\s*---\s*$/m.test(source)) return false;
  return (
    /^(?:(?:flowchart|graph)[ \t]+(?:TB|TD|BT|RL|LR)|sequenceDiagram|erDiagram|stateDiagram(?:-v2)?)[ \t]*$/m.test(
      source.trimStart().split(/\r\n?|\n/, 1)[0] ?? "",
    ) && (source.match(/[\n;&]|--|==|\.\./g)?.length ?? 0) <= 100
  );
}

/** Tests: a renderer in mermaid's place (null for mermaid), and whether it draws unasked (see `mermaidRunsApart`). */
export function setMermaidRenderer(next: MermaidRenderer | null, apart = true) {
  renderer = next ?? drawWithMermaid;
  runsApart = next ? async () => apart : mermaidRunsApart;
  drawn.clear();
}

/**
 * The diagram in the page's theme: `drawing` is undefined until it's drawn, null when it can't be (mermaid refuses it,
 * it doesn't go to mermaid: see `mermaidDrawable`, or it's too big to show: see `svgDrawing`). While another source or
 * theme is being drawn, the block keeps what it showed last. Where mermaid would draw on the page's own thread
 * (`mermaidRunsApart`) a diagram waits for the viewer: `asked`, or `draw` while it's set.
 */
function useMermaid(
  source: string,
  { asked = false, autoDraw = false, enabled = true } = {},
): { drawing: Drawing | null | undefined; draw?: () => void } {
  const dark = useDarkTheme();
  const key = `${dark ? "dark" : "light"}\n${source}`;
  const drawable = mermaidDrawable(source);
  const [last, setLast] = useState<Drawing | null | undefined>(() => drawn.get(key));
  const [pressed, setPressed] = useState(false);
  const wanted = asked || pressed;
  const [held, setHeld] = useState<string>();
  const typed = useRef<string | undefined>(undefined);
  useEffect(() => {
    // A source being edited (the wiki's side-by-side preview) is drawn once the typing stops. Noted before the early
    // returns: a block that mounts with its drawing already made still waits on the first edit.
    const wait = typed.current === undefined || typed.current === key ? 0 : 300;
    typed.current = key;
    if (!drawable || !enabled) return;
    if (drawn.has(key)) {
      setLast(drawn.get(key));
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      queue = queue.then(async () => {
        // Checked when its turn comes: the block may be gone, another one may have drawn the same diagram, or one
        // before it may have timed out.
        if (!live) return;
        if (drawn.has(key)) {
          setLast(drawn.get(key));
          return;
        }
        if (!wanted && !(autoDraw && smallWikiDiagram(source)) && !(await runsApart())) {
          if (live) setHeld(key);
          return;
        }
        if (!live) return;
        let drawing: Drawing | null;
        try {
          drawing = svgDrawing(await renderer(`mmd-${++counter}`, source, dark));
        } catch {
          drawing = null;
        }
        drawn.set(key, drawing);
        // ponytail: the last 100, oldest out first; move a hit to the end (least recently used) if pages ever show
        // more diagrams than that.
        for (const old of drawn.keys()) {
          if (drawn.size <= 100) break;
          drawn.delete(old);
        }
        if (live) setLast(drawing);
      });
    }, wait);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, source, dark, drawable, wanted, autoDraw, enabled]);
  if (!drawable) return { drawing: null };
  if (held === key && !wanted && !drawn.has(key)) return { drawing: undefined, draw: () => setPressed(true) };
  return { drawing: drawn.has(key) ? drawn.get(key) : last };
}

/**
 * A Mermaid diagram drawn as an image: the SVG goes into an `<img>` (data URL), never into our DOM, so nothing in it can
 * run. If drawing fails, the source is shown as code. Opened on its own it's drawn; a thumbnail (`compact`) shows its
 * code while it waits for the viewer (`mermaidRunsApart`), who opens it to see it drawn.
 */
export function MermaidDiagram({ source, label, compact }: { source: string; label: string; compact?: boolean }) {
  const { t } = useTranslation();
  const { drawing, draw } = useMermaid(source, { asked: !compact });
  if (drawing === null || draw) {
    return (
      <div className={cx("artifact-diagram artifact-diagram--failed", compact && "artifact-diagram--compact")}>
        {!compact && <p className="small muted">{t("artifacts.diagramFailed")}</p>}
        <pre className="md__code">
          <code>{source}</code>
        </pre>
      </div>
    );
  }
  return (
    <div className={compact ? "artifact-diagram artifact-diagram--compact" : "artifact-diagram"}>
      {drawing ? (
        <img src={drawing.src} alt={drawing.title ?? label} aria-description={drawing.description} />
      ) : (
        <span className="small muted" role="status">
          {t("artifacts.rendering")}
        </span>
      )}
    </div>
  );
}

/**
 * A ```mermaid block in a message or page: its code card shows the diagram ("Código" flips to the source, copy is
 * always there). Wiki pages start with the preview loading. Elsewhere the card shows the source while it waits,
 * with "Ver diagrama" if the viewer needs to start the drawing. A failed drawing shows its source.
 */
export function MermaidOrCode({ text, autoDraw = false }: { text: string; autoDraw?: boolean }) {
  const { t } = useTranslation();
  const cardRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver !== "function");
  useEffect(() => {
    const card = cardRef.current;
    if (!autoDraw || !card || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry?.isIntersecting ?? false), {
      rootMargin: "200px 0px",
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [autoDraw]);
  const { drawing, draw } = useMermaid(text, { autoDraw, enabled: !autoDraw || near });
  return (
    <CodeBlock
      lang="mermaid"
      text={text}
      cardRef={cardRef}
      action={
        draw && (
          <Button variant="ghost" size="sm" onClick={draw}>
            {t("artifacts.showDiagram")}
          </Button>
        )
      }
      preview={
        drawing ? (
          <img
            src={drawing.src}
            alt={drawing.title ?? t("artifacts.kind.diagram")}
            aria-description={drawing.description}
            style={drawing.width ? ({ "--w": `${drawing.width}px` } as CSSProperties) : undefined}
          />
        ) : autoDraw && drawing === undefined && !draw ? (
          <span className="small muted" role="status">
            {t("artifacts.rendering")}
          </span>
        ) : undefined
      }
    />
  );
}
