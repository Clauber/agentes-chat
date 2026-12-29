import type { BrowserAgent } from "@agenteschat/adapters/browser-device";
import { normalizeAppearance } from "@agenteschat/tokens/look";
import { drawAccessory, drawAgent } from "@agenteschat/ui/agent/engine";

/** An agent as a page shows it: its name, its colour and its portrait's pixels, with no request to the network. */
export function pageFace(agent: BrowserAgent) {
  const ctx = new OffscreenCanvas(48, 48).getContext("2d");
  const { color, eyes, accessory } = normalizeAppearance(agent.appearance);
  const withAccessory = accessory && accessory !== "none";
  if (ctx) {
    drawAgent(ctx, withAccessory ? 8 : 4, withAccessory ? 11 : 4, withAccessory ? 32 : 40, {
      color,
      eyes,
      cells: 12,
      after: withAccessory ? (g, size, frame) => drawAccessory(g, size, accessory, frame) : undefined,
    });
  }
  return {
    name: agent.name,
    color: color ?? "sky",
    face: ctx ? Array.from(ctx.getImageData(0, 0, 48, 48).data) : [],
  };
}

/** The pixels as an element of the page. */
export function drawFace(pixels: number[], size: number) {
  const face = document.createElement("canvas");
  face.width = face.height = 48;
  face.style.cssText = `width:${size}px;height:${size}px`;
  if (pixels.length) face.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(pixels), 48, 48), 0, 0);
  return face;
}
