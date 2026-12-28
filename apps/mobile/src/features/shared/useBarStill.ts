import { useEffect, useState } from "react";
import { useTransitionDone } from "@/ui/transition";
import { useAfterLaunch } from "../launch/after-launch";

/** How long a bar takes, at most, to have brought its title in once its screen is in place. */
const BAR_SETTLES_MS = 300;

/**
 * Whether the bar stands still: its screen's slide is over, the app is in view, and the title is in. The bar brings a
 * title in by an opacity of its own, and the system draws no glass under one, nor once it is whole again: a glass title
 * becomes `interactive` with this, which has the system draw it again.
 */
export function useBarStill(): boolean {
  const slid = useTransitionDone();
  const launched = useAfterLaunch();
  const [still, setStill] = useState(false);
  useEffect(() => {
    if (!slid || !launched) return;
    const timer = setTimeout(() => setStill(true), BAR_SETTLES_MS);
    return () => clearTimeout(timer);
  }, [slid, launched]);
  return still;
}
