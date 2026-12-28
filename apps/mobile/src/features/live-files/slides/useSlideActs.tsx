import type { LiveRoom } from "@agenteschat/client";
import { LOCAL } from "@agenteschat/live";
import {
  addSlide,
  deleteSlides,
  duplicateSlide,
  moveSlide,
  type SlideView as SlideData,
  setHidden,
  setLayout,
  setTheme,
  slideIdsOf,
} from "@agenteschat/live/slides";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { type HeaderMenuItem, type IconName, sfSymbolOf } from "@/ui";
import { router } from "@/ui/navigation";
import { useLatest } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { pickAct } from "../shared/pick-act";
import type { FileDock } from "../talk/FileDock";
import { SLIDE_ICONS, type SlideAct, slideActs } from "./acts";
import { confirmDelete } from "./menus";
import { slideShowRoute } from "./routes";
import type { PictureOf } from "./SlideView";
import { LayoutTray, ThemeTray } from "./trays";
import { useSlideAttempt } from "./useSlideAttempt";

export interface SlideHands {
  /** What may be done to a slide, as a menu at the finger that holds it. */
  menu: (slide: SlideData) => void;
  /** The same for the bar of the slide in sight, but for what stands in its page already. */
  items: (slide: SlideData) => { own: HeaderMenuItem[]; end: HeaderMenuItem[] };
  /** Another slide after this one, in the layout picked. `null`: after them all. */
  add: (after: string | null) => void;
  theme: () => void;
}

/**
 * What a person does to a presentation's slides on the phone (ADR 0196 §9), the same over all of them and from the page
 * of one. `onMade`: a slide they made is there, once whatever they picked it from is gone.
 */
export function useSlideActs({
  room,
  fileId,
  count,
  edits,
  talk,
  picture,
  onMade,
}: {
  room: LiveRoom | null;
  fileId: string;
  count: number;
  edits: boolean;
  talk: FileDock;
  picture: PictureOf;
  onMade: (id: string, how: "new" | "copy") => void;
}): SlideHands {
  const { t } = useTranslation();
  const sheet = useSheet();
  const attempt = useSlideAttempt();
  const words: Record<SlideAct, string> = {
    ask: talk.label ?? "",
    present: t("live.slides.rail.presentFrom"),
    after: t("live.slides.rail.newAfter"),
    duplicate: t("live.slides.rail.duplicate"),
    up: t("live.slides.rail.moveUp"),
    down: t("live.slides.rail.moveDown"),
    hide: t("live.slides.rail.hide"),
    show: t("live.slides.rail.show"),
    delete: t("live.slides.rail.delete"),
  };

  const add = useLatest((after: string | null) => {
    if (!room) return;
    const { doc } = room;
    sheet.open(
      <LayoutTray
        room={room}
        onPick={(layout) => {
          let made = "";
          // Where that one is by now, someone may have moved it.
          const at = after ? slideIdsOf(doc).indexOf(after) + 1 : 0;
          const went = attempt(() => {
            made = addSlide(doc, { at: at || slideIdsOf(doc).length, layout }, LOCAL);
          });
          if (went) sheet.close(() => onMade(made, "new"));
        }}
      />,
    );
  });
  const theme = useLatest(() => {
    if (!room) return;
    sheet.open(
      <ThemeTray room={room} picture={picture} onPick={(id) => attempt(() => setTheme(room.doc, id, LOCAL))} />,
    );
  });
  const restyle = (slide: string) => {
    if (!room) return;
    sheet.open(
      <LayoutTray
        room={room}
        slide={slide}
        onPick={(layout) => attempt(() => setLayout(room.doc, slide, layout, LOCAL))}
      />,
    );
  };

  const run = (act: SlideAct, { id, index }: SlideData) => {
    if (!room) return;
    const { doc } = room;
    const n = index + 1;
    switch (act) {
      case "ask":
        talk.write({ label: t("live.slides.selection.slide", { n }), slide: id });
        return;
      case "present":
        router.push(slideShowRoute(fileId, { at: id }));
        return;
      case "after":
        add(id);
        return;
      case "duplicate":
        attempt(() => onMade(duplicateSlide(doc, id, LOCAL), "copy"));
        return;
      case "up":
      case "down":
        attempt(() => moveSlide(doc, id, slideIdsOf(doc).indexOf(id) + (act === "up" ? -1 : 1), LOCAL));
        return;
      case "hide":
      case "show":
        attempt(() => setHidden(doc, id, act === "hide", LOCAL));
        return;
      case "delete":
        confirmDelete(t, n, () => attempt(() => deleteSlides(doc, [id], LOCAL)));
    }
  };
  const menu = useLatest((slide: SlideData) => {
    void pickAct({
      title: t("live.slides.rail.slide", { n: slide.index + 1 }),
      acts: slideActs(slide, { count, edits, asks: talk.label !== null }),
      words,
      icons: SLIDE_ICONS,
      agentId: talk.agent?.id,
    }).then((act) => act && run(act, slide));
  });
  const items = useLatest((slide: SlideData) => {
    const item = (icon: IconName, label: string, onPress: () => void): HeaderMenuItem => ({
      icon,
      sf: sfSymbolOf(icon) ?? "circle",
      label,
      onPress,
    });
    const own: HeaderMenuItem[] = [];
    const end: HeaderMenuItem[] = [];
    if (!edits) return { own, end };
    own.push(item("slides", t("live.slides.tools.layout"), () => restyle(slide.id)));
    for (const act of slideActs(slide, { count, edits, asks: false }).flat()) {
      if (act === "ask" || act === "present" || act === "after") continue;
      const one = item(SLIDE_ICONS[act], words[act], () => run(act, slide));
      if (act === "delete") end.push({ ...one, destructive: true });
      else own.push(one);
    }
    return { own, end };
  });
  return useMemo(() => ({ menu, items, add, theme }), [menu, items, add, theme]);
}
