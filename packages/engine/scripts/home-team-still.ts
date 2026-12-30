/**
 * The picture a phone's Home Screen widget shows until the server answered it once (ADR 0307, addendum of 2026-12-30),
 * drawn as the server draws every other one, with a team of nobody's:
 *
 *   bun packages/engine/scripts/home-team-still.ts
 *
 * writes it on each of the phone app's two halves, three pixels to the point: for the iPhone one `home_team_<size>.png`
 * for each of its two shapes (`apps/mobile/widgets`, which `apps/mobile/plugins/with-home-widgets.js` hands to the
 * extension), and for Android the sky and the agents apart, which HomeTeam.kt lays over each other at any size a
 * launcher makes (`still`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type TeamPictures, teamPictures } from "../src/home-team/picture";
import { rasterOwnSvg } from "../src/live/svg";
import { enableSvgRasterizer } from "../src/live/svg-raster";

const PHONE = resolve(import.meta.dir, "../../../apps/mobile");
const IPHONE = resolve(PHONE, "widgets");
const ANDROID = resolve(PHONE, "modules/home-widgets/android/src/main/res/drawable-nodpi");
const DENSITY = 3;
const agent = (color: string, eyes: string, accessory: string) => ({
  id: color,
  name: "",
  look: { color, eyes, accessory },
  accent: null,
});
const UP = [agent("violet", "round", "none"), agent("sky", "round", "headset"), agent("amber", "wide", "cap")];
const LOW = [agent("rose", "round", "bow"), agent("green", "dots", "headphones")];

const drawn = (width: number, height: number) =>
  teamPictures({ width, height, light: "night", up: UP, low: LOW, words: { width: 240, lines: 2 } });
const picture = (png: string, x: number, y: number, w: number, h: number) =>
  `<image href="data:image/png;base64,${png}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none" image-rendering="optimizeSpeed"/>`;
const sky = ({ scene }: TeamPictures) => picture(scene.cells, 0, 0, scene.width, scene.height);
const row = ({ scene, faces }: TeamPictures) =>
  scene.faces.map((f) => picture(faces.get(f.face) ?? "", f.x, f.y, f.width, f.height)).join("");

async function write(out: string, name: string, width: number, height: number, inside: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${inside}</svg>`;
  const png = await rasterOwnSvg(svg, { width: width * DENSITY });
  if (!png) throw new Error(`could not draw ${name}`);
  writeFileSync(resolve(out, `home_team_${name}.png`), png);
  console.log(name, `${width}x${height}`, png.length);
}

mkdirSync(ANDROID, { recursive: true });
if (!(await enableSvgRasterizer())) throw new Error("no SVG rasterizer here");
for (const [name, width, height] of [
  ["small", 170, 170],
  ["medium", 364, 170],
] as const) {
  const team = await drawn(width, height);
  await write(IPHONE, name, width, height, sky(team) + row(team));
}
for (const [name, width, height] of [
  ["sky", 372, 200],
  ["sky_small", 184, 200],
] as const)
  await write(ANDROID, name, width, height, sky(await drawn(width, height)));
for (const [name, width] of [
  ["five", 364],
  ["three", 220],
] as const) {
  const team = await drawn(width, 170);
  // From the tallest hat down to the widget's edge.
  const top = Math.min(...team.scene.faces.map((f) => f.y));
  await write(ANDROID, name, width, 170 - top, `<g transform="translate(0 ${-top})">${row(team)}</g>`);
}
