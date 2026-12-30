import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { brandFontFiles } from "../pdf";
import { setSvgRasterizer } from "./svg";

/**
 * Turns on drawing SVG pictures as PNGs (ADR 0196 §8) with resvg's WebAssembly build and the brand fonts, for what
 * can't show an SVG: exports, a model looking at a picture, references sent to an image AI. False when it can't load:
 * those then leave SVG pictures out, as without it. The SVG is already sanitized and bounded when it gets here.
 */
export async function enableSvgRasterizer(): Promise<boolean> {
  try {
    const resvg = await import("@resvg/resvg-wasm");
    const require = createRequire(import.meta.url);
    await resvg.initWasm(readFileSync(require.resolve("@resvg/resvg-wasm/index_bg.wasm")));
    const brand = brandFontFiles();
    const open = (svg: string, fonts: readonly Uint8Array[] = [], width?: number) =>
      new resvg.Resvg(svg, {
        font: { fontBuffers: [...brand, ...fonts], loadSystemFonts: false, defaultFontFamily: "Onest" },
        ...(width ? { fitTo: { mode: "width" as const, value: width } } : {}),
      });
    setSvgRasterizer(
      async (svg, opts) => {
        const drawing = open(new TextDecoder().decode(svg), opts?.fonts, opts?.width);
        try {
          return drawing.render().asPng();
        } finally {
          drawing.free();
        }
      },
      (svg, fonts) => {
        const drawing = open(svg, fonts);
        try {
          const box = drawing.getBBox();
          return box ? box.x + box.width : 0;
        } finally {
          drawing.free();
        }
      },
    );
    return true;
  } catch {
    return false;
  }
}
