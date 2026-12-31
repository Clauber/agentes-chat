import { normalizeAppearance } from "@agenteschat/tokens/look";
import type { ApiRule, BundleAgent, BundleNote, BundleTodo } from "../../api/types";
import {
  cleanUrl,
  cronTrigger,
  type Draft,
  ImportError,
  type ImportFile,
  jsonOf,
  type LeftOutKind,
  list,
  obj,
  sha256,
  slug,
  str,
  type Trigger,
} from "./shared";

/**
 * Our own bundle (`MigrationBundle` in packages/client/src/api/types.ts):
 * what our export writes, and what another product's agent writes when given
 * `EXPORT_PROMPT`. Read like any other source: nothing in it is trusted.
 */

const FORMAT = "agenteschat.bundle";
const NOTE_KINDS: BundleNote["kind"][] = ["fact", "preference", "decision", "note", "lesson"];
const TODO_KINDS: BundleTodo["kind"][] = ["connection", "app", "secret", "model", "file"];
const LEFT_OUT_KINDS = new Set<string>([
  "skill",
  "routine",
  "notes",
  "picture",
  "preset",
  "remote",
  "model",
  "connection",
  "plugin",
  "messaging",
  "task",
  "team",
  "owner",
  "role",
  "secret",
  "redacted",
  "file",
  "other",
]);

/**
 * For any agent product (Grok Bot, ChatGPT dots, Claude, Manus, Rakazo,
 * Viktor…): paste it there and bring back the file it writes, or the JSON it
 * replies with.
 */
export const EXPORT_PROMPT = `Please export everything I set up with you, so I can move it to agentes.chat (a workspace where people and AI agents work together).

Export all of my agents in this one file, not only the one I'm talking to now: every agent, bot or assistant in my account or workspace, each with its own instructions, skills and scheduled tasks. List them all first and read each one's setup with the tools you have, then write the file.

Write one JSON file named agentes-chat-export.json and give it to me to download. If you can't make files, reply with the JSON in a single \`\`\`json code block and nothing else.

Use exactly this shape:

{
  "format": "${FORMAT}",
  "version": 1,
  "source": { "app": "<your product, such as grok-bot, chatgpt-dots, claude, manus, rakazo or viktor>", "ref": "<a short id that stays the same if I export again>", "name": "<a name for this export>", "files": [] },
  "agents": [
    {
      "key": "<a short id: lowercase letters, digits and hyphens>",
      "name": "<the agent's name>",
      "handle": "<the same as key>",
      "role": "<its role or title, in one line>",
      "department": "<the name of the team or department it is in, or null>",
      "access": "<everyone, private, or a list of people's emails, as the rules say, or null>",
      "instructions": "<its full standing instructions or system prompt, word for word>",
      "model": "<the model it runs on, or null>",
      "appearance": {},
      "skills": ["<the key of each skill it uses>"]
    }
  ],
  "skills": [
    { "key": "<skill-name>", "markdown": "---\\nname: <skill-name>\\ndescription: <when to use it>\\n---\\n\\n<the whole skill, word for word>" }
  ],
  "channels": [
    { "key": "<id>", "name": "<group chat name>", "topic": "<its purpose or shared instructions>", "agents": [{ "key": "<agent key>", "autoReply": true }] }
  ],
  "routines": [
    { "key": "<id>", "name": "<name>", "agent": "<agent key>", "prompt": "<what it does, word for word>", "channel": null, "trigger": { "cron": "<minute hour day-of-month month day-of-week>", "timezone": "<IANA time zone, such as America/Sao_Paulo>" } }
  ],
  "notes": [
    { "key": "<id>", "agent": "<agent key, or null when it is about everyone>", "kind": "fact", "content": "<one thing you remember, as a short statement>" }
  ],
  "todo": [
    { "kind": "app", "label": "<an app or connector you use, such as Gmail, Slack or GitHub>", "agents": ["<agent key>"] }
  ],
  "leftOut": [
    { "kind": "routine", "label": "<anything that doesn't fit above, by its name, in a few words>" }
  ]
}

Rules:
- "agents" has one entry for every agent I have, and the same goes for every skill, scheduled task and group chat. An export with only you in it is wrong when I have other agents. If you are a single assistant, you are one agent.
- If you really can't read another agent's instructions from here, still list it with its name and role and "instructions": "". I will paste this request in that agent's own chat to fill it in.
- Use each agent's name, in lowercase with hyphens, as its "key", so the same agent gets the same key every time I export. When two agents have the same name, add each one's department to its key.
- "access" is who can use the agent today: "everyone" when my whole team can, "private" when only I can, else a list with the email of each person who can and nothing else, such as ["ana@example.com", "bia@example.com"]: only the addresses, no names, notes or exceptions. Write null when your product doesn't tell you. Never guess it.
- Copy instructions, skills and routine prompts exactly. Do not summarize or shorten them.
- A skill's "markdown" is its whole SKILL.md: the frontmatter with a lowercase, hyphenated name and a description, then the body.
- A task that runs once uses "trigger": { "at": "<ISO 8601 date and time with its offset>" }. A task that starts on an event (an email, a message, a webhook) goes in "leftOut" with kind "routine".
- A note's "kind" is one of fact, preference, decision, note or lesson. Write at most 50 notes per agent, about me, my work and my preferences, each one short.
- Never include API keys, tokens, passwords, cookies, private keys or any other secret, in any field. Write [removed] in their place.
- Use [] for anything you don't have. Write valid JSON only: no comments, no trailing commas.`;

const bundleOf = (files: ImportFile[]) => files.find((f) => jsonOf(f)?.format === FORMAT);

export const detect = (files: ImportFile[]) => bundleOf(files) !== undefined;

export function parse(files: ImportFile[], d: Draft) {
  const file = bundleOf(files);
  const b = file ? jsonOf(file) : null;
  if (!file || !b) throw new ImportError("unknown");
  if (b.version !== 1) throw new ImportError("newerVersion");
  d.used.add(file.name);
  const source = obj(b.source);
  d.name = str(source.name) || str(source.app);
  const app = slug(str(source.app));
  // Our export names the workspace. A reply's `ref` is a model's guess that changes from one export to the next, so
  // every reply from one app is one package: asking again updates what came before, it never makes it twice.
  const reply = app !== "agenteschat";
  d.ref = reply ? app || str(source.ref) : `${app}:${str(source.ref)}`;

  const skills = new Map<string, string>();
  for (const s of list(b.skills).map(obj)) {
    const key = d.skill(str(s.markdown), str(s.key));
    if (key) skills.set(str(s.key), key);
  }
  // A reply's keys are guesses too. An agent goes by its name (`replyKeys`), which stays when the model picks another
  // key; a routine by its agent and name and a note by what it says, so two exports never collide.
  const said = list(b.agents).map(obj);
  const keys = reply ? replyKeys(said) : said.map((a) => str(a.key));
  const refs = refsOf(said, keys);
  for (const [i, a] of said.entries()) {
    const key = keys[i] ?? "";
    const added = d.agent({
      key,
      ...(!reply && a.builtin === "right_hand" ? { builtin: "right_hand" as const } : {}),
      name: str(a.name),
      handle: str(a.handle) || (key.split("/")[0] ?? ""),
      role: str(a.role),
      department: str(a.department),
      access: accessOf(a.access),
      instructions: str(a.instructions),
      model: str(a.model) || undefined,
      appearance: normalizeAppearance(a.appearance),
      skills: list(a.skills).flatMap((k) => {
        const key = skills.get(str(k));
        return key ? [key] : [];
      }),
    });
    if (!added) d.left("other", str(a.name));
  }
  // What names an agent may use its key, its handle or its name; with a single agent, any name means it.
  const agentOf = (ref: unknown) => {
    const wanted = str(ref).replace(/^@/, "");
    const only = d.agents.length === 1 ? d.agents[0]?.key : undefined;
    const meant = refs.get(wanted.toLowerCase());
    // Two agents answer to it: never a third whose key is that word.
    if (meant === "" && keys.includes(wanted)) return "";
    return meant || (reply && only) || wanted;
  };
  for (const c of list(b.channels).map(obj)) {
    d.channel({
      key: str(c.key),
      name: str(c.name),
      topic: str(c.topic),
      agents: list(c.agents)
        .map(obj)
        .map((m) => ({ key: agentOf(m.key), autoReply: m.autoReply !== false })),
    });
  }
  for (const r of list(b.routines).map(obj)) {
    const agent = agentOf(r.agent);
    d.routine({
      key: reply && slug(str(r.name)) ? `${agent}/${slug(str(r.name))}` : str(r.key),
      name: str(r.name),
      agent,
      prompt: str(r.prompt),
      channel: str(r.channel) || null,
      trigger: trigger(obj(r.trigger)),
      paused: r.paused === true,
    });
  }
  for (const n of list(b.notes).map(obj)) {
    const kind = NOTE_KINDS.find((k) => k === n.kind) ?? "note";
    const title = str(n.title).trim();
    const agent = str(n.agent) ? agentOf(n.agent) : null;
    d.note({
      key: reply ? `${agent ?? "workspace"}/${sha256(str(n.content)).slice(0, 16)}` : str(n.key),
      agent,
      kind,
      ...(title ? { title } : {}),
      content: str(n.content),
    });
  }
  for (const t of list(b.todo).map(obj)) {
    const kind = TODO_KINDS.find((k) => k === t.kind) ?? "app";
    d.need(kind, str(t.label), list(t.agents).map(agentOf), cleanUrl(str(t.url)) || undefined);
  }
  for (const l of list(b.leftOut).map(obj)) {
    const kind = LEFT_OUT_KINDS.has(str(l.kind)) ? (str(l.kind) as LeftOutKind) : "other";
    d.left(kind, str(l.label), str(l.agent) ? agentOf(l.agent) : undefined);
  }
}

/**
 * A reply's agents by name. Agents of one name are told apart by their department, then by what they were told to do,
 * never by their order or the app's keys: those change from one export to the next, and would put one agent's
 * instructions in another that other people use.
 */
function replyKeys(agents: Record<string, unknown>[]): string[] {
  const short = (text: string) => sha256(text).slice(0, 16);
  let keys = agents.map((a) => slug(str(a.name)) || slug(str(a.handle)) || str(a.key));
  const split = (by: (i: number) => string | number) => {
    const twins = new Set(keys.filter((k, i) => keys.indexOf(k) !== i));
    keys = keys.map((k, i) => (twins.has(k) ? `${k}/${by(i)}` : k));
  };
  split((i) => short(str(agents[i]?.department).toLowerCase()));
  split((i) => short(str(agents[i]?.instructions)));
  split((i) => i + 1);
  return keys;
}

/** The agent each key, handle or name means, in that order; "" when it is two agents', so neither gets what is the other's. */
function refsOf(agents: Record<string, unknown>[], keys: string[]): Map<string, string> {
  const refs = new Map<string, string>();
  for (const field of ["key", "handle", "name"]) {
    const level = new Map<string, string>();
    for (const [i, a] of agents.entries()) {
      const ref = str(a[field]).replace(/^@/, "").toLowerCase();
      if (ref) level.set(ref, level.has(ref) ? "" : (keys[i] ?? ""));
    }
    for (const [ref, key] of level) if (!refs.has(ref)) refs.set(ref, key);
  }
  return refs;
}

const ADDRESS = /^[^\s<>,;"@]+@[^\s<>,;"@]+$/;

/** The addresses of a text that holds nothing else, `<…>` around one aside; null when anything else is said. */
function addressesIn(text: string): string[] | null {
  const parts = text
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((part) => part.replace(/^<(.*)>$/, "$1"));
  return parts.length > 0 && parts.every((part) => ADDRESS.test(part)) ? parts : null;
}

/**
 * Who could use an agent there: the word asked for, or people as addresses alone, in a text or a list (as text or
 * `{ email }`). Nothing said is unknown; anything else said is `private`: words around an address may be shutting that
 * person out, and an agent here from before must not take them for silence.
 */
function accessOf(said: unknown): BundleAgent["access"] {
  if (said === undefined || said === null || (typeof said === "string" && !said.trim())) return undefined;
  if (said === "everyone") return said;
  if (!Array.isArray(said)) return addressesIn(str(said)) ?? "private";
  const people: string[] = [];
  const words: string[] = [];
  for (const p of said) {
    const fields = obj(p);
    const alone = Object.keys(fields).every((field) => field === "email");
    const text = str(p) || Object.values(fields).map(str).filter(Boolean).join(" ");
    const found = addressesIn(text);
    if (found && alone) people.push(...found);
    // Whole when its words are an address too: `{ except: … }` must find nobody.
    else if (text) words.push(found ? JSON.stringify(p) : text);
    // Something said in a shape we don't read (`{ except: [ … ] }`): words too, not a blank.
    else if (p && typeof p === "object" && Object.keys(p).length > 0) words.push(JSON.stringify(p));
  }
  // One entry with anything else may be about the others ("everyone except", then an address): nobody of the list gets
  // in. What it says is kept, which finds nobody here, so the preview shows it.
  if (words.length > 0) return words;
  return people.length > 0 ? people : "private";
}

/** Only the three shapes we take; the server checks the rest (a rule is our `ApiRule`). */
function trigger(t: Record<string, unknown>): Trigger | null {
  if (typeof t.cron === "string") return cronTrigger(t.cron, str(t.timezone) || null);
  if (t.rule && typeof obj(t.rule).freq === "string") return { rule: obj(t.rule) as unknown as ApiRule };
  const at = Date.parse(str(t.at));
  return Number.isNaN(at) ? null : { at: new Date(at).toISOString() };
}
