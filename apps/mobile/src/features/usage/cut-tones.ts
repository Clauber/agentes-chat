import type { UsageCuts } from "@agenteschat/client/lib/usage-parts";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { agentTone, dayInk, focusTone, stepTone } from "@agenteschat/ui/usage/tones";
import { useMemo } from "react";
import { useTheme } from "@/ui";
import { useDirectory } from "../shared/hooks";
import { agentLook } from "../shared/logic";

/** Each part's tone on the page and alone in its place, as the web's. */
export function useCutTones(cuts: UsageCuts) {
  const dir = useDirectory();
  const dark = useTheme().scheme === "dark";
  return useMemo(() => {
    const color = (key: string) =>
      cuts.by === "agents"
        ? agentLook(dir.anyAgent(key)).color
        : ((cuts.shown.find((c) => c.key === key)?.mark?.color as AgentColorName | undefined) ?? null);
    return {
      page: new Map(
        cuts.shown.map((c, i): [string, string] => {
          const own = color(c.key);
          return [c.key, own ? agentTone(own, i) : stepTone(i, dark)];
        }),
      ),
      rest: dayInk(dark).rest,
      alone: (key: string) => focusTone(color(key), dark),
    };
  }, [cuts, dir, dark]);
}
export type CutTones = ReturnType<typeof useCutTones>;
