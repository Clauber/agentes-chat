import type { BrowserMiss, PlanStep } from "@agenteschat/adapters/browser-device";
import type { Judge } from "../judge";
import type { ScreenElement, ScreenObservation } from "../screen/observation";
import { resolveTarget, type TargetCache, type TargetUse } from "../screen/targets";
import type { ToolContext } from "../tools/types";

/**
 * A step names a control in words the page doesn't use ("Save" on a page that says "Salvar"), or that several share:
 * the calibrated judge picks the one it means among the page's own (ADR 0341 §7), while the plan waits at that step and
 * with no turn of the agent's model. The page's checks on what the control does stay.
 */
const LINE = /^(e\d+) (\S+) ("(?:[^"\\]|\\.)*")(?: by ("(?:[^"\\]|\\.)*"))?/;
/** Kinds as the extension lists them, by the role an action needs. */
const ROLES: Record<string, string> = {
  text: "textbox",
  email: "textbox",
  tel: "textbox",
  url: "textbox",
  date: "textbox",
  time: "textbox",
  editor: "textbox",
  search: "searchbox",
  number: "spinbutton",
  select: "combobox",
};

export function listedControls(url: string, controls: string): ScreenObservation {
  const lines = controls.split("\n");
  const elements = lines.flatMap((line, index): ScreenElement[] => {
    const [, ref, kind, name, by] = LINE.exec(line) ?? [];
    if (!ref || !kind || !name) return [];
    try {
      const context = by ? [String(JSON.parse(by))] : [];
      // Without what a field holds: the judge needs only what it is.
      const own = `${kind} ${name}`;
      return [{ ref, role: ROLES[kind] ?? kind, name: String(JSON.parse(name)), line: own, context, index }];
    } catch {
      return [];
    }
  });
  return { url, lines: elements.map((e) => e.line), elements, at: Date.now() };
}

/**
 * What it may be asked for: reading and moving to a control change nothing, and the page answers those itself. The page
 * lists only what the action can be done to, so `set` leaves nothing out.
 */
const USES: Record<string, TargetUse> = {
  click: "click",
  double_click: "click",
  drag: "click",
  press: "click",
  set: "click",
  fill: "fill",
  add: "fill",
  select: "select",
};

/** The control a step means, by its handle, and how the page lists it. None: nobody can tell. */
export async function meantControl(
  { judge, cache, ...who }: { judge: Judge; cache: TargetCache } & Pick<ToolContext, "orgId" | "agentId" | "runId">,
  step: PlanStep | undefined,
  { url, controls }: Pick<BrowserMiss, "url" | "controls">,
): Promise<{ ref: string; line: string } | undefined> {
  const use = step && USES[step.action];
  if (!step?.on || !use) return;
  const result = await resolveTarget({
    ...who,
    judge,
    cache,
    target: typeof step.in === "string" ? `${step.on}, by “${step.in}”` : step.on,
    use,
    observation: listedControls(url, controls),
    scope: `${who.orgId}:${who.agentId}:personal`,
  });
  if (result.found && result.element) return { ref: result.ref, line: `${result.ref} ${result.element.line}` };
}
