import { createHash } from "node:crypto";
import { normalizeAppearance } from "@agenteschat/tokens/look";
import {
  type AgentColorName,
  accessoryTop,
  drawAccessory,
  drawAgent,
  type EyeStyle,
  type SkyPair,
} from "@agenteschat/ui/agent/engine";
import { BoundedMap } from "@agenteschat/ui/bounded-map";
import { FACE, type HorizonAgent, horizonPicture, horizonRoom } from "@agenteschat/ui/home-team/horizon";
import { workspaceSky } from "@agenteschat/ui/sky/accent";
import { rasterOwnSvg } from "../live/svg";
import { rgbaPng } from "../site-icon-picture";
import { svgPen } from "../svg-pen";
import type { Light, TeamAgent } from "./moments";

/**
 * The picture behind the words of the widget on a phone's Home Screen: the sky over the team (`horizonPicture`), one PNG
 * pixel per drawn pixel, which the phone enlarges whole, and each agent under it as a PNG of its own, which it lays
 * over. Both are named by what they show, so a phone asks for each once.
 */
export interface TeamScene {
  /** The sky's PNG, base64. */
  cells: string;
  /** How large the phone draws it, in points from the top left; it may pass the widget's edges by less than a pixel. */
  width: number;
  height: number;
  ink: string;
  /** How wide the words may be, in points, from 16 points at the left. */
  room: number;
  /**
   * Each agent's picture (`faces` of the answer) and where it goes, in points: it passes the widget's lower edge, and
   * the last ones go over the others.
   */
  faces: { face: string; x: number; y: number; width: number; height: number }[];
}

/** What an agent's picture holds around its body, in the body's cells: a cap's peak, a party hat, a scarf's end. */
const BOX = { left: 2, top: 9, width: 22, height: 29 };
/** Pixels to the point, on the sharpest phones. */
const DENSITY = 3;
/**
 * The largest cell of a body an agent is drawn for, in points. Over it (a widget that fills a tablet) the phone enlarges
 * the agent as it does the sky: drawing one takes this process as long as it has pixels.
 */
const LARGEST = 6;
/** The words' width is known to about this many points: scenes are shared by the ones that stand clear of as much. */
const CLEAR = 40;
/** Changes with the drawing: a phone keeps what it has under the same name. */
const DRAWN = 1;

const nameOf = (what: unknown) =>
  createHash("sha256")
    .update(JSON.stringify([DRAWN, what]))
    .digest("hex")
    .slice(0, 20);

/** The scenes and the faces drawn lately: people with the same team, and the same phone asking again, share them. */
const scenes = new BoundedMap<string, Drawn>(200);
const faces = new BoundedMap<string, Promise<string | null>>(400);

interface Drawn {
  scene: TeamScene;
  /** Who is in it, by its picture's name, and how many pixels that has to a cell of its body. */
  looks: Map<string, Look & { asleep: boolean }>;
  unit: number;
}

interface Look {
  color: AgentColorName | SkyPair;
  eyes?: EyeStyle;
  accessory: string;
}

/** An agent as drawn: `sky` is its workspace's own color (ADR 0193). */
function drawnAs(agent: TeamAgent): Look {
  const { color, eyes, accessory = "none" } = normalizeAppearance(agent.look);
  return { color: !color || color === "sky" ? workspaceSky(agent.accent) : color, eyes, accessory };
}

const seated = ({ accessory }: Look, i: number): HorizonAgent => ({
  id: `${i}`,
  hat: Math.ceil(accessoryTop(accessory) * FACE),
});

async function drawFace(look: Look & { asleep: boolean }, dark: boolean, unit: number): Promise<string | null> {
  const [width, height] = [BOX.width * unit, BOX.height * unit];
  const { ctx, svg } = svgPen();
  drawAgent(ctx, BOX.left * unit, BOX.top * unit, FACE * unit, {
    color: look.color,
    eyes: look.eyes,
    pose: look.asleep ? { expression: "closed" } : undefined,
    cells: FACE,
    after: (c, side, frame) => drawAccessory(c, side, look.accessory, frame, 0, false, dark),
  });
  const png = await rasterOwnSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svg()}</svg>`,
    { width },
  );
  return png && Buffer.from(png).toString("base64");
}

export interface TeamPictures {
  /** The scene's name, and the scene. */
  key: string;
  scene: TeamScene;
  /** Its agents' pictures by name, base64. One that couldn't be drawn is not here. */
  faces: Map<string, string>;
}

/**
 * How wide the words over a sky this large may be, in points, and how many lines go under the title with `up` awake
 * under them.
 */
export const teamRoom = (width: number, height: number, up: readonly TeamAgent[] = []) =>
  horizonRoom(width, height, up.map(drawnAs).map(seated));

/**
 * The sky `width` by `height` points large, in this light, over `up` and, in the places left, over `low` asleep: all of
 * them clear of a title and the lines under it, as wide as `words`.
 */
export async function teamPictures(o: {
  width: number;
  height: number;
  light: Light;
  up: readonly TeamAgent[];
  low: readonly TeamAgent[];
  words: { width: number; lines: 1 | 2 };
}): Promise<TeamPictures> {
  const { width, height, light } = o;
  const dark = light !== "day";
  const { seats } = teamRoom(width, height);
  const up = o.up.slice(0, seats).map(drawnAs);
  const low = o.low.slice(0, seats - up.length).map(drawnAs);
  const words = { width: Math.ceil(o.words.width / CLEAR) * CLEAR, lines: o.words.lines };
  const key = nameOf([width, height, light, up, low, words]);
  let sky = scenes.get(key);
  if (!sky) {
    sky = drawScene({ width, height, light, up, low, words, dark });
    scenes.set(key, sky);
  }
  const { scene, looks, unit } = sky;
  const drawn = new Map<string, string>();
  await Promise.all(
    [...looks].map(async ([face, look]) => {
      let png = faces.get(face);
      if (!png) {
        png = drawFace(look, dark, unit);
        faces.set(face, png);
      }
      const made = await png;
      if (made) drawn.set(face, made);
      else faces.delete(face);
    }),
  );
  return { key, scene, faces: drawn };
}

function drawScene(o: {
  width: number;
  height: number;
  light: Light;
  up: Look[];
  low: Look[];
  words: { width: number; lines: 1 | 2 };
  dark: boolean;
}): Drawn {
  const all = [...o.up, ...o.low];
  const row = all.map(seated);
  const sky = horizonPicture({ ...o, up: row.slice(0, o.up.length), low: row.slice(o.up.length) });
  const { cell, cols, rows, side, ink, room } = sky;
  const point = side / FACE;
  const unit = Math.round(Math.min(point, LARGEST) * DENSITY);
  const looks: Drawn["looks"] = new Map();
  const placed = sky.faces.flatMap(({ id, x, y, asleep }) => {
    const look = all[Number(id)];
    if (!look) return [];
    const face = nameOf([look, asleep, o.dark, unit]);
    looks.set(face, { ...look, asleep });
    const [left, top] = [x - BOX.left * point, y - BOX.top * point];
    return [{ face, x: left, y: top, width: BOX.width * point, height: BOX.height * point }];
  });
  const cells = Buffer.from(rgbaPng(new Uint8Array(sky.cells.buffer), cols, rows)).toString("base64");
  return { scene: { cells, width: cols * cell, height: rows * cell, ink, room, faces: placed }, looks, unit };
}
