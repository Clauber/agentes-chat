import { useArtifact } from "@agenteschat/client";
import type { CanvasView, ShapeView } from "@agenteschat/live/canvas";
import { useTranslation } from "react-i18next";
import type { DockShape, IconName } from "@/ui";
import type { GlassAsk } from "../shared/GlassTools";
import {
  chosenSays,
  crops,
  kindOf,
  paintOf,
  shapesOf,
  type ThingAct,
  toneOf,
  tonesFor,
  type Writes,
  writesOf,
} from "./acts";
import { type Painting, ThingGlass, ThingTones, thingShape } from "./CanvasGlass";
import type { Written } from "./edits";
import type { Held } from "./held";
import { fileOf, retryable } from "./logic";

interface ThingGlassProps {
  orgId: string;
  view: CanvasView;
  held: Pick<Held, "chosen" | "several" | "paints">;
  edits: boolean;
  /** Asks the file's agent about them. */
  ask: GlassAsk | null;
  run: (act: ThingAct, ids: readonly string[]) => void;
  /** Their menu. */
  onMore: (ids: readonly string[]) => void;
  onWrite: (to: Written) => void;
  /** Opens their colours, or closes them. */
  onPaint: () => void;
  onTone: (things: readonly ShapeView[], tone: string | null) => void;
  /** That is all one chooses. */
  onDone: () => void;
}

/** What a tap on what the glass says does, for a screen reader. */
const HINTS = {
  write: "live.canvas.actions.editText",
  name: "live.canvas.bar.rename",
  label: "live.canvas.bar.label",
} as const satisfies Record<Writes, string>;

/**
 * The canvas's glass with things of it in one's hands (`thingShape`): what they say, which a tap writes, their colour and
 * the one thing most done to them. Null with nothing chosen.
 */
export function useThingGlass({
  orgId,
  view,
  held: { chosen, several, paints },
  edits,
  ask,
  run,
  onMore,
  onWrite,
  onPaint,
  onTone,
  onDone,
}: ThingGlassProps): DockShape | null {
  const { t } = useTranslation();
  const things = shapesOf(chosen, view.byId);
  const [first] = things;
  const only = things.length === 1 ? first : undefined;
  const link = only && fileOf(only);
  const title = useArtifact(orgId, link ?? null).data?.title;
  const says = chosenSays(t, things, view, edits);
  if (!first || !says) return null;

  const does = (act: ThingAct, icon: IconName, key: string) => ({ icon, label: t(key), run: () => run(act, chosen) });
  const act = link
    ? does("open", "file", "live.canvas.actions.openFile")
    : !edits || !only
      ? null
      : crops(only)
        ? does("crop", "crop", "live.canvas.image.crop")
        : retryable(only)
          ? does("retry", "replay", "live.images.retry")
          : null;
  const as = edits && only ? writesOf(only) : null;
  const into =
    link && act
      ? { hint: act.label, run: act.run }
      : only && as
        ? { hint: t(HINTS[as]), run: () => onWrite({ id: only.id, as }) }
        : null;
  const paint = edits ? paintOf(things) : null;
  const painting: Painting | null = paint && {
    paint,
    tone: toneOf(first),
    tones: tonesFor(things),
    onTone: (tone) => onTone(things, tone),
  };
  return thingShape(
    painting && paints ? <ThingTones {...painting} /> : null,
    <ThingGlass
      words={only && title ? { over: kindOf(t, only), shown: title, empty: false } : says}
      ask={ask}
      into={into}
      painting={painting}
      onPaint={onPaint}
      act={act}
      onMore={() => onMore(chosen)}
      onDone={several ? onDone : null}
    />,
  );
}
