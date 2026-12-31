import type { SignatureBackground } from "@agenteschat/client";
import type { AgentColorName } from "@agenteschat/ui/agent/engine";
import { agentCoverSky, agentProfileSky } from "@agenteschat/ui/sky/agent";
import { stillSky } from "@agenteschat/ui/sky/math";
import { teamSky } from "@agenteschat/ui/sky/team";

/** The skies a picture made for an agent may have behind it. A photo is the fifth. */
export const SIGNATURE_SKIES = ["color", "light", "day", "night"] as const;
export type SignatureSky = Extract<SignatureBackground, string>;

/** A choice's sky, as the server draws it behind the agent whatever the phone's theme: `w`×`h` RGBA pixels. */
export function signatureSky(sky: SignatureSky, color: AgentColorName, w: number, h: number): Uint8Array {
  const recipe =
    sky === "color"
      ? agentProfileSky(color)
      : sky === "light"
        ? agentCoverSky(color, { pool: () => [0.1, 0.83] })
        : teamSky(sky === "day" ? 1 : 0);
  return new Uint8Array(stillSky(recipe, w, h, "#ffffff", 0).buffer);
}
