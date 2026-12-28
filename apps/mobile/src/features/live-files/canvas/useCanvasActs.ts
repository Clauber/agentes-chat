import { type LiveRoom, useRetryImages } from "@agenteschat/client";
import type { PeerUser } from "@agenteschat/live/awareness";
import type { CanvasView } from "@agenteschat/live/canvas";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { openFile } from "../../files/open";
import { useErrorToast } from "../../shared/hooks";
import { copyText, useLatest } from "../../shared/parts";
import { pickAct } from "../shared/pick-act";
import type { FileDock } from "../talk/FileDock";
import {
  chosenSays,
  PLANE_ICONS,
  type PlaneAct,
  planeActs,
  saysOf,
  shapesOf,
  THING_ICONS,
  type ThingAct,
  thingActs,
} from "./acts";
import type { Pt } from "./camera";
import { deleteThings, duplicateThings, type Spot, stackThings, unlockThings, type Written } from "./edits";
import { canvasSelection } from "./logic";
import type { Edits } from "./useCanvasEdits";

interface CanvasActsProps {
  orgId: string;
  fileId: string;
  room: LiveRoom | null;
  view: CanvasView;
  me: PeerUser | null;
  edits: boolean;
  /** The person is choosing one thing after another already. */
  several: boolean;
  talk: FileDock;
  does: Edits;
  onWrite: (written: Written) => void;
  onCrop: (id: string) => void;
  onSeveral: () => void;
  /** These are there now, to be chosen and brought in sight. */
  onMade: (ids: readonly string[]) => void;
  /** Nothing is left of what was chosen. */
  onDeleted: () => void;
  onAdd: (what: "note" | "text", spot: Spot) => void;
  onComment: (at: Pt) => void;
  onFit: () => void;
}

/**
 * What a person does to the things of a canvas and to the canvas itself, on the phone (ADR 0196 §9), and both menus at
 * the finger: `things` for those, `plane` for the place under it.
 */
export function useCanvasActs({
  orgId,
  fileId,
  room,
  view,
  me,
  edits,
  several,
  talk,
  does,
  onWrite,
  onCrop,
  onSeveral,
  onMade,
  onDeleted,
  onAdd,
  onComment,
  onFit,
}: CanvasActsProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const failed = useErrorToast();
  const retry = useRetryImages(orgId, fileId);

  const run = useLatest((act: ThingAct, ids: readonly string[]) => {
    const things = shapesOf(ids, view.byId);
    const [first] = things;
    if (!room || !first) return;
    const { doc } = room;
    switch (act) {
      case "ask":
        talk.write(canvasSelection(t, things));
        return;
      case "variations": {
        const pictures = things.filter(({ type, asset }) => type === "image" && asset);
        talk.write(canvasSelection(t, pictures), t("mobile.live.talk.variationsText"));
        return;
      }
      case "write":
      case "name":
      case "label":
        onWrite({ id: first.id, as: act });
        return;
      case "copy":
        void copyText(saysOf(t, first), {
          confirm: () => toast({ title: t("mobile.chat.copied"), icon: "check" }),
        });
        return;
      case "open":
        if (first.artifact) openFile({ id: first.artifact });
        return;
      case "crop":
        onCrop(first.id);
        return;
      case "retry":
        if (first.request) retry.mutate(first.request, { onError: failed });
        return;
      case "duplicate":
        does(() => onMade(duplicateThings(doc, fileId, ids, me)));
        return;
      case "several":
        onSeveral();
        return;
      case "front":
      case "back":
        does(() => stackThings(doc, ids, act));
        return;
      case "unlock":
        does(() => unlockThings(doc, ids));
        return;
      case "delete":
        if (does(() => deleteThings(doc, ids))) onDeleted();
    }
  });

  const things = useLatest(async (ids: readonly string[]) => {
    const chosen = shapesOf(ids, view.byId);
    const says = chosenSays(t, chosen, view, false);
    if (!says) return;
    const act = await pickAct<ThingAct>({
      title: says.over ?? says.shown,
      acts: thingActs(chosen, { count: view.list.length, several, edits, asks: talk.label !== null }),
      words: {
        ask: talk.label ?? "",
        variations: t("live.canvas.inspector.variations"),
        write: t("live.canvas.actions.editText"),
        name: t("live.canvas.bar.rename"),
        label: t("live.canvas.bar.label"),
        copy: t("mobile.chat.copy"),
        open: t("live.canvas.actions.openFile"),
        crop: t("live.canvas.image.crop"),
        retry: t("live.images.retry"),
        duplicate: t("live.canvas.actions.duplicate"),
        several: t("mobile.live.canvas.several"),
        front: t("live.canvas.arrange.front"),
        back: t("live.canvas.arrange.back"),
        unlock: t("live.canvas.actions.unlock"),
        delete: t("live.canvas.actions.delete"),
      },
      icons: THING_ICONS,
      agentId: talk.agent?.id,
    });
    if (act) run(act, ids);
  });

  const plane = useLatest(async (at: Pt) => {
    const act = await pickAct<PlaneAct>({
      title: t("live.canvas.label"),
      acts: planeActs({ edits, empty: view.list.length === 0 }),
      words: {
        note: t("live.canvas.actions.addNote"),
        text: t("live.canvas.actions.addText"),
        comment: t("mobile.live.canvas.tools.comment"),
        fit: t("live.canvas.zoom.fitAll"),
      },
      icons: PLANE_ICONS,
      agentId: undefined,
    });
    if (act === "note" || act === "text") onAdd(act, { at });
    else if (act === "comment") onComment(at);
    else if (act === "fit") onFit();
  });

  return { run, things, plane };
}
