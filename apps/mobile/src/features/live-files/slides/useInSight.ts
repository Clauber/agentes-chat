import type { LiveRoom } from "@agenteschat/client";
import type { SlideView } from "@agenteschat/live/slides";
import { useEffect, useRef, useState } from "react";
import { goBack } from "@/ui/navigation";

/**
 * Which slide the page is on, by the slide and not by its place: it stays in sight while others move it or put more
 * around it. One that is taken out gives its place to whichever comes there, and with none left the page goes back.
 * `look` goes to another, also to one just made.
 */
export function useInSight<S extends Pick<SlideView, "id">>(
  room: LiveRoom | null,
  slides: readonly S[],
  first: string,
): { index: number; slide: S | null; look: (slideId: string) => void } {
  const [id, look] = useState(first);
  const at = slides.findIndex((s) => s.id === id);
  const stood = useRef(Math.max(0, at));
  const index = at < 0 ? Math.min(stood.current, slides.length - 1) : at;
  const slide = slides[index] ?? null;
  const next = slide?.id;
  useEffect(() => {
    if (at >= 0) {
      stood.current = at;
      return;
    }
    // The file isn't here yet.
    if (!room) return;
    if (next) look(next);
    else goBack();
  }, [at, next, room]);
  return { index, slide, look };
}
