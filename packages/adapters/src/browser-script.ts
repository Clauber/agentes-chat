import { BROWSER_RISKS, type BrowserRisk, DEVICE_ACTIONS, DEVICE_KEYS, LOOKS, type PlanStep } from "./browser-device";
import { isMusic, readBars, readTempo, type Tempo } from "./browser-music";

/**
 * What an agent writes to act in a person's browser (ADR 0341 §7): one action a line. Few words to write, and each line
 * stands by itself, so the browser starts on the first while the agent is still writing the others.
 */
export interface BrowserScript {
  /** The agent's piece of a request that several got: the words after `#` on the first line. */
  part?: string;
  /** The browser of a person who has several, by its id. */
  browser?: string;
  /** It asks which ones there are. */
  devices?: boolean;
  /** One the agent flagged with `risk` carries its reason, `why`. */
  steps: PlanStep[];
  /** The first line nobody can run. Those after it aren't read. */
  bad?: { line: string; why: string };
}

type Verb =
  | "set"
  | "add"
  | "replace"
  | "drag"
  | "press"
  | "wait"
  | "read"
  | "scroll"
  | "open"
  | "go"
  | "say"
  | "tab"
  | "browser"
  | "risk"
  | "play"
  | "tempo"
  | "stop"
  | Plain;
type Plain = "click" | "double_click" | "tabs" | "screenshot" | "focus" | "close";
/** What models call them too. A line that starts with none of these is a name to click. */
const VERBS: Record<string, Verb> = {
  click: "click",
  tap: "click",
  toggle: "click",
  double: "double_click",
  doubleclick: "double_click",
  double_click: "double_click",
  drag: "drag",
  set: "set",
  fill: "set",
  type: "set",
  select: "set",
  choose: "set",
  add: "add",
  append: "add",
  replace: "replace",
  press: "press",
  key: "press",
  wait: "wait",
  read: "read",
  scroll: "scroll",
  open: "open",
  go: "go",
  navigate: "go",
  say: "say",
  tab: "tab",
  tabs: "tabs",
  browser: "browser",
  screenshot: "screenshot",
  focus: "focus",
  close: "close",
  risk: "risk",
  play: "play",
  tempo: "tempo",
  stop: "stop",
};

const DEVICES = /^(devices|browsers|\{"action":"devices"\})$/i;
const REF = /^(e\d+)(?:\s+\S+\s+".*)?$/;
/**
 * Marks of our own in a line that was written over several, by characters no text has: where what stood between `"""`
 * begins and ends, and where a line of it ended.
 */
const [BLOCK, LINE, ENDS] = ["\uFDD0", "\uFDD1", "\uFDD2"];
/** Its line breaks as they were written: its own where it stands over several lines, `\n` where it stands on one. */
const broken = (text: string) => (text.includes(LINE) ? text.replaceAll(LINE, "\n") : text.replaceAll("\\n", "\n"));
/** With none of our marks, where it holds words and no text to be typed. */
const unmarked = (line: string) => line.replace(/[\uFDD0\uFDD2]/g, '"').replaceAll(LINE, " ");
/** Quotes that are part of words in quotes have a \ before them, as code writes them. */
const plainQuotes = (words: string) => words.replaceAll('\\"', '"');
const unquoted = (text: string) => {
  const inside = /^"((?:[^"\\]|\\.)*)"$/.exec(text)?.[1] ?? /^"([^"]*)"$/.exec(text)?.[1];
  return inside === undefined ? (/^“([^”]*)”$/.exec(text)?.[1] ?? text) : plainQuotes(inside);
};

/** `Mute @ Bass`: the control, and the words it stands by when several share the name. A handle stands alone. */
export function control(words: string): Pick<PlanStep, "on" | "in"> & { ref?: string } {
  const text = unmarked(words);
  const ref = REF.exec(text)?.[1];
  if (ref) return { ref };
  const at = text.lastIndexOf(" @ ");
  if (at <= 0) return { on: unquoted(text) };
  return { on: unquoted(text.slice(0, at).trim()), in: unquoted(text.slice(at + 3).trim()) };
}

export const SIDES = ["left", "right", "top", "bottom"] as const;
export type Side = (typeof SIDES)[number];
/** A place on the page: a control, one of its edges, or a pixel of the last screenshot from its top left. */
export type Spot = ReturnType<typeof control> & { side?: Side; at?: [x: number, y: number] };
/** Without a leading zero: “1,000” is a number, that a control can be called by. */
const POINT = /^\(?(0|[1-9]\d{0,3})\s*,\s*(0|[1-9]\d{0,3})\)?$/;
const EDGE = /^(?:the\s+)?(left|right|top|bottom)\s+edge\s+of\s+(.+)$/is;
/** `Intro`, `right edge of Intro @ Titles` or `231,630`: the last stands for a control only if one is called that. */
export function spotIn(text: string): Spot {
  const [, edge, of = text] = EDGE.exec(text) ?? [];
  const side = SIDES.find((s) => s === edge?.toLowerCase());
  const [, x, y] = POINT.exec(text) ?? [];
  return { ...control(of), ...(side ? { side } : {}), ...(x && y ? { at: [Number(x), Number(y)] } : {}) };
}

/** `select text "First words" to "last words"`, or just the words themselves. Without quotes “Text …” is a control. */
const PASSAGE = /^select\s+(?:the\s+)?text\s+(?:from\s+)?(["“].+["”])$/i;
const WORDS = /["“]([^"“”]+)["”]/g;
function passageIn(line: string): PlanStep | undefined {
  const [first, last = first] = [...(PASSAGE.exec(line)?.[1]?.matchAll(WORDS) ?? [])].map(([, words]) => words?.trim());
  return first && last ? { action: "mark", on: first, to: last } : undefined;
}

/**
 * A value as it is written. Between `"""` nothing of it stands for anything else. None: it has some of its own, so
 * where it ends can't be told.
 */
function valueIn(text: string): string | undefined {
  const said = text.trim();
  const block = /^\uFDD0([^\uFDD2]*)\uFDD2$/.exec(said)?.[1];
  if (block !== undefined) return block.replaceAll(LINE, "\n");
  if (said.startsWith(BLOCK) || (said.includes(BLOCK) && said.includes(LINE))) return;
  return broken(unquoted(said.replace(/[\uFDD0\uFDD2]/g, TRIPLE)));
}
const OWN_MARKS = `The text has """ of its own, so where it ends can't be told. Write ''' in their place.`;
/** The name and the value of `Name = value`. */
function pair(text: string, signs = [" = ", "=", ": ", " to "]): [name: string, value?: string] | undefined {
  // A sign between marks is the text's own.
  const outside = text.replace(/\uFDD0[^\uFDD2]*/g, (block) => BLOCK.repeat(block.length));
  const [sign] = signs.filter((s) => outside.includes(s));
  if (!sign) return;
  const at = outside.indexOf(sign);
  const name = text.slice(0, at).trim();
  return name ? [name, valueIn(text.slice(at + sign.length))] : undefined;
}

/** The quotes words may stand in, and what closes each. */
const CLOSES: Record<string, string> = { '"': '"', "“": "”", "`": "`", [BLOCK]: ENDS };
/** What follows the words to replace: `@` the text they are in, and `=` with the new ones. */
const PUT = /^(?:\s+@\s+([^=\s](?:[^=]*?[^=\s])?))?\s*(?:=|\bwith\b)(.*)$/is;
interface Put {
  from: string;
  to?: string;
  where?: string;
  value: string;
}
/**
 * `replace "OLD WORDS" = new ones`: these alone, or from the first of them `to` the last. They may have quotes of their
 * own: they end at the first one after which the line goes on as it should.
 */
function putIn(line: string): Put | undefined {
  const start = /^replace\s+(?:text\s+)?(?=["“`\uFDD0])/i.exec(line)?.[0].length;
  const last = [...line.matchAll(/=|\bwith\b/gi)].at(-1)?.index ?? 0;
  /** Those no last words end with. From further on there is no such end either, so each is looked for once. */
  const never = new Set<string>();
  const quoted = (begins: number, first: boolean): Put | undefined => {
    const mark = line[begins] ?? "";
    const close = CLOSES[mark];
    if (!close || never.has(mark)) return;
    for (let at = line.indexOf(close, begins + 2); at > 0 && at < last; at = line.indexOf(close, at + 1)) {
      if (mark === '"' && line[at - 1] === "\\") continue;
      const rest = line.slice(at + 1);
      const [, where, value] = PUT.exec(rest) ?? [];
      const to = first && value === undefined && /^\s+to\s+(?=["“`\uFDD0])/i.exec(rest)?.[0].length;
      const found = to ? quoted(at + 1 + to, false) : value === undefined ? undefined : { from: "", where, value };
      if (!found) continue;
      const words = line.slice(begins + 1, at);
      const from = mark === BLOCK ? words.replaceAll(LINE, "\n") : broken(mark === '"' ? plainQuotes(words) : words);
      return { ...found, from, ...(to ? { to: found.from } : {}) };
    }
    if (!first) never.add(mark);
  };
  return start === undefined ? undefined : quoted(start, true);
}
/** Longer than this, words are told by how they begin and how they end. */
const LONG = 120;
function replaceIn(line: string): PlanStep | string | undefined {
  const { from, to, where, value } = putIn(line) ?? {};
  if (!from || value === undefined) return;
  const [on, end] = from.length > LONG ? [from.slice(0, LONG), to ?? from.slice(-LONG)] : [from, to];
  const inTicks = /^replace\s+(?:text\s+)?`/i.test(line) && !value.trim().startsWith(BLOCK);
  const text = inTicks ? broken(value.trim().replace(/^`(.*)`$/s, "$1")) : valueIn(value);
  if (text === undefined) return OWN_MARKS;
  const place = where && unquoted(unmarked(where));
  return { action: "replace", on, ...(end ? { to: end } : {}), ...(place ? { in: place } : {}), text };
}

/** What only moves the caret: what is added goes at the end of a text, and what is replaced has its place, by itself. */
const CARET = /^press\s+(?:(?:ctrl|control|cmd|command|meta)\+)?(?:home|end)$/i;

/** `read page`, as models write it without being told to. */
const WHOLE =
  /^(?:(?:the|this|a|esta|la|el)\s+)?(?:whole\s+|entire\s+)?(?:page|tab|screen|all|everything|p[áa]gina|aba|tela|tudo)$/i;
const PIXELS: Record<string, number> = { "": 700, down: 700, up: -700 };
const KEYS = `A key is one of ${DEVICE_KEYS.join(", ")}.`;

/** Their lines hold a text to be typed, as it was written. */
const WRITES = new Set<Verb | undefined>(["set", "add", "replace"]);
/** The step a line stands for, or what is wrong with it. None: a pause, which the browser makes by itself. */
function stepOf(verb: Verb | undefined, rest: string, line: string): PlanStep | string | undefined {
  switch (verb) {
    case "set": {
      const passage = passageIn(unmarked(line));
      if (passage) return passage;
      const [name, value] = pair(rest) ?? [];
      // "Select clip beach.mp4" is a button's own name.
      if (name === undefined)
        return /^(set|fill|type)\b/i.test(line)
          ? "Write it as set Name = value."
          : { action: "click", ...control(line) };
      return value === undefined ? OWN_MARKS : { action: "set", ...control(name), text: value };
    }
    case "add": {
      // "Add item to cart" is a button's own name.
      const [name, value] = pair(rest, [" = ", "="]) ?? [];
      if (name && value === undefined) return OWN_MARKS;
      return name && value ? { action: "add", ...control(name), text: value } : { action: "click", ...control(line) };
    }
    case "replace":
      // "Replace media" is one too.
      if (!/["“`\uFDD0]/.test(rest)) return { action: "click", ...control(line) };
      return (
        replaceIn(line) ?? 'Write it as replace "OLD WORDS" = new words, or replace "FIRST WORDS" to "LAST WORDS" = ….'
      );
    case "press": {
      const [, said = "", where] = /^(\S+)(?:\s+(?:@|in|on)\s+(.+))?$/s.exec(rest) ?? [];
      const key = DEVICE_KEYS.find((k) => k.toLowerCase() === said.toLowerCase());
      if (!key) return KEYS;
      return { action: "press", key, ...(where ? control(where) : {}) };
    }
    case "wait":
      if (/^\d+([.,]\d+)?\s*(ms|s|sec|secs|seconds?|segundos?)?$/i.test(rest)) return;
      return rest ? { action: "wait", text: unquoted(rest).slice(0, 200) } : "Say the words to wait for.";
    case "read":
      return { action: "read", ...(rest && !WHOLE.test(rest) ? control(rest) : {}) };
    case "scroll": {
      const pixels = PIXELS[rest.toLowerCase()] ?? (/^[+-]?\d{1,4}$/.test(rest) ? Number(rest) : undefined);
      return pixels === undefined ? { action: "scroll", ...control(rest) } : { action: "scroll", pixels };
    }
    case "open":
    case "go":
      if (!/^https?:\/\/\S+$/i.test(rest)) return { action: "click", ...control(line) };
      return { action: verb === "go" ? "navigate" : "open", url: rest };
    case "say": {
      const at = rest.indexOf(" @ ");
      const [words, place] = at > 0 ? [rest.slice(0, at), rest.slice(at + 3).trim()] : [rest, ""];
      if (!words) return "Say something.";
      const there = place && place.length <= 120 ? control(place) : {};
      return { action: "say", text: unquoted(words.trim()).slice(0, 200), ...there };
    }
    case "click":
    case "double_click":
      return rest ? { action: verb, ...control(rest) } : "Name what to click.";
    case "drag": {
      // At the last of them: a name may hold the word.
      const to = [...rest.matchAll(/\s(?:to|onto|->|→)(?=\s)/gi)].at(-1);
      const from = rest.slice(0, to?.index).replace(/^from\s+(?=\S)/i, "");
      return to
        ? { action: "drag", ...control(from.trim()), to: rest.slice(to.index + to[0].length).trim() }
        : "Write it as drag FROM to TO, each a name, an edge as in right edge of NAME, or a point X,Y of a screenshot.";
    }
    case "play": {
      // "Play video", "Stop recording" and "Tempo" are controls' own names.
      if (!isMusic(rest)) return { action: "click", ...control(line) };
      const bars = readBars(rest);
      return typeof bars === "string" ? bars : { action: "play", text: rest };
    }
    case "stop":
      return /^playing$/i.test(rest) ? { action: "play", stop: true } : { action: "click", ...control(line) };
    case "tempo":
      return { action: "click", ...control(line) };
    default:
      // `Close` or `Focus mode` can be a control's name: with more after the word, it is.
      return verb && !rest ? { action: verb as PlanStep["action"] } : { action: "click", ...control(line) };
  }
}

/** A line that is a step already, as JSON: how a call in the tool's older form reads here (`scriptOf`). */
function jsonStep(line: string): PlanStep | undefined {
  if (!line.startsWith("{")) return;
  try {
    const { action: said, ...rest } = JSON.parse(line) as Record<string, unknown>;
    const action = DEVICE_ACTIONS.find((a) => a === said) ?? (typeof said === "string" ? VERBS[said] : undefined);
    return action ? { ...rest, action: action as PlanStep["action"] } : undefined;
  } catch {
    // A control's own name can start so.
  }
}
/** What a call of the form before scripts asks for (`steps`, or one `action`), as a script. */
export function scriptOf({ part, deviceId, tab, why, steps, ...one }: Record<string, unknown>): string {
  const all = (Array.isArray(steps) ? steps : [one]) as (PlanStep | null)[];
  const flagged = all.findIndex((step) => step?.risk);
  return [
    ...(typeof part === "string" ? [`# ${part.replaceAll("\n", " ")}`] : []),
    ...(typeof deviceId === "string" ? [`browser ${deviceId}`] : []),
    ...all.map((step, i) =>
      JSON.stringify({
        ...(typeof tab === "string" ? { tab } : {}),
        ...step,
        ...(i === flagged && why ? { why } : {}),
      }),
    ),
  ].join("\n");
}

/** Whether it has an odd number of quotes, or of backticks, none counted that is part of the words: one is open then. */
const isOpen = (text: string) => [/(?<!\\)"/g, /`/g].some((mark) => (text.match(mark)?.length ?? 0) % 2);
/** What opens a text that goes on below: quotes the value begins with, or a template in its code. Else it is a mark. */
const OPENS = /^["`]|[([{=,:+?>]\s*`[^`]*$/;
/** What a line writes. None: it writes nothing. */
const writes = (line: string) =>
  (putIn(line)?.value ?? /^(?:set|fill|type|add|append)\s[^=]*=(.*)$/i.exec(line)?.[1])?.trimStart();
/** How many lines are looked through for the end of quotes, in all. Each line stands alone after that. */
const JOINED = 1_000;
/**
 * The line with those after it that are still in quotes it opened, as words to replace and code are written: their
 * last one, too. None: it stands alone, or they are never closed.
 */
function goesOn(lines: string[], from: number, left: { lines: number }): { line: string; end: number } | undefined {
  let line = (lines[from] ?? "").trim();
  const value = writes(line);
  if (!isOpen(value ?? line) || !(value === undefined ? /^replace\s+(?:text\s+)?["`]/i : OPENS).test(value ?? line))
    return;
  for (let end = from + 1; end < lines.length; end++) {
    if (left.lines-- <= 0) return;
    line += `${LINE}${(lines[end] ?? "").trimEnd()}`;
    if (isOpen(line)) continue;
    const all = writes(line);
    if (all === undefined || isOpen(all)) continue;
    // Quotes of its own, as code has them, are part of it.
    const own = /^"(.*)"$/.exec(all)?.[1]?.replace(/(?<!\\)"/g, '\\"');
    return { line: own === undefined ? line : `${line.slice(0, line.length - all.length)}"${own}"`, end };
  }
  return { line, end: -1 };
}

const TRIPLE = '"""';
/** What stands between two of them. A quote right before the last ones is the text's own. */
const BETWEEN = /"""([\s\S]*?)"""(?!")/g;
/** The line with those after it, up to where the text it opened between `"""` ends: `end` -1 when it hasn't yet. */
function blockIn(lines: string[], from: number, open: boolean): { line: string; end: number } {
  const opens = (line = "") => line.replace(BETWEEN, "").includes(TRIPLE);
  let end = from;
  for (let more = opens(lines[end]); more && end < lines.length; ) more = opens(`${TRIPLE}\n${lines[++end] ?? ""}`);
  // Marks set in, with a line set in after them that is no step, are the text's own, as code has them around a comment.
  const isIn = (line = "") => line.search(/\S/) > (lines[from] ?? "").search(/\S/);
  if (end > from && lines[end]?.trim() === TRIPLE && isIn(lines[end])) {
    const next = lines[end + 1];
    if (next === undefined && open) end = lines.length;
    else if (isIn(next) && !COMMAND.test(next?.trim() ?? "")) end++;
  }
  const whole = end < lines.length;
  // The marks stand on lines of their own, or right beside the text.
  const block = (_: string, text: string) =>
    `${BLOCK}${text
      .replace(/^[ \t]*\n/, "")
      .replace(/\n[ \t]*$/, "")
      .replaceAll("\n", LINE)}${ENDS}`;
  const line = `${lines.slice(from, end + 1).join("\n")}${whole ? "" : `\n${TRIPLE}`}`.replace(BETWEEN, block);
  return { line: line.trim(), end: whole ? end : -1 };
}

/**
 * The lines of a script, one written over several (from `"""` to `"""`, or from `"` to `"`) as one, and which of the
 * text's own comes after each.
 */
function* written(text: string, open: boolean): Generator<{ line: string; next: number }> {
  const lines = text.split("\n");
  if (open) lines.pop();
  const left = { lines: JOINED };
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    const block = line.includes(TRIPLE) && !line.startsWith("#") ? blockIn(lines, i, open) : undefined;
    const more = block ?? goesOn(lines, i, left);
    if (more && more.end < 0 && open) return;
    // Never closed: a block is all the rest, and any other quote is a mark in its line.
    if (more && (block || more.end > 0)) {
      i = more.end < 0 ? lines.length : more.end;
      yield { line: more.line, next: i + 1 };
    } else yield { line, next: i + 1 };
  }
}

/** A script still being written, up to its last line that is whole: a text of several lines waits for its end. */
export function wholeLines(text: string): string {
  let to = 0;
  for (const { next } of written(text, true)) to = next;
  return text
    .split("\n", to)
    .map((line) => `${line}\n`)
    .join("");
}

/**
 * The steps a script stands for. `open`: more of it is still being written, so its last line may not be whole and is
 * left out. What a script's beginning stands for never changes as the rest comes.
 */
export function readScript(text: string, open = false): BrowserScript {
  const script: BrowserScript = { steps: [] };
  let tab: string | undefined;
  /** What a line before them says of the next step that does something, and that line. */
  let flag: { risk?: BrowserRisk; why?: string } = {};
  let flagged = "";
  let caret: string | undefined;
  /** How fast the lines after it are played. With none after it, it is for what is being played (`paced`). */
  let tempo: Tempo | undefined;
  let paced = true;
  let first = true;
  const add = (step: PlanStep) => {
    const does = !LOOKS.has(step.action) && step.action !== "mark";
    script.steps.push({ ...(tab ? { tab } : {}), ...(does && !step.risk ? flag : {}), ...step });
    if (does) flag = {};
  };
  for (const { line } of written(text, open)) {
    if (!line || line.startsWith("```") || line.startsWith("//")) continue;
    if (line.startsWith("#")) {
      if (first) script.part = line.replace(/^#+\s*/, "").slice(0, 200) || undefined;
      first = false;
      continue;
    }
    first = false;
    if (DEVICES.test(line)) {
      script.devices = true;
      continue;
    }
    const said = jsonStep(line);
    if (said) {
      add(said);
      continue;
    }
    // A list's own mark, as models put before lines.
    const marked = line.replace(/^(?:[-*•]|\d+[.)])\s+/, "");
    const verb = VERBS[/^[a-z_]+/i.exec(marked)?.[0].toLowerCase() ?? ""];
    const plain = WRITES.has(verb) ? marked : unmarked(marked);
    const rest = plain.replace(/^[a-z_]+\s*/i, "");
    if (verb === "tab" && rest) {
      // Handles look like `e0dd3371`. `tab Audio` names a control by its kind.
      if (/^[0-9a-f]{8}$/.test(rest)) {
        tab = rest;
        continue;
      }
    }
    if (verb === "browser" && rest) {
      script.browser = rest;
      continue;
    }
    if (verb === "risk") {
      const [, kind = "", why = ""] = /^(\w+)[:,]?\s*(.*)$/s.exec(rest) ?? [];
      const risk = BROWSER_RISKS.find((r) => r === kind.toLowerCase());
      if (!risk) return { ...script, bad: { line: plain, why: `A risk is one of ${BROWSER_RISKS.join(", ")}.` } };
      flag = { risk, ...(why ? { why } : {}) };
      flagged = plain;
      continue;
    }
    if (CARET.test(plain)) {
      caret = plain;
      continue;
    }
    const now = verb === "tempo" && readTempo(rest);
    if (now) {
      [tempo, paced] = [now, false];
      continue;
    }
    const step = stepOf(verb, rest.trim(), plain);
    if (typeof step === "string") return { ...script, bad: { line: unmarked(plain), why: step } };
    // A key after it is for where the caret would be.
    if (caret && step?.action === "press") return { ...script, bad: { line: caret, why: KEYS } };
    caret = undefined;
    const plays = step?.action === "play" && !step.stop;
    paced ||= plays;
    if (step) add({ ...step, ...(plays ? tempo : {}) });
  }
  if (!paced && !open) add({ action: "play", ...tempo });
  // Nothing after it does anything: what it is about was left out, or done before it.
  if (flag.risk && !open) script.bad = { line: flagged, why: "Write the action it is for after it, in the same call." };
  return script;
}

/** A line as the tool's own examples write it, its verb first and in small letters. A sentence begins with a capital. */
const COMMAND =
  /^(?:(?:click|double|drag|press|wait|read|say|focus|risk|tab|browser) \S|(?:set|add) \S.*=|(?:replace|select text) ["“`]|scroll -?\d|(?:open|go) https?:|tempo \d|play(?::| (?:\d|all:|[A-G][#b]?\d))|(?:read|screenshot|tabs|close|stop playing)$)/;
/**
 * Whether a message is a script and nothing else: lines for the browser that an agent wrote as its reply, where nobody
 * does them, with no words for a person.
 */
export function isScript(text: string): boolean {
  const lines = [...written(text, false)]
    .map(({ line }) => unmarked(line))
    .filter((line) => line && !/^(?:```|\/\/)/.test(line));
  const commands = lines[0]?.startsWith("#") ? lines.slice(1) : lines;
  const [only] = commands;
  return !!only && commands.every((line) => COMMAND.test(line)) && (lines.length > 1 || / = | @ /.test(only));
}

const wordsIn = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Whom words said begin with: “Bia: …”, “Bia, …”, “Bia e Nina: …”, “Todos: …”. */
const leadOf = (said: string) => wordsIn((/^[^:]{1,60}:/.exec(said) ?? /^[^,.!?]{1,40}[,.!?]/.exec(said) ?? [""])[0]);
/** Whether words said are for whoever has this name. */
export function saidTo(name: string, said: string): boolean {
  const [first] = wordsIn(name);
  return !!first && leadOf(said).includes(first);
}
/** “Time: 2:01” is no word to a team. */
const EVERYONE =
  /^(?:(?:hey|hi|ok|oi|gente|a|to) )?(?:all|everyone|everybody|team|todos|todas|todo mundo|pessoal|equipe|galera|gente|equipo|time)$/;
/** Whether they are for everybody at work there. */
export const saidToAll = (said: string): boolean =>
  EVERYONE.test(leadOf(said).join(" ")) && !/^time\s*(?:[:,]\s*)?\d/i.test(said);
