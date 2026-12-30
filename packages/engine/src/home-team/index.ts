import type { Database } from "@agenteschat/db";
import type { PushLocale } from "../push-messages";
import { type Light, type TeamMoment, teamMoments } from "./moments";
import { type TeamScene, teamPictures, teamRoom } from "./picture";
import { teamNow } from "./read";

export { homeWidgetKey, homeWidgetReader, homeWidgetSession } from "./key";
export type { TeamScene } from "./picture";

/** How long until the phone's next read is worth it, in seconds, with something going on and without. */
const AGAIN = { busy: 15 * 60, quiet: 30 * 60 };

/**
 * What the widget on a phone's Home Screen shows of the person's agents while no dashboard widget was put there (ADR
 * 0307, addendum of 2026-12-30): worded and drawn here, so the phone only turns through it by its own clock and what
 * it says and looks like changes with the server.
 */
export interface HomeTeam {
  v: 1;
  /** When it was read (ms since the epoch), and in how many seconds it is worth reading again. */
  at: number;
  next: number;
  moments: {
    /** From when it shows, until the next one. */
    from: number;
    title: string;
    line: string;
    /** How many lines `line` may take: the picture leaves room for no more. */
    lines: 1 | 2;
    /** Where a tap goes. */
    url: string;
    /** Its picture, in `scenes` or already on the phone. */
    scene: string;
    /** The same agents by night, where the phone asked for it (`homeTeam`'s `night`) and `scene` is of another light. */
    night?: string;
  }[];
  scenes: Record<string, TeamScene>;
  faces: Record<string, string>;
}

export async function homeTeam(
  db: Database,
  userId: string,
  o: {
    locale: PushLocale;
    timeZone: string;
    /** The widget's size, in points. */
    width: number;
    height: number;
    /** The scenes and faces the phone already has, which are left out. */
    have?: ReadonlySet<string>;
    /**
     * Whether each moment comes by night too: an iPhone's Home Screen may draw widgets in one colour over glass, where
     * dark is clear and light is solid, and a sky by day hides the words.
     */
    night?: boolean;
    now?: Date;
  },
): Promise<HomeTeam> {
  const { locale, timeZone, width, height, have } = o;
  const now = await teamNow(db, userId, locale, o.now);
  const moments = teamMoments(now, {
    locale,
    timeZone,
    room: teamRoom(width, height).words,
    linesWith: (up) => teamRoom(width, height, up).lines,
  });
  const scenes: HomeTeam["scenes"] = {};
  const faces: HomeTeam["faces"] = {};
  const shown: HomeTeam["moments"] = [];
  const draw = async ({ up, low, width: wide, lines }: TeamMoment, light: Light) => {
    const picture = await teamPictures({ width, height, light, up, low, words: { width: wide, lines } });
    if (!have?.has(picture.key)) scenes[picture.key] = picture.scene;
    for (const [name, png] of picture.faces) if (!have?.has(name)) faces[name] = png;
    return picture.key;
  };
  for (const moment of moments) {
    const { from, title, line, lines, light, url } = moment;
    const scene = await draw(moment, light);
    const night = o.night && light !== "night" ? { night: await draw(moment, "night") } : {};
    shown.push({ from, title, line, lines, url, scene, ...night });
  }
  const busy = now.waiting.length + now.working.length > 0;
  return { v: 1, at: now.at.getTime(), next: busy ? AGAIN.busy : AGAIN.quiet, moments: shown, scenes, faces };
}
