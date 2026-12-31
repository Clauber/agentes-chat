import type { Ctx2D } from "@agenteschat/ui/agent/engine";

/** A number as short as an SVG needs it. */
export const svgNumber = (v: number) => String(Math.round(v * 1e4) / 1e4);
const n = svgNumber;

/**
 * The agent engine's canvas, writing SVG for a server with no canvas (`rasterOwnSvg` draws it): of its `Ctx2D`, what a
 * body, the five eye styles and the accessories take.
 */
export function svgPen(): { ctx: Ctx2D; svg: () => string } {
  let out = "";
  let path = "";
  let clips = 0;
  /** The groups opened since each `save`, which its `restore` closes. */
  const open = [0];
  const group = (attrs: string) => {
    out += `<g ${attrs}>`;
    open.push((open.pop() ?? 0) + 1);
  };
  const close = () => {
    out += "</g>".repeat(open.pop() ?? 0);
  };
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "round",
    lineJoin: "round",
    save: () => open.push(0),
    restore: close,
    translate: (x: number, y: number) => group(`transform="translate(${n(x)} ${n(y)})"`),
    scale: (x: number, y: number) => group(`transform="scale(${n(x)} ${n(y)})"`),
    beginPath: () => {
      path = "";
    },
    roundRect: (x: number, y: number, w: number, h: number, r: number | number[]) => {
      const [tl = 0, tr = tl, br = tl, bl = tr] = typeof r === "number" ? [r] : r;
      const turn = (radius: number, tx: number, ty: number) => `A${n(radius)} ${n(radius)} 0 0 1 ${n(tx)} ${n(ty)}`;
      path += `M${n(x + tl)} ${n(y)}H${n(x + w - tr)}${turn(tr, x + w, y + tr)}V${n(y + h - br)}${turn(br, x + w - br, y + h)}`;
      path += `H${n(x + bl)}${turn(bl, x, y + h - bl)}V${n(y + tl)}${turn(tl, x + tl, y)}Z`;
    },
    // Never turned, and never more than half of one.
    ellipse: (cx: number, cy: number, rx: number, ry: number, _turn: number, from: number, to: number) => {
      const at = (a: number) => `${n(cx + rx * Math.cos(a))} ${n(cy + ry * Math.sin(a))}`;
      path += `M${at(from)}A${n(rx)} ${n(ry)} 0 0 1 ${at(to)}`;
    },
    clip: () => {
      const id = `body${clips++}`;
      out += `<clipPath id="${id}"><path d="${path}"/></clipPath>`;
      group(`clip-path="url(#${id})"`);
    },
    fill: () => {
      out += `<path d="${path}" fill="${ctx.fillStyle}"/>`;
    },
    stroke: () => {
      out += `<path d="${path}" fill="none" stroke="${ctx.strokeStyle}" stroke-width="${n(ctx.lineWidth)}" stroke-linecap="${ctx.lineCap}"/>`;
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      out += `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${ctx.fillStyle}"/>`;
    },
  };
  return {
    ctx: ctx as unknown as Ctx2D,
    svg: () => {
      while (open.length) close();
      return out;
    },
  };
}
