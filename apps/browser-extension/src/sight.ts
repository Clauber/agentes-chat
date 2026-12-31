import { cut } from "./cut";
import { clean, HIDES, inSight, look, takes } from "./dom";
import { type Listed, listed } from "./listing";

/** What stands over a page until it is answered or closed. */
const OVER = '[role="dialog"],[role="alertdialog"],dialog';
type Part = "over" | "main" | "beside" | "menu";
/** The part of the app a thing is in. Beside its main one stand a thread, a file's conversation, a call, a notice. */
const partOf = (el: Element): Part =>
  el.closest(OVER) ? "over" : el.closest("main") ? "main" : el.closest("nav") ? "menu" : "beside";
const said = (...parts: string[]) => parts.filter(Boolean).join("\n");
const BESIDE = "Beside that:\n";

/**
 * What the person has in sight on a page of the app's own, for the agent they send a message about it to: no agent is let
 * into one (ADR 0341 §5). Its words, then how things are set there, then the app's menu. What a page marks as private is
 * left out, as everywhere.
 */
export function sight(limit: number): string {
  const [page, near] = [look(), inSight()];
  const words = (part: Part) => page.plainText(document.body, limit, "", (el) => near(el) && partOf(el) === part);
  const off = page.off().filter(near);
  const controls = [...page.controls(near), ...off];
  /** The controls that say more than the words do: what one holds, or the name of one with no words on it. */
  function* set(menu: boolean): Generator<Listed> {
    for (const el of controls) {
      if ((partOf(el) === "menu") !== menu) continue;
      const [kind, label, state] = [page.kind(el), page.label(el), page.holds(el)];
      const holds = off.includes(el) ? `${state} (can't be used now)` : state;
      const written = clean(page.plainText(el, 120, "", near));
      if (holds || takes(el) || written !== label) yield { ref: () => "", kind, label, holds };
    }
  }
  const lines = (menu: boolean) => said(...new Set([...listed(set(menu))].map(([, line]) => line.trim())));
  const under = (title: string, text: string, part: number) => text && `${title}\n${cut(text, limit * part)}`;
  const rest = said(
    under("How things are set there (a switch or a box that doesn't say checked is off):", lines(false), 0.15),
    under("The app's menu:", said(words("menu"), lines(true)), 0.1),
  );
  const [main, aside] = [said(words("over"), words("main")), words("beside")];
  const [first, second] = main ? [main, aside] : [aside, ""];
  // Of the room there is each has what the other leaves, and half of it at least.
  const room = limit - rest.length - BESIDE.length - 2;
  const beside = cut(second, Math.max(room - first.length, room / 2));
  return said(cut(first, room - beside.length), beside && BESIDE + beside, rest);
}

/** What the app draws in the place of what is on its way. It fades in late, so it counts before it shows. */
const LOADING = 'main[aria-busy="true"],[role="status"][aria-busy="true"]';
const isDrawn = () =>
  !!document.querySelector("main") &&
  ![...document.querySelectorAll(LOADING)].some((el) => el.getClientRects().length && !el.closest(HIDES));
/** The same once the page is drawn, or in two seconds anyway: they may have just opened it. */
export async function firstSight(limit: number, tries = 14): Promise<string> {
  if (!tries || isDrawn()) return sight(limit);
  await new Promise((resolve) => setTimeout(resolve, 150));
  return firstSight(limit, tries - 1);
}
