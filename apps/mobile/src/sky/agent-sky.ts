import { gradientOf } from "@agenteschat/ui/agent/engine";
import { isDarkSurface } from "@agenteschat/ui/sky/workspace";
import { useMemo } from "react";
import type { AgentLookInput } from "@/agent/looks";
import { useTheme } from "@/ui/theme";
import type { SkyLook } from "./PixelSky";
import { agentDeepest } from "./pixel-sky";

/**
 * An agent's own sky over the page: a clear one in its color, whatever the hour of the workspace's. Its page stands in
 * it, so whose page it is shows before a word is read. An agent with no color of its own takes the workspace's accent.
 */
export function useAgentSky(color: AgentLookInput["color"]): SkyLook {
  const surface = useTheme().colors.bg;
  const [light, deep] = gradientOf(color);
  return useMemo(() => {
    const dark = isDarkSurface(surface);
    return { hour: "day", surface, dark, deepest: agentDeepest([light, deep], dark) };
  }, [surface, light, deep]);
}
