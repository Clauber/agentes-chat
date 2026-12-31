import { isBeats, isTempo } from "./browser-music";

/** The browser extension speaks only these actions. It never receives script, a selector or a machine command. */
export const DEVICE_ACTIONS = [
  "tabs",
  "open",
  "focus",
  "navigate",
  "read",
  "scroll",
  "click",
  "double_click",
  "drag",
  "mark",
  "fill",
  "select",
  "set",
  "add",
  "replace",
  "press",
  "wait",
  "say",
  "play",
  "screenshot",
  "close",
] as const;
export const DEVICE_KEYS = [
  "Enter",
  "Escape",
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
] as const;
export const DEVICE_LIMITS = { text: 24_000, input: 4_000, url: 2048, image: 1_500_000, name: 60, tabs: 20 };
export type BrowserAction = (typeof DEVICE_ACTIONS)[number];
/** An agent may flag a consequence it understands from the task. It cannot waive checks in the browser. */
export const BROWSER_RISKS = ["payment", "access", "destruction", "disclosure"] as const;
export type BrowserRisk = (typeof BROWSER_RISKS)[number];
export type BrowserCommand = BrowserStep & { risk?: BrowserRisk };
type BrowserStep =
  | { action: "tabs" }
  | { action: "open"; url: string }
  | { action: "navigate"; tab: string; url: string }
  | { action: "focus" | "read" | "screenshot" | "close"; tab: string }
  | { action: "click"; tab: string; ref: string }
  | { action: "double_click"; tab: string; ref: string }
  /** From its control `to` another place, in the agent's own words for it (`spotIn` in `browser-script.ts`). */
  | { action: "drag"; tab: string; ref: string; to: string }
  /** The page's own text marked, from the words the step names `to` these. It has no control: its ref says nothing. */
  | { action: "mark"; tab: string; ref: string; to: string }
  /** `set`: whatever the control takes, a text, one of its options, a slider's number or a switch's on and off. */
  | { action: "fill" | "select" | "set"; tab: string; ref: string; text: string }
  /** At the end of what a field or an editor holds: what others wrote there stays as it is. */
  | { action: "add"; tab: string; ref: string; text: string }
  /** In place of the words the step names, up to those of `to` if it has them, in a text. Its ref says nothing either. */
  | { action: "replace"; tab: string; ref: string; to?: string; text: string }
  | { action: "press"; tab: string; ref: string; key: (typeof DEVICE_KEYS)[number] }
  | { action: "scroll"; tab: string; pixels: number }
  /** To one control, or the part of the page around it: of a long page, `read` fits only the first of them. */
  | { action: "scroll"; tab: string; ref: string }
  | { action: "read"; tab: string; ref: string }
  /** Until these words are on the page, or a few seconds went by. */
  | { action: "wait"; tab: string; text: string }
  /** A few words for the other agents in the tab, and for whoever watches it: at the control they are about, if any. */
  | { action: "say"; tab: string; text: string; ref?: string }
  /**
   * Bars for the instrument on the page (`browser-music.ts`), or with a tempo alone how fast it goes on. The page plays
   * them by itself. Those on one request (`piece`) begin together: `band` is who they are, and the server says both.
   */
  | {
      action: "play";
      tab: string;
      text?: string;
      tempo?: number;
      beats?: number;
      stop?: true;
      piece?: string;
      band?: string[];
    };

/**
 * How an extension takes work. From 2 on it says so as it polls, and gets whole plans, several at once, each already
 * started (ADR 0341 §7). Before that: one command at a time, begun by a request of its own.
 */
export const BROWSER_PROTOCOL = 2;
/** Actions in one plan, each name of a list counted (`spelledOut`). */
export const PLAN_STEPS = 400;

/**
 * One step of a plan: a command whose tab may be the plan's own and whose control may be named by its words (`on`),
 * and by the ones it stands among (`in`). `team`: a wait for the agent's colleagues, which the server tells the end of:
 * for all of them to have done their pieces, or for what these make, by their ids, which comes before the next step.
 */
export type PlanStep = { action: BrowserAction; on?: string; in?: string; team?: true | string[] } & Record<
  string,
  unknown
>;
export interface BrowserPlan {
  action: "plan";
  /** The tab of the steps that name none. Left out: the one this agent used last. */
  tab?: string;
  steps: PlanStep[];
  /** The agent is still writing it: more steps come with the next polls (`BrowserMore`), and it may have none yet. */
  open?: boolean;
  /** The server can tell which control a name means when the page has none so called: it answers `BrowserMiss`. */
  ask?: boolean;
  /** The `BrowserHold` a person approved: do exactly that action first, if the page still shows what they saw. */
  resume?: string;
  /** The agent's piece of a request several got, in its own words: its cursor says it as it starts. */
  part?: string;
  /** Done for the agent as its turn opens, from the request's own words. Its first call may name the same clicks again. */
  opens?: true;
}

export interface BrowserOffer {
  id: string;
  /** The agent's turn it is of: what comes in the same turn follows what is still being done of it. */
  run?: string;
  agentId: string;
  agentName: string;
  expiresAt: number;
  domains: string[] | null;
  command: BrowserCommand | BrowserPlan;
}

/** What a plan got since the extension last asked: the steps from the first it didn't have. */
export interface BrowserMore {
  id: string;
  steps: PlanStep[];
  open: boolean;
}

/** An action the extension stopped at for a person (ADR 0341 §5): what their card shows. Written by the page. */
export interface BrowserHold {
  id: string;
  risk: BrowserRisk;
  /** The page it is on. */
  site: string;
  /** The control's own name. */
  target?: string;
  /** What it stands beside, where that says which one it is: the words of its row ("Invoice 3 $30"). */
  beside?: string;
  /** What would be typed or chosen. */
  value?: string;
  /** Where the control leads, when that is another site. */
  link?: string;
  /** Its place among the plan's steps. Those after it haven't run. */
  step: number;
  /** The tab it is on, for the steps after it. */
  tab?: string;
}

/** The step that names a control no page's name matches, or several do, with the controls there are. */
export interface BrowserMiss {
  /** Its place among the plan's steps. */
  step: number;
  /** The page's address. */
  url: string;
  /** The page's list of controls, a line each. */
  controls: string;
}
export interface BrowserAnswer {
  ok: boolean;
  text: string;
  /** Only the answer to a screenshot. A JPEG, base64, without a data URL header. */
  image?: string;
  /** With `ok` false: the plan stopped before this action, which a person decides. */
  hold?: BrowserHold;
  /** With `ok` false: some of it had been done by then, so the whole again does that part twice. */
  partly?: boolean;
  /**
   * With `ok`: the steps after these are sure to be done, and still are being, while their agent writes what comes next.
   * A second answer ends the plan. It says nothing when all of it was done.
   */
  going?: boolean;
}
/** What opens the line of those steps in such an answer. */
export const STILL_BEING_DONE = "Still being done, with nothing in the way:";
/** What opens each line of an answer that tells of the colleagues in the same tab. */
export const COLLEAGUES = {
  here: "Also working in this tab:",
  did: "What they did since you last looked:",
  doing: "What they are doing now, as they wrote it:",
  at: "Where they are now:",
} as const;
const THEIRS = new RegExp(`^(?:${Object.values(COLLEAGUES).join("|")})[^\\n]*(?:\\n- [^\\n]*)*(?:\\n|$)`, "gm");
/** An answer without them: what the agent itself did, and the page. */
export const ownAnswer = (text: string) => text.replace(THEIRS, "");

export interface BrowserAgent {
  id: string;
  name: string;
  /** What it does, in the workspace's words. Absent from a server older than ADR 0341. */
  role?: string;
  appearance?: { color: string; eyes: string; accessory: string };
}

export interface PairedBrowser {
  id: string;
  name: string;
  workspace: string;
  orgId: string;
  agents: BrowserAgent[];
  /**
   * Its owner made its code in the desktop app: they are signed in there and maybe not on the web, so the extension
   * opens that app. Absent otherwise, and from a server older than this.
   */
  desktopApp?: boolean;
}

/** A page a person sends with a message from the extension's panel (ADR 0341 §1), kept as `meta.pages`. */
export interface PageRef {
  url: string;
  title: string;
  /** The tab's handle, when sending shared it with the agent. */
  tab?: string;
  /** The words the person had selected on it. */
  selection?: string;
  /** The one element they pointed at: its name and its markup. */
  element?: { label: string; html: string };
  /**
   * Of a page of the app's own, which no agent is let into (ADR 0341 §5): what the person had in sight there as they
   * sent it. Empty when it didn't answer.
   */
  shows?: string;
}
export const PAGE_LIMITS = { pages: 5, title: 160, selection: 6_000, html: 3_000, shows: 8_000, context: 16_000 };

export const BROWSER_DEVICE_PATH = "/api/browser-devices";

/** No credentials embedded in URLs. Check again at the document, including after every redirect. */
export function browserSite(value: string, domains: readonly string[] | null = null): URL | null {
  if (value.length > DEVICE_LIMITS.url || !/^https?:\/\//i.test(value) || /[\r\n\t\\]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // A literal or percent-encoded star must never turn a site into a wildcard extension permission.
  if (url.username || url.password || url.hostname.includes("*") || !["http:", "https:"].includes(url.protocol))
    return null;
  const host = url.hostname.toLowerCase();
  if (
    domains &&
    !domains.some((d) => (d.startsWith("*.") ? host === d.slice(2) || host.endsWith(d.slice(1)) : host === d))
  )
    return null;
  return url;
}

/** The ref of a key pressed on the page itself, where no control is named. */
export const PAGE_KEYS = "page";

const handle = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9_-]{1,64}$/i.test(v);
const keyOf = (v: unknown): v is (typeof DEVICE_KEYS)[number] => DEVICE_KEYS.some((k) => k === v);

/** Narrow arguments on both sides of the link. Extra fields never become extension API options. */
export function browserCommand(input: unknown): BrowserCommand | null {
  const step = browserStep(input);
  if (!step || !input || typeof input !== "object" || !("risk" in input) || input.risk === undefined) return step;
  const risk = BROWSER_RISKS.find((value) => value === input.risk);
  return risk ? { ...step, risk } : null;
}

function browserStep(input: unknown): BrowserStep | null {
  if (!input || typeof input !== "object") return null;
  const { action, tab, url, ref, text, key, pixels, to } = input as Record<string, unknown>;
  if (action === "tabs") return { action };
  if (action === "open") return typeof url === "string" && browserSite(url) ? { action, url } : null;
  if (!handle(tab)) return null;
  switch (action) {
    case "read":
      return ref === undefined ? { action, tab } : handle(ref) ? { action, tab, ref } : null;
    case "focus":
    case "screenshot":
    case "close":
      return { action, tab };
    case "navigate":
      return typeof url === "string" && browserSite(url) ? { action, tab, url } : null;
    case "wait":
    case "say": {
      const words = typeof text === "string" && text.trim() && text.length <= 200 ? { action, tab, text } : null;
      return words && action === "say" && ref !== undefined ? (handle(ref) ? { ...words, action, ref } : null) : words;
    }
    case "play":
      return playStep(tab, input as Record<string, unknown>);
    case "scroll":
      if (handle(ref)) return { action, tab, ref };
      return typeof pixels === "number" && Number.isInteger(pixels) && Math.abs(pixels) <= 4000
        ? { action, tab, pixels }
        : null;
    case "click":
    case "double_click":
      return handle(ref) ? { action, tab, ref } : null;
    case "drag":
    case "mark":
      return handle(ref) && typeof to === "string" && to.trim() && to.length <= 240 ? { action, tab, ref, to } : null;
    case "press":
      // Escape is the page's own: it closes what is open there, whatever has the focus.
      if (key === "Escape" && ref === undefined) return { action, tab, ref: PAGE_KEYS, key };
      return handle(ref) && keyOf(key) ? { action, tab, ref, key } : null;
    case "fill":
    case "select":
    case "set":
    case "add":
    case "replace": {
      if (!handle(ref) || typeof text !== "string" || text.length > DEVICE_LIMITS.input) return null;
      if (action !== "replace") return action === "add" && !text.trim() ? null : { action, tab, ref, text };
      if (to !== undefined && (typeof to !== "string" || !to.trim() || to.length > 240)) return null;
      return { action, tab, ref, text, ...(to === undefined ? {} : { to }) };
    }
    default:
      return null;
  }
}

function playStep(tab: string, { text, tempo, beats, stop, piece, band }: Record<string, unknown>): BrowserStep | null {
  const bars = typeof text === "string" && text.length <= DEVICE_LIMITS.input ? { text } : {};
  if (text !== undefined && !("text" in bars)) return null;
  const pace = isTempo(tempo) ? { tempo, ...(isBeats(beats) ? { beats } : {}) } : {};
  const asked = stop === true ? { stop: true as const } : { ...bars, ...pace };
  if (!Object.keys(asked).length) return null;
  const whose = {
    ...(handle(piece) ? { piece } : {}),
    ...(Array.isArray(band) ? { band: band.filter(handle).slice(0, 50) } : {}),
  };
  return { action: "play", tab, ...asked, ...whose };
}

const named = (step: PlanStep) => typeof step.on === "string" && !!step.on.trim() && step.ref === undefined;

/** A step as the command it stands for, on this tab. `on` is still to be found: until then its ref is a placeholder. */
export function stepCommand(step: PlanStep, tab: string | undefined): { command: BrowserCommand; on?: string } | null {
  const { on, in: among, ...rest } = step;
  if ([on, among].some((words) => words !== undefined && (typeof words !== "string" || words.length > 120)))
    return null;
  const input = { ...rest, tab: rest.tab ?? tab };
  if (!named(step)) {
    const command = browserCommand(input);
    return command && { command };
  }
  const command = browserCommand({ ...input, ref: "named" });
  return command && "ref" in command ? { command, on } : null;
}

const LIST = /\{([^{}]*(?:,|\d\s*-\s*\d)[^{}]*|\s*\d{1,4}\s*)\}/;
/** Cells of a drawing, as `{8-24},17`, without the marks of a list. No control is called that. */
const CELLS = /^(\d{1,3}(?:-\d{1,3})?),(\d{1,3}(?:-\d{1,3})?)$/;
/** `1,3,5-8` as each of its items, `8-5` from the last to the first, and `1-31/2` as every second one. */
const items = (list: string) =>
  list.split(",").flatMap((item) => {
    const [, from, to, every = 1] = /^\s*(\d{1,4})\s*-\s*(\d{1,4})\s*(?:\/\s*([1-9]\d{0,2})\s*)?$/.exec(item) ?? [];
    if (from === undefined || to === undefined) return [item.trim()];
    const [first, last] = [Number(from), Number(to)];
    const count = Math.floor(Math.abs(last - first) / Number(every)) + 1;
    const next = last < first ? -Number(every) : Number(every);
    return Array.from({ length: Math.min(count, PLAN_STEPS + 1) }, (_, i) => `${first + i * next}`);
  });
/** Every name a list in `on` stands for: `Kick, step {1,5-7}` is four. Stops soon after more than a plan holds. */
function names(on: string): string[] {
  const list = LIST.exec(on);
  if (!list) return [on];
  const [before, after] = [on.slice(0, list.index), on.slice(list.index + list[0].length)];
  const all: string[] = [];
  for (const item of items(list[1] ?? "")) {
    all.push(...names(after).map((rest) => `${before}${item}${rest}`));
    if (all.length > PLAN_STEPS) break;
  }
  return all;
}
/** What names words of the page's text, and no control. */
const QUOTES = new Set<BrowserAction>(["mark", "replace"]);
/** A key pressed on nothing named goes to the control the step before it used, as after typing. */
function onKeys(steps: PlanStep[]): PlanStep[] {
  const all: PlanStep[] = [];
  for (const step of steps) {
    const last = all.at(-1);
    const bare = step.action === "press" && step.key !== "Escape" && step.on === undefined && step.ref === undefined;
    if (!bare || !last || (last.on === undefined && last.ref === undefined) || LIST.test(last.on ?? "")) all.push(step);
    else if (last.ref !== undefined) all.push({ ...step, ref: last.ref });
    else all.push({ ...step, on: last.on, ...(last.in === undefined ? {} : { in: last.in }) });
  }
  return all;
}
/**
 * The steps with each list of names as a step of its own, so an agent writes thirty clicks as one and starts sooner.
 * Always the same for the same steps: an approval goes on from a step's place among them.
 */
export const spelledOut = (steps: PlanStep[]): PlanStep[] =>
  onKeys(steps).flatMap((step) => {
    // Words of a text are as they stand there, braces and all.
    if (!named(step) || QUOTES.has(step.action)) return [step];
    const said = step.on ?? "";
    const all = names(step.in ? said.replace(CELLS, "{$1},{$2}") : said).map((on) => ({ ...step, on }));
    // Words are said once, at the first of them.
    return step.action === "say" ? all.slice(0, 1) : all;
  });

/** The first step that can't be sent as written, before any runs. Half a plan is never the agent's slip. */
export const badStep = (steps: PlanStep[]) => steps.findIndex((step) => !stepCommand(step, "tab"));

const listOf = (steps: unknown): steps is PlanStep[] =>
  Array.isArray(steps) &&
  steps.length <= PLAN_STEPS &&
  steps.every((s) => !!s && typeof s === "object") &&
  badStep(steps) < 0;

/** The same narrowing for a whole plan, on both sides of the link. */
export function browserPlan(input: unknown): BrowserPlan | null {
  if (!input || typeof input !== "object") return null;
  const { action, tab, steps, resume, open, ask, part, opens } = input as Record<string, unknown>;
  if (action !== "plan" || !listOf(steps) || (!steps.length && !resume && open !== true)) return null;
  if ((tab !== undefined && !handle(tab)) || (resume !== undefined && !handle(resume))) return null;
  return {
    action,
    steps,
    ...(tab === undefined ? {} : { tab }),
    ...(open === true ? { open } : {}),
    ...(ask === true ? { ask } : {}),
    ...(resume === undefined ? {} : { resume }),
    ...(typeof part === "string" && part.trim() ? { part: part.slice(0, 200) } : {}),
    ...(opens === true ? { opens } : {}),
  };
}

/** What came for a plan under way, narrowed as the plan was. */
export function browserMore(input: unknown): BrowserMore | null {
  if (!input || typeof input !== "object") return null;
  const { id, steps, open } = input as Record<string, unknown>;
  return typeof id === "string" && listOf(steps) ? { id, steps, open: open === true } : null;
}

/** A plan's steps as they come: all there from the start, or added to while its agent still writes them. */
export class PlanFeed {
  readonly steps: PlanStep[];
  private wake: (() => void)[] = [];
  constructor(
    steps: PlanStep[] = [],
    public open = false,
  ) {
    this.steps = [...steps];
  }
  add(steps: PlanStep[], open: boolean) {
    this.steps.push(...steps.slice(0, Math.max(0, PLAN_STEPS - this.steps.length)));
    this.open = open;
    for (const wake of this.wake.splice(0)) wake();
  }
  /** Settles when more comes, or its end. */
  changed() {
    return new Promise<void>((resolve) => this.wake.push(resolve));
  }
  /** The step at this place, once it is there. None: the plan ends before it, or nothing came in `ms`. */
  async at(index: number, ms: number): Promise<PlanStep | undefined> {
    const end = Date.now() + ms;
    while (index >= this.steps.length && this.open && Date.now() < end) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, end - Date.now());
        this.wake.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return this.steps[index];
  }
}

/**
 * What a step leaves behind for the next: its answer and the tab the agent is on now (null: it closed it). `whole`: the
 * answer is all of the page as it is. `absent`: nothing there has that name, while others of its series do. `stuck`: it
 * was done, and what it was done to stays as it was.
 */
export type StepResult = {
  answer: BrowserAnswer;
  tab?: string | null;
  whole?: boolean;
  absent?: boolean;
  stuck?: boolean;
};
/** Where a step stands in its plan. */
export interface StepPlace {
  index: number;
  /** The `BrowserHold` a person approved, in place of the step. */
  resume?: string;
  /** What the step after this one names, which may be in what this one opens. Nothing: it names nothing, or none is here yet. */
  after?: string;
  /** The same, once that step came or there is none. */
  coming(): Promise<string | undefined>;
  /** Those that wait behind it, and whether more may come. */
  behind: number;
  open: boolean;
  /** The step before it was a click of its own series: done, or on one that wasn't there. */
  row?: "done" | "absent";
}
export interface PlanDriver {
  step(step: PlanStep, tab: string | undefined, place: StepPlace): Promise<StepResult>;
  /** The page as it is after what the plan did, in at most `room` characters. `going`: with steps still being done. */
  look(tab: string, room: number, going?: boolean): Promise<BrowserAnswer>;
  /** Milliseconds this plan still has. */
  left(): number;
  /** Settles once what its agent wrote before this plan is done, with how that ended. */
  ready?(): Promise<BrowserAnswer | undefined>;
  /**
   * What is still to be done from this step on, in words, once nothing can get in its way. Else the step its agent has
   * to see done first. Asked while the steps go on.
   */
  ahead?(from: number, tab: string): Promise<string | number>;
  /** What the page says is wrong since its agent was answered that way. None: nothing. */
  wrong?(tab: string): Promise<string | undefined>;
}
/** An agent writes a line in a fraction of this. */
const NEXT_MS = 800;
const OVERTIME = "Out of time. Send the steps that are left.";
/** What does nothing to a page. */
export const LOOKS = new Set<BrowserAction>([
  ...(["tabs", "read", "screenshot", "wait", "say", "focus", "scroll", "close"] as const),
  // It sounds, and leaves the page as it was.
  "play",
]);
const STEP_TEXT = 6_000;
const DID = /^([^“\n]*“)([^”]*)(”[^\n]*)$/;
/** The numbers of a name, that a script can count in braces. */
const COUNTED = /(?<!\d)(0|[1-9]\d{0,3})(?!\d)/;
/** What the names of a series have in common, whatever each one counts: `A3, step 9` is of the same as `C4, step 17`. */
export const seriesOf = (name: unknown): string | undefined =>
  typeof name === "string" && /\d/.test(name)
    ? name
        .trim()
        .toLowerCase()
        .replace(/\S*\d\S*/g, "#")
    : undefined;

/** `1,2,3,5` as `1-3,5`, and `2,4,6,8` as `2-8/2`. */
export function ranges(numbers: number[]): string {
  const all: string[] = [];
  for (let from = 0; from < numbers.length; from++) {
    const step = (numbers[from + 1] ?? 0) - (numbers[from] ?? 0);
    let to = from;
    while (step > 0 && (numbers[to + 1] ?? 0) - (numbers[to] ?? 0) === step) to++;
    const run = to - from >= (step > 1 ? 3 : 2);
    all.push(run ? `${numbers[from]}-${numbers[to]}${step > 1 ? `/${step}` : ""}` : `${numbers[from]}`);
    if (run) from = to;
  }
  return all.join(",");
}
/** Names in a row that differ in one number, as a script writes them: `Kick, step {1,5-8}` or `{1-3},5`. */
function folded(names: string[]): string[] {
  /** `parts`: what is between the numbers of the name, and at every second place a number. `at`: the one that differs. */
  const all: { parts: string[]; at?: number; numbers: number[] }[] = [];
  for (const name of names) {
    const parts = name.split(COUNTED);
    const last = all.at(-1);
    const differs = parts.flatMap((part, i) => (part === last?.parts[i] ? [] : i));
    const [at = 0] = differs;
    const n = Number(parts[at]);
    // The same one again is another step, not a longer run.
    const goesOn = differs.length === 1 && at % 2 && parts.length === last?.parts.length && (last.at ?? at) === at;
    if (goesOn && !last.numbers.includes(n)) {
      last.numbers = [...(last.at === undefined ? [Number(last.parts[at])] : last.numbers), n];
      last.at = at;
    } else all.push({ parts, numbers: [] });
  }
  return all.map(({ parts, at, numbers }) =>
    parts.map((part, i) => (i === at ? `{${ranges(numbers)}}` : part)).join(""),
  );
}
/** Of a long text its beginning says which it is. */
const LONG = 160;
const inLine = (text: unknown) => {
  const line = `${text}`.replaceAll("\n", "\\n");
  return line.length > LONG ? `${line.slice(0, LONG)}…` : line;
};
/** Those a script has another word for. */
const WRITTEN: Partial<Record<BrowserAction, string>> = { double_click: "double", mark: "select text" };
/** Steps as their agent writes them, a row of them as one line. */
export function scriptLines(steps: PlanStep[]): string[] {
  const all: { verb: string; rest: string; names: string[] }[] = [];
  for (const { action, on, in: among, ref, text, key, url, to, tempo, stop } of steps) {
    if (action === "play") {
      all.push({ verb: stop ? "stop playing" : text ? `play ${inLine(text)}` : `tempo ${tempo}`, rest: "", names: [] });
      continue;
    }
    const words = QUOTES.has(action) ? `"${on}"` : on;
    const name = typeof words === "string" ? words : typeof ref === "string" ? ref : "";
    const press = typeof key === "string" ? `press ${key}` : "";
    const verb = press ? `${press}${name && " @"}` : (WRITTEN[action] ?? action);
    const end = action === "drag" ? ` to ${to}` : QUOTES.has(action) && to ? ` to "${to}"` : "";
    const value = ["set", "add", "replace"].includes(action) ? ` = ${inLine(text)}` : "";
    const where = among ? ` @ ${among}` : "";
    const rest = `${QUOTES.has(action) ? end + where : where + end}${value}`;
    const last = all.at(-1);
    if (action === "say" || !name) all.push({ verb: [verb, text ?? url ?? ""].join(" ").trim(), rest: "", names: [] });
    else if (last?.names.length && last.verb === verb && last.rest === rest) last.names.push(name);
    else all.push({ verb, rest, names: [name] });
  }
  return all.flatMap(({ verb, rest, names }) =>
    names.length ? folded(names).map((name) => `${verb} ${name}${rest}`) : [verb],
  );
}
/** What was done in few words: the same said of several controls in a row reads as one line. */
export function inFewWords(done: string[]): string[] {
  const all: { did?: string; names: string[]; text: string }[] = [];
  for (const text of done) {
    const [, before, name = "", after] = DID.exec(text) ?? [];
    const did = before && `${before}{}${after}`;
    const last = all.at(-1);
    if (did && last?.did === did) last.names.push(name);
    else all.push({ did, names: [name], text });
  }
  return all.map(({ did, names, text }) => (did ? did.replace("{}", () => folded(names).join("”, “")) : text));
}

/** How long after the last look at a wait the next one comes: more and more, as whoever is waited for takes longer. */
const LOOKS_MS = { first: 250, last: 800 };
/**
 * Asks how a wait for colleagues (`PlanStep.team`) stands, until it is over or was for as long as it may be (`most`).
 * Each time in a request of its own: to a server on HTTP/1.1 a browser opens six in all, and agents that each kept one
 * while they waited left none to whoever they waited for. `news`: what is known here of those waited for. Once that
 * changes, it asks at once.
 */
export async function untilOver<T extends { over: boolean; most: number }>(
  look: () => Promise<T>,
  active: () => boolean,
  news = () => "",
) {
  const from = Date.now();
  while (true) {
    const known = news();
    const seen = await look();
    const [now, waited] = [Date.now(), Date.now() - from];
    if (seen.over || !active() || waited >= seen.most) return seen;
    const next = now + Math.min(LOOKS_MS.first + waited / 10, LOOKS_MS.last);
    while (Date.now() < next && active() && news() === known) await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * With fewer steps left than this, the answer that comes once they are done is as soon. What opens a turn (`opens`) is
 * answered with one left: the agent hasn't begun to think before it has the page.
 */
const MANY_LEFT = 3;
/** How often it is looked at whether the steps got past the one that has to be seen first. */
const AHEAD_MS = 40;
const SETS = new Set<BrowserAction>(["click", "set", "add", "say"]);
/**
 * Not one that can only set what is in the tab the plan is on. Of the others the page tells. What comes after a
 * colleague's work is done to a page nobody has seen yet.
 */
const hasToBeSeen = ({ action, risk, tab, team }: PlanStep, on?: string) =>
  Array.isArray(team) || (!team && (!SETS.has(action) || !!risk || (!!tab && tab !== on)));

/** Turns a switch on or off. A setting may change what the page is made of. */
const turns = ({ action, text }: PlanStep) => action === "set" && (text === "on" || text === "off");

/**
 * Runs a plan's steps in order. It stops at the first that fails or that a person must decide, says what was done, and
 * ends with the page after a change, so the agent never spends a turn asking for it. A click on one of a series that
 * the page doesn't have is left out, and the ones beside it are done: nothing after them counts on it.
 *
 * `tell`: answers the agent before that, once its script is whole and nothing can get in the way of what is left of it
 * (`BrowserAnswer.going`). A hand takes as long over thirty steps as a model over its next call: one waits for the
 * other no more, and what this returns then is only how the rest ended.
 */
export async function runSteps(
  driver: PlanDriver,
  plan: BrowserPlan,
  feed = new PlanFeed(plan.steps, plan.open),
  tell?: (answer: BrowserAnswer) => void,
): Promise<BrowserAnswer> {
  let done: string[] = [];
  /** What came to nothing: said by the plan before, and this one's names that weren't there. */
  let lost: string[] = [];
  let absent: string[] = [];
  let stopped = "";
  let { tab } = plan;
  let image: string | undefined;
  let changed = false;
  let acted = false;
  let ok = true;
  let hold: BrowserHold | undefined;
  const doneOf = new Set<string>();
  let before: { series?: string; row?: StepPlace["row"] } = {};
  /** The step in hand, and whether there are more. */
  let at = -1;
  let over = false;
  let told: Promise<void> | undefined;
  const missed = () => [
    ...lost,
    ...(absent.length ? [`Not on the page, so nothing was done there: “${folded(absent).join("”, “")}”.`] : []),
  ];
  const pageNow = async (on: string, lines: string[], going?: boolean) => {
    const said = lines.join("\n").length;
    const page = await driver.look(on, DEVICE_LIMITS.text - Math.min(said, DEVICE_LIMITS.text / 2) - 2, going);
    return [...lines, ...(page.ok ? [page.text] : [])].join("\n").slice(0, DEVICE_LIMITS.text);
  };
  const early = async (answer: (answer: BrowserAnswer) => void) => {
    while (feed.open && !over) await feed.changed();
    /** The step that the page said has to be seen first. */
    let first = -1;
    while (!over && ok && driver.left() > 0) {
      const from = Math.max(0, at);
      const rest = feed.steps.slice(from);
      if (rest.length < (plan.opens ? 1 : MANY_LEFT) && !rest.some((step) => step.team)) return;
      const on = tab;
      const seen = (step: PlanStep) => hasToBeSeen(step, on) || (plan.opens && !turns(step));
      const plain = from > first && !rest.some(seen);
      const left = on && plain ? await driver.ahead?.(from, on) : undefined;
      if (typeof left === "number") first = left;
      else if (on && left !== undefined && !over && ok) {
        const lines = [...missed(), ...inFewWords(done), left].filter(Boolean);
        [done, lost, absent] = [[], [], []];
        told = pageNow(on, lines, true).then((text) => answer({ ok: true, text, going: true }));
        return told;
      }
      await new Promise((resolve) => setTimeout(resolve, AHEAD_MS));
    }
  };
  if (tell && driver.ahead && !plan.resume) early(tell).catch(() => {});
  const earlier = await driver.ready?.();
  if (earlier?.ok && earlier.text) lost.push(earlier.text);
  if (earlier?.ok === false) {
    over = true;
    await told?.catch(() => {});
    return { ok: false, text: `${earlier.text}\nNothing of what you wrote after that was done.` };
  }
  // What a person approved comes before the first step.
  for (let index = plan.resume ? -1 : 0; ok; index++) {
    const step: PlanStep | undefined = index < 0 ? { action: "click" } : await feed.at(index, driver.left());
    if (!step) {
      // Its agent was still writing when the time was up: what comes after this runs no more.
      if (feed.open) [ok, stopped] = [false, OVERTIME];
      break;
    }
    at = index;
    const behind = feed.steps.length - index - 1;
    const coming = async () => (await feed.at(index + 1, Math.min(NEXT_MS, driver.left())))?.on;
    const series = step.action === "click" && !step.risk ? seriesOf(step.on) : undefined;
    const row = series && series === before.series ? before.row : undefined;
    const place = { index, after: feed.steps[index + 1]?.on, coming, behind, open: feed.open, row };
    const result: StepResult =
      driver.left() > 0
        ? await driver.step(step, tab, index < 0 ? { ...place, resume: plan.resume } : place)
        : { answer: { ok: false, text: OVERTIME } };
    const { answer, tab: next } = result;
    const named = typeof step.on === "string" ? ` “${step.on}”` : "";
    const whole = step.action === "tabs" || (step.action === "read" && !named && !("ref" in step));
    const read = answer.ok && (whole || result.whole === true);
    const text = read ? answer.text : answer.text.slice(0, STEP_TEXT);
    if (next !== undefined) tab = next ?? undefined;
    image = answer.image ?? image;
    ok = answer.ok;
    before = { series, row: ok ? "done" : "absent" };
    if (!ok && series && result.absent) {
      const next = await feed.at(index + 1, driver.left());
      const beside = next?.action === "click" && !next.risk && seriesOf(next.on) === series;
      ok = beside || (doneOf.has(series) && (!next || LOOKS.has(next.action)));
      if (ok) {
        absent.push(step.on ?? "");
        continue;
      }
    }
    if (ok) {
      if (series) doneOf.add(series);
      if (result.stuck) lost.push(text);
      else done.push(text);
      // While it waited, its colleagues changed the page.
      changed = read ? false : changed || !LOOKS.has(step.action) || !!step.team;
      acted ||= !LOOKS.has(step.action);
      continue;
    }
    hold = answer.hold && { ...answer.hold, step: index, ...(tab ? { tab } : {}) };
    if (hold) break;
    const rest = feed.steps.length - index - 1;
    const single = !feed.open && !plan.resume && feed.steps.length === 1;
    stopped = single ? text : `Stopped at ${step.action}${named}: ${text}`;
    if (feed.open) stopped += "\nThe steps after it didn't run.";
    else if (rest) stopped += `\n${rest} more ${rest === 1 ? "step" : "steps"} didn't run.`;
  }
  over = true;
  await told?.catch(() => {});
  const wrong = told && ok && tab ? await driver.wrong?.(tab) : undefined;
  if (wrong) [ok, stopped] = [false, wrong];
  // Told before, its agent knows what was to be done, and hears only of what came to nothing.
  const lines = [...missed(), ...(told && ok ? [] : inFewWords(done)), ...(stopped ? [stopped] : [])];
  // After a failure too: the page as it is is what the agent needs to go on. Who opened its turn reads it anew.
  const looks = tab && !hold && ((changed && !told) || !ok) && (ok || !plan.opens) && driver.left() > 0;
  return {
    ok,
    text: tab && looks ? await pageNow(tab, lines) : lines.join("\n").slice(0, DEVICE_LIMITS.text),
    ...(image && ok ? { image } : {}),
    ...(hold ? { hold } : {}),
    ...(acted && !ok ? { partly: true } : {}),
  };
}
