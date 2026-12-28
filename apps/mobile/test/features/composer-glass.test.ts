import { describe, expect, test } from "bun:test";
import { durations } from "@agenteschat/tokens";
import { contrastRatio } from "../../src/lib/nav";
import {
  composerContent,
  composerGlass,
  composerSurface,
  dockVeil,
  fieldEdges,
  liftedSurface,
  voiceSurface,
} from "../../src/ui/field-surface";
import { appColors, sheetColors, solidOver } from "../../src/ui/palette";

describe("the message field is one raised capsule on both systems", () => {
  test("light keeps the iOS hairline and the Android outline", () => {
    const ios = appColors("light");
    const android = appColors("light", "android");
    const edges = fieldEdges("light");
    expect(edges).toBeNull();
    expect(composerSurface(ios, edges, "ios")).toEqual(liftedSurface(ios, edges));
    expect(liftedSurface(ios, edges).boxShadow).toContain(ios.separator);
    expect(composerSurface(android, edges, "android")).toEqual({
      backgroundColor: android.raised,
      outlineColor: android.separator,
      outlineStyle: "solid",
      outlineWidth: 1,
    });
  });

  test("dark fields draw one rim, with a highlight inside and shade underneath, on a page or sheet", () => {
    const edges = fieldEdges("dark");
    if (!edges) throw new Error("Missing dark field edges");
    const { border: bordered, shadow: floating } = edges;
    for (const os of ["ios", "android"] as const) {
      const colors = appColors("dark", os);
      expect(bordered).toMatchObject({ borderColor: colors.fieldLine });
      expect(bordered.boxShadow).not.toContain(colors.fieldLine);
      expect(floating.boxShadow).toContain(colors.fieldLine);
      expect(floating.boxShadow).toContain(bordered.boxShadow);
      expect(bordered.boxShadow).toContain(colors.fieldHighlight);
      expect(bordered.boxShadow).toContain(colors.fieldShade);
      for (const page of [colors, sheetColors(colors, "dark")]) {
        const surface = composerSurface(page, edges, os);
        expect(surface).toEqual({
          backgroundColor: page.raised,
          boxShadow: expect.stringContaining(floating.boxShadow),
        });
      }
    }
  });

  test("increased contrast strengthens the rim on the field, the page and a sheet", () => {
    const edges = fieldEdges("dark", true);
    if (!edges) throw new Error("Missing high-contrast field edges");
    const line = edges.border.borderColor;
    for (const os of ["ios", "android"] as const) {
      const page = appColors("dark", os);
      for (const colors of [page, sheetColors(page, "dark")]) {
        expect(contrastRatio(line, colors.bg)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(line, colors.raised)).toBeGreaterThanOrEqual(3);
        expect(composerSurface(colors, edges, os)).toMatchObject({ boxShadow: expect.stringContaining(line) });
      }
    }
  });

  test("the right hand's field on Conversas is lifted off the sky on both systems, in the message field's own way", () => {
    for (const os of ["ios", "android"] as const) {
      const light = appColors("light", os);
      const lifted = liftedSurface(light, fieldEdges("light"));
      expect(lifted.backgroundColor).toBe(light.raised);
      // The hairline, and the shadow under it: white on the pale sky has to stand off it.
      expect(lifted.boxShadow).toMatch(/^0px 0px 0px 0\.5px .+, 0px 8px 22px -12px /);
      const dark = appColors("dark", os);
      expect(composerSurface(dark, fieldEdges("dark"), os)).toEqual(liftedSurface(dark, fieldEdges("dark")));
    }
  });

  test("chat uses native glass only when available and the reader permits it", () => {
    const standard = { moreContrast: false, reducedTransparency: false };
    expect(composerGlass(true, standard)).toBe(true);
    expect(composerGlass(false, standard)).toBe(false);
    expect(composerGlass(true, { ...standard, reducedTransparency: true })).toBe(false);
    expect(composerGlass(true, { ...standard, moreContrast: true })).toBe(false);
  });

  test("what floats over a drawing is read whatever is under it: bright paper in the dark, a black picture in the light", () => {
    // What the system's own glass was seen to show there on an iPhone: over white in the dark theme, over black in the light.
    for (const [scheme, seen] of [
      ["dark", "#bfbfbf"],
      ["light", "#98979a"],
    ] as const) {
      const colors = appColors(scheme);
      const veil = dockVeil(colors, fieldEdges(scheme));
      const [r, g, b, a] = [1, 3, 5, 7].map((i) => Number.parseInt(veil.slice(i, i + 2), 16));
      const ground = solidOver(`rgba(${r}, ${g}, ${b}, ${(a ?? 255) / 255})`, seen);
      expect([scheme, contrastRatio(ground, colors.muted) >= 4.5]).toEqual([scheme, true]);
      // And it is glass still: some of what is under it comes through.
      expect(ground).not.toBe(solidOver(`rgba(${r}, ${g}, ${b}, ${(a ?? 255) / 255})`, colors.bg));
    }
  });

  test("a recording keeps an opaque fill only with a solid field", () => {
    for (const scheme of ["light", "dark"] as const) {
      const colors = appColors(scheme);
      expect(voiceSurface(colors, true)).toBeNull();
      for (const solid of [colors, appColors(scheme, "android")]) expect(voiceSurface(solid, false)).toBe(solid.raised);
    }
  });

  test("only holding the mic on glass hides the field contents, with no delay under Reduce Motion", () => {
    for (const holding of [true, false]) {
      expect(composerContent(false, holding, false)).toBeNull();
      expect(composerContent(true, holding, false)).toMatchObject({
        opacity: holding ? 0 : 1,
        transitionDuration: holding ? durations.base : durations.fast,
      });
      expect(composerContent(true, holding, true)).toMatchObject({
        opacity: holding ? 0 : 1,
        transitionDuration: 0,
      });
    }
  });
});
