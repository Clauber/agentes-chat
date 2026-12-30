/**
 * An agent's own skies, in its color, as recipes with no page in them: the web paints them on its canvas
 * (apps/web `Sky.tsx`), the server in the picture under an agent's emails (packages/engine
 * `agent-mail/signature-picture.ts`). `color` may be a [top, bottom] pair: a workspace's own `sky` (`workspaceSky`).
 */
import { type AgentColorName, gradientOf, type SkyPair } from "../agent/engine.js";
import { agentTones, mix, type SkyBlob, softTones, spriteTone } from "./math";
import { isDarkSurface } from "./workspace";

const S = Math.sin;

/** A deep navy the cover's tones are pulled toward at night (a new agent waiting for its AI, ADR 0164). */
const NIGHT_NAVY = "#040818";

/**
 * What a face standing in its own color's light stands on, for the ink beside its body (`Avatar`'s `ground`): that
 * light end of its color, in either theme, dark only on a deep custom color.
 */
export const agentLightGround = (color: AgentColorName | SkyPair) =>
  isDarkSurface(gradientOf(color)[0]) ? "dark" : "light";

/**
 * The agent page's cover sky (AgentCover): only the light tones of its color, fading into the page at the
 * bottom, a pool of light behind its face so the face's own dither never melts into the sky's, 2 px pixels and a few
 * faint pixel agents. The new agent's card and its conversation's band use it too (ADR 0164): `night` (0..1, read on
 * every frame) pulls the tones toward a deep navy while the agent has no AI, and back as it gets one.
 *
 * `surface` is the token of what the sky sits on (the page by default; the card's well, the chat card's face), so its
 * last tone is that color and it ends with no seam. On a dark surface it is the window's surface rising into its
 * color, as the app's other skies are there (`softTones`): the color near the top and as a glow behind the face, the
 * rest melting into the dark below. The light theme's sky is the same as before.
 *
 * `stage`: a sky taller than wide with the agent in its middle ("Criar agente", ADR 0164): level from side to side,
 * its color at the top fading to the surface at the bottom, and a pool of light the agent's size around its face, not
 * one that washes most of a tall sky out.
 */
export function agentCoverSky(
  color: AgentColorName | SkyPair,
  o: {
    busy?: boolean;
    pool: () => [number, number];
    night?: () => number;
    surface?: string;
    stage?: boolean;
  },
) {
  const busy = o.busy ?? false;
  // Read with the tones on each frame (the theme can change), before the field is drawn.
  let dark = false;
  return {
    pixel: 2,
    surface: o.surface ?? "--bg",
    palette: (surface: string) => {
      dark = isDarkSurface(surface);
      const night = o.night?.() ?? 0;
      const toNight = (tones: string[]) =>
        night <= 0.001 ? tones : tones.map((tone, i) => mix(tone, NIGHT_NAVY, night * (0.9 - i * 0.07)));
      // Dark: from the surface (0) up to the color (last); the field puts the color on top and behind the face.
      if (dark) return toNight(softTones(color, surface));
      // Light: mid to near white, then most of the way to the surface: no deep tones on the cover.
      const light = agentTones(color).slice(3);
      return toNight([...light, mix(light[light.length - 1] ?? surface, surface, 0.6)]);
    },
    body: spriteTone(color),
    speed: busy ? 2.6 : 1,
    rise: busy ? 2.4 : 1,
    near: 0,
    faint: 1,
    sprites: busy ? { area: 5300, max: 14 } : { area: 10560, max: 8 },
    light: 0,
    // Light: lighter toward the bottom and the right, where the page's text starts. Dark: the color at the top, the
    // surface at the bottom (the pool lifts the face's glow back toward the color).
    base: (u: number, v: number, tt: number) =>
      o.stage
        ? dark
          ? 0.92 - 0.9 * v + 0.05 * S(u * 4 + tt * 0.5)
          : 0.1 + 0.82 * v ** 1.4 + 0.05 * S(u * 4 + tt * 0.5)
        : dark
          ? 0.86 - 0.16 * u - 0.82 * v + 0.05 * S(u * 4 + tt * 0.5)
          : 0.28 + 0.3 * u + 0.62 * v * v + 0.05 * S(u * 4 + tt * 0.5),
    blobs: (): SkyBlob[] => {
      const [x, y] = o.pool();
      return [[x, y, o.stage ? 0.05 : 0.3, dark ? 0.55 : o.stage ? 0.6 : 0.75]];
    },
  };
}

/** An agent's profile card's banner: its full sky, light at the top start and deeper toward the bottom end. */
export const agentProfileSky = (color: AgentColorName | SkyPair, busy = false) => ({
  pixel: 4,
  palette: agentTones(color),
  speed: busy ? 2.6 : 1,
  light: 0,
  base: (u: number, v: number, tt: number) => 0.86 - 0.22 * u - 0.46 * v + 0.06 * S(u * 5 + tt * 0.6),
});
