import { useEffect, useState } from "react";
import { liveStatusWord } from "../logic";
import type { LiveDoc } from "./useLiveDoc";

/** How long a dropped connection waits before the file says so (a quick reconnect says nothing). */
const OFFLINE_AFTER_MS = 1200;

/**
 * Of how a live file stands, only what the person must know: "Read-only", or a dropped connection ("No connection",
 * "… changes kept on this phone") once it lasts. Saved and saving go without saying, as in the system's own document
 * apps.
 */
export function useLiveStatus(live: LiveDoc) {
  const word = liveStatusWord(live);
  const down = word === "offline" || word === "offlineKept";
  // A short drop never flashes the warning, nor does the one a file makes by itself out of sight (`inSight`): what
  // counts is how long someone has been looking at it without a connection.
  const [late, setLate] = useState(false);
  const { inSight } = live;
  useEffect(() => {
    if (!down) {
      setLate(false);
      return;
    }
    if (!inSight) return;
    const id = setTimeout(() => setLate(true), OFFLINE_AFTER_MS);
    return () => clearTimeout(id);
  }, [down, inSight]);
  return word === "readOnly" || (down && late) ? word : null;
}
