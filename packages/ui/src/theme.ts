export type Theme = "light" | "dark";

/** The tones the dark theme comes in, from its lightest page to black: tokens.css, "the dark theme's other two tones". */
export const DARK_TONES = ["graphite", "darkGraphite", "black"] as const;
export type DarkTone = (typeof DARK_TONES)[number];
/** The tone of the dark block itself, so a page that says nothing has it. */
export const DEFAULT_DARK_TONE: DarkTone = "darkGraphite";
/** On <html>, whatever the theme: a dark part of a light page takes the tone too. None for the default one. */
export const DARK_TONE_ATTR = "data-dark";

/** On <html> while the theme changes: tokens.css turns every transition off under it. */
export const THEME_SWITCHING_ATTR = "data-theme-switching";

/**
 * Sets `data-theme` on <html> in one frame. Every control eases its color, background and shadow on hover at its own
 * speed, so a theme change under live transitions left buttons and rows fading for ~180 ms while the page around them
 * had already flipped. Transitions are held off for the two frames the new tokens take to paint.
 */
export function switchTheme(theme: Theme, root: HTMLElement = document.documentElement) {
  if (root.dataset.theme === theme) return;
  holdTransitions(root);
  root.dataset.theme = theme;
}

/** Sets the dark theme's tone on <html>, in one frame as the theme. */
export function switchDarkTone(tone: DarkTone, root: HTMLElement = document.documentElement) {
  const value = tone === DEFAULT_DARK_TONE ? null : tone;
  if (root.getAttribute(DARK_TONE_ATTR) === value) return;
  holdTransitions(root);
  if (value) root.setAttribute(DARK_TONE_ATTR, value);
  else root.removeAttribute(DARK_TONE_ATTR);
}

function holdTransitions(root: HTMLElement) {
  root.setAttribute(THEME_SWITCHING_ATTR, "");
  const release = () => root.removeAttribute(THEME_SWITCHING_ATTR);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(release));
  else setTimeout(release, 0);
}

/** On <html> while a workspace's accent is shown (ADR 0193): its hex, so drawings that repaint on a theme switch repaint. */
export const ACCENT_ATTR = "data-accent";
/** What a drawing in script watches on <html> to repaint: the theme, the dark one's tone and the workspace's accent. */
export const PAINT_ATTRS = ["data-theme", DARK_TONE_ATTR, ACCENT_ATTR];

/** Calls `redraw` in the same frame one of them changes on <html>; returns the cleanup. */
export function onThemeChange(redraw: () => void): () => void {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return () => {};
  const watch = new MutationObserver(redraw);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: PAINT_ATTRS });
  return () => watch.disconnect();
}
