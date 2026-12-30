import { type AgentColorName, gradientOf } from "../agent/engine.js";
import { mix } from "../sky/math";
import type { DayInk } from "./days";

/*
 * The usage page's colours (ADR 0296, addendum of 2026-12-23): the page is ink, an agent or a department keeps its
 * own colour, and models and accounts, which have none, are steps of the same ink, as cool as the page's grays.
 */

export const dayInk = (dark: boolean): DayInk =>
  dark ? { on: "#e7e7eb", rest: "#323238", ahead: "#25252a" } : { on: "#29292e", rest: "#dbdbe1", ahead: "#eeeef0" };

const STEPS = {
  light: ["#29292e", "#63636a", "#95959c", "#b1b1b8", "#cacad0"],
  dark: ["#e7e7eb", "#a2a2a9", "#717179", "#595960", "#434349"],
} as const;

/** The tone of the model or account in place `i` of its list. */
export function stepTone(i: number, dark: boolean) {
  const steps = STEPS[dark ? "dark" : "light"];
  return steps[Math.min(i, steps.length - 1)] ?? steps[0];
}

/** An agent's tone in place `i`: one light, the next deep, so two neighbours stay apart without their hues. */
export function agentTone(color: AgentColorName, i: number) {
  const [light, deep] = gradientOf(color);
  return mix(light, deep, i % 2 ? 0.96 : 0.06);
}

/** One of them alone on the page: its colour where it reads as words too. Without one, the sky's. */
export function focusTone(color: AgentColorName | null, dark: boolean) {
  const [light, deep] = gradientOf(color ?? "sky");
  return mix(light, deep, dark ? 0.12 : 0.62);
}
