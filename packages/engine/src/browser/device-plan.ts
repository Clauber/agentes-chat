import {
  type BrowserAction,
  type BrowserAnswer,
  type BrowserCommand,
  browserCommand,
  type PlanDriver,
  type PlanStep,
  stepCommand,
} from "@agenteschat/adapters/browser-device";
import { spotIn } from "@agenteschat/adapters/browser-script";

/**
 * A plan on an extension from before plans: the server sends its steps one command at a time and finds each control
 * that a step names, or the words it waits for, by reading the page. Slower, with the same rules and answers.
 */
const FIND_MS = 6_000;
const AGAIN_MS = 300;
const OLDER =
  "The extension in this browser is an older one, that can't drag, double-click, select text, play an instrument, go to a control or by a point, or change part of a text yet. Use a control or a menu of the page for it, and set a field to its whole text.";
/** Every command it takes. What came with plans it would refuse. */
const TAKES = new Set<BrowserAction>([
  "tabs",
  "open",
  "focus",
  "navigate",
  "read",
  "scroll",
  "click",
  "fill",
  "select",
  "press",
  "screenshot",
  "close",
]);
const takes = (command: BrowserCommand) =>
  TAKES.has(command.action) && !(command.action === "scroll" && "ref" in command);

type Send = (command: BrowserCommand) => Promise<BrowserAnswer>;
type Page = { controls: { ref: string; label: string; kind?: string }[]; text: string };

const plain = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
function parsed<T>(answer: BrowserAnswer): T | undefined {
  try {
    return answer.ok ? (JSON.parse(answer.text) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** A step it can be sent as it stands, with nothing to find or to wait for first. */
export function asItStands(step: PlanStep | undefined): BrowserCommand | null {
  const command = step ? browserCommand(step) : null;
  return command && takes(command) ? command : null;
}

/** `team`: waits for the colleagues that the step at this place names. */
export function steppedDriver(
  send: Send,
  team: (at: number) => Promise<{ said: string; over: boolean }>,
  deadline: number,
): PlanDriver {
  const left = () => deadline - Date.now();
  /** Reads until `found` answers. */
  async function until<T>(tab: string, found: (page: Page) => T | undefined): Promise<T | BrowserAnswer> {
    const end = Math.min(deadline, Date.now() + FIND_MS);
    while (true) {
      const answer = await send({ action: "read", tab });
      const page = parsed<Page>(answer);
      if (!page) return answer.ok ? { ok: false, text: "The page couldn't be read." } : answer;
      const value = found(page);
      if (value !== undefined) return value;
      if (Date.now() > end) return { ok: false, text: "It isn't on the page. Read it for the names it uses." };
      await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
    }
  }
  const only = async () => {
    const tabs = parsed<{ tab: string }[]>(await send({ action: "tabs" }));
    return tabs?.length === 1 ? tabs[0]?.tab : undefined;
  };
  return {
    left,
    look: (tab) => send({ action: "read", tab }),
    async step(step: PlanStep, on: string | undefined, { index }) {
      if (step.team) {
        const { said, over } = await team(index);
        // What comes after somebody's work can't be done before it.
        return { answer: { ok: over || step.team === true, text: said } };
      }
      let tab = typeof step.tab === "string" ? step.tab : on;
      if (!tab && step.action !== "open" && step.action !== "tabs") tab = await only();
      const wanted = stepCommand(step, tab);
      if (!wanted) return { answer: { ok: false, text: "Say which tab: list them with tabs." } };
      let { command } = wanted;
      const name = wanted.on;
      // Nobody else hears it there.
      if (command.action === "say") return { answer: { ok: true, text: "Said." }, tab };
      if (command.action === "wait") {
        const words = plain(command.text);
        const there = (page: Page) =>
          [page.text, ...page.controls.map((c) => c.label)].some((s) => plain(s).includes(words)) || undefined;
        const seen = await until(command.tab, there);
        return { answer: seen === true ? { ok: true, text: "It is there." } : seen, tab };
      }
      if (command.action !== "set" && !takes(command)) return { answer: { ok: false, text: OLDER }, tab };
      if (name && "ref" in command) {
        const point = spotIn(name).at;
        const found = await until(command.tab, ({ controls }) => {
          // Its handles look like `r8f3a_2`, which a script takes for a name.
          const by = controls.filter((c) => c.ref === name);
          const named = by.length ? by : controls.filter((c) => plain(c.label) === plain(name));
          return named.length || point ? named : undefined;
        });
        if (!Array.isArray(found)) return { answer: found, tab };
        const [one, other] = found;
        if (!one) return { answer: { ok: false, text: OLDER }, tab };
        if (other)
          return {
            answer: { ok: false, text: "Several controls have that name. Use the ref of the one you mean." },
            tab,
          };
        command = { ...command, ref: one.ref };
        if (command.action === "set") command = { ...command, action: one.kind === "select" ? "select" : "fill" };
      } else if (command.action === "set") command = { ...command, action: "fill" };
      const answer = await send(command);
      if (command.action === "close" && answer.ok) return { answer, tab: null };
      const opened = command.action === "open" || command.action === "navigate";
      return { answer, tab: opened ? (parsed<{ tab?: string }>(answer)?.tab ?? tab) : tab };
    },
  };
}
