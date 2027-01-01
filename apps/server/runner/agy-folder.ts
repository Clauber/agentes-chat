import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  mkdirSync,
  opendirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { CODEX_MCP_SERVER } from "./mcp";
import { closedToRead, isInside, realFolder } from "./paths";

/**
 * Where an Antigravity turn starts (ADR 0143). The CLI takes settings of its own (hooks, MCP servers, plugins, subagents)
 * from the folder it starts in and from those above it. So it never starts in a person's folder: it starts in one of
 * ours, which holds the project's instructions as the runner read them, and works in its own folder by the rules and the
 * environment of the turn.
 */

/** The names the CLI has for its folder in a project. */
const PROJECT_FOLDERS = [".agents", ".agent", "_agents", "_agent"] as const;
const INSTRUCTIONS = ["AGENTS.md", "GEMINI.md"];
/** The CLI takes 24,000 bytes of each file, with its frontmatter, and 20,000 tokens of all, the last ones first. */
const FILE_BYTES = 23_000;
/** The start of a skill or a rule that says what it is for. */
const HEAD_BYTES = 4000;
/** How many files and names a turn reads of a project, and for how long: the runner has one thread. */
const LOOKS_MAX = 1000;
const LOOKS_MS = 1000;
const INCLUDE_HOPS = 5;
/** What the shell of its commands reads first (bash by `BASH_ENV`, zsh by `ZDOTDIR`). */
const SHELL_START = ".zshenv";

/** `dir` and every folder above it, up to `top` when it is one of them. */
const upFrom = (dir: string, top?: string): string[] =>
  dir === top || path.dirname(dir) === dir ? [dir] : [dir, ...upFrom(path.dirname(dir), top)];

/** Two more marks the CLI takes for a project's root, beside `.git`. */
const OTHER_MARKS = [".jj", ".repo"];

/** The project `dir` is in: its repository, unless that holds the person's whole home, else `dir`. */
function projectOf(dir: string): string {
  const stat = (...at: string[]) => statSync(path.join(...at), { throwIfNoEntry: false });
  const root = upFrom(dir).find(
    (at) =>
      stat(at, ".git")?.isFile() ||
      stat(at, ".git", "HEAD")?.isFile() ||
      OTHER_MARKS.some((mark) => stat(at, mark)?.isDirectory()),
  );
  return root && !isInside(root, realFolder(homedir())) ? root : dir;
}

/** A frontmatter's value, on its key's line or under it, in one line. */
function fieldOf(text: string, key: string): string {
  const front = /^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const value = new RegExp(`^${key}:[ \\t]*[>|]?-?[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, "m").exec(front)?.[1] ?? "";
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .slice(0, 300);
}

/** A list for the model within one file of the CLI's rules, and how many didn't fit. */
function listOf(title: string, lines: string[], cut: boolean): string {
  let bytes = Buffer.byteLength(title) + 200;
  const fitting = lines.filter((line) => {
    bytes += Buffer.byteLength(line) + 1;
    return bytes <= FILE_BYTES;
  });
  const rest = lines.length - fitting.length;
  const more = rest > 0 ? `${rest} more are in the same folders.` : cut ? "There are more in the same folders." : "";
  return [title, ...fitting, ...(more ? [more] : [])].join("\n");
}

/**
 * The project's instructions for a turn in `cwd`, a file of the CLI's rules each, those that count most last: every
 * AGENTS.md and GEMINI.md from the project's root down with the files they include, its rules that always count, and a
 * list of its skills and other rules, which the model reads where they are. Nothing whose real path is outside the
 * project, and no secret.
 */
export function agyInstructions(cwd: string): string[] {
  const here = realFolder(cwd);
  const root = projectOf(here);
  const until = performance.now() + LOOKS_MS;
  let looks = 0;
  const late = () => looks >= LOOKS_MAX || performance.now() > until;
  const seen = new Set<string>();
  /** Whether `file` is one not met yet, by its real path, and there is still time for it. */
  const fresh = (file: string): boolean => {
    if (late()) return false;
    const real = realFolder(file);
    return !seen.has(real) && Boolean(seen.add(real));
  };
  const read = (file: string, max = FILE_BYTES): string | null => {
    if (late()) return null;
    try {
      const real = realFolder(file);
      if (!isInside(root, real) || closedToRead(path.relative(root, real)) || !statSync(real).isFile()) return null;
      looks++;
      const fd = openSync(real, "r");
      try {
        const bytes = Buffer.alloc(max);
        return bytes.toString("utf8", 0, readSync(fd, bytes, 0, max, 0));
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
  };
  /** The plain files or folders right in `dir`, by a link too. */
  const namesIn = (dir: string, kind: "isFile" | "isDirectory"): string[] => {
    const names: string[] = [];
    try {
      if (!fresh(dir) || !isInside(root, realFolder(dir))) return [];
      const entries = opendirSync(dir);
      try {
        for (let entry = entries.readSync(); entry && !late(); entry = entries.readSync()) {
          looks++;
          const at = entry.isSymbolicLink() ? statSync(path.join(dir, entry.name), { throwIfNoEntry: false }) : entry;
          if (at?.[kind]()) names.push(entry.name);
        }
      } finally {
        entries.closeSync();
      }
    } catch {
      // None there, or none we may read.
    }
    return names.sort();
  };
  // As the CLI writes them, `@[name](path)`; each character read once however it is written.
  const expanded = (text: string, file: string, hops = INCLUDE_HOPS): string =>
    text.replace(/@\[[^[\]\n]*\]\(([^()\s]+)\)/g, (whole, to: string) => {
      const included = path.resolve(path.dirname(file), to);
      const inside = hops > 0 ? read(included) : null;
      return inside === null ? whole : expanded(inside, included, hops - 1);
    });
  /** The folders of skills or rules in `dir`, and those its own list of them (`skills.json`, `rules.json`) names. */
  const foldersOf = (dir: string, kind: "skills" | "rules"): string[] =>
    PROJECT_FOLDERS.flatMap((name) => {
      let listed: unknown = null;
      try {
        listed = JSON.parse(read(path.join(dir, name, `${kind}.json`)) ?? "null")?.entries;
      } catch {
        // Not a list we can read.
      }
      const paths = (Array.isArray(listed) ? listed.slice(0, 20) : []).map((entry) => entry?.path);
      return [
        path.join(dir, name, kind),
        ...paths.flatMap((to) => (typeof to === "string" ? [path.resolve(dir, to), path.resolve(root, to)] : [])),
      ];
    });

  // The nearest folder is read first and said last; everything that always counts is read before any list.
  const dirs = upFrom(here, root).map((dir) => ({ dir, said: [] as string[] }));
  const say = (said: string[], file: string, text: string | null) => {
    if (text?.trim()) said.push(`From ${file}:\n\n${expanded(text, file)}`);
  };
  for (const { dir, said } of dirs) {
    for (const name of INSTRUCTIONS) {
      for (const file of ["", ...PROJECT_FOLDERS].map((folder) => path.join(dir, folder, name))) {
        if (fresh(file)) say(said, file, read(file));
      }
    }
  }
  const rules: string[] = [];
  for (const { dir, said } of dirs) {
    for (const folder of foldersOf(dir, "rules")) {
      for (const file of namesIn(folder, "isFile").map((name) => path.join(folder, name))) {
        const text = /\.md$/i.test(file) && fresh(file) ? read(file) : null;
        const about = ["description", "globs"].map((key) => fieldOf(text ?? "", key)).filter(Boolean);
        if (text && fieldOf(text, "trigger") === "always_on") say(said, file, text);
        else if (text) rules.push(`- ${file}: ${about.join(", for ")}`);
      }
    }
  }
  const skills = new Map<string, string>();
  for (const { dir } of dirs) {
    for (const folder of foldersOf(dir, "skills")) {
      for (const own of namesIn(folder, "isDirectory")) {
        const file = path.join(folder, own, "SKILL.md");
        const text = fresh(file) ? read(file, HEAD_BYTES) : null;
        const name = fieldOf(text ?? "", "name") || own;
        if (text && !skills.has(name)) skills.set(name, `- ${name} (${file}): ${fieldOf(text, "description")}`);
      }
    }
  }
  const texts = dirs.reverse().flatMap(({ said }) => said);
  if (rules.length > 0) {
    texts.push(listOf("This project's other rules. Read one before you do what it is for:", rules, late()));
  }
  if (skills.size > 0) {
    const title = "This project's skills. If one may help with what you do, read its file first and follow it:";
    texts.push(listOf(title, [...skills.values()], late()));
  }
  // What wasn't included stays as text: from our folder the CLI would look for it beside the runner's own files.
  return texts.map((text) => {
    const kept = Buffer.from(text.replaceAll("@[", "@ ["));
    return kept.length <= FILE_BYTES
      ? kept.toString()
      : `${kept.toString("utf8", 0, FILE_BYTES).replace(/\n[^\n]*$/, "")}\n[…]`;
  });
}

const foldersIn = (home: string) => path.join(home, "brain", "antigravity-folders");
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** Opens `dir` and all in it to its owner's writing, or closes it. */
function setOpen(dir: string, open: boolean) {
  chmodSync(dir, open ? 0o700 : 0o500);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) setOpen(path.join(dir, entry.name), open);
    else if (entry.isFile()) chmodSync(path.join(dir, entry.name), open ? 0o600 : 0o400);
  }
}

/** Takes `dir` out of the way at once and removes it in its own time: a stopped turn's programs may still be in it. */
function putAway(dir: string) {
  const aside = `${dir}.${randomUUID().slice(0, 8)}`;
  renameSync(dir, aside);
  setOpen(aside, true);
  void rm(aside, { recursive: true, force: true }).catch(() => {});
}

/** Removes what turns of an earlier runner left. */
export function dropAgyFolders(home: string) {
  const brain = path.dirname(foldersIn(home));
  mkdirSync(brain, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(brain).filter((n) => n.startsWith(path.basename(foldersIn(home))))) {
    try {
      putAway(path.join(brain, name));
    } catch {
      // A program holds it (Windows): each turn clears its own.
    }
  }
}

/** Whose turn each folder is: the last to open it. */
const owners = new Map<string, symbol>();

/**
 * Makes the folder a session's turn starts in, for work in `cwd`, and returns its path and how to remove it. It has the
 * same path at every turn, as the CLI goes on with a conversation only where it began; a turn that follows a stopped one
 * takes the path over, and the stopped one then removes nothing.
 */
export function openAgyFolder(
  home: string,
  session: string,
  cwd: string,
  platform: NodeJS.Platform = process.platform,
): { folder: string; close: () => void } {
  const all = foldersIn(home);
  mkdirSync(all, { recursive: true, mode: 0o700 });
  const folder = path.join(realFolder(all), createHash("sha256").update(session).digest("hex").slice(0, 32));
  // Made whole and closed to writing under a name of its own, then put in its place.
  const made = `${folder}.${randomUUID().slice(0, 8)}`;
  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(made, file)), { recursive: true, mode: 0o700 });
    writeFileSync(path.join(made, file), text, { mode: 0o600 });
  };
  // A project of its own, by every mark the CLI knows of one: it looks no further up.
  put(".git/HEAD", "ref: refs/heads/main\n");
  for (const mark of [".git/objects", ".git/refs", ...OTHER_MARKS])
    mkdirSync(path.join(made, mark), { recursive: true });
  put(SHELL_START, `[ . -ef ${quoted(folder)} ] && cd ${quoted(realFolder(cwd))}\n`);
  // Where it works goes last, too: a long message can lose it, and a subagent reads no message of the turn.
  for (const [i, text] of [...agyInstructions(cwd), agyWorkNote(cwd, folder, platform)].entries()) {
    put(`.agents/rules/${String(i + 1).padStart(3, "0")}.md`, `---\ntrigger: always_on\n---\n${text}\n`);
  }
  setOpen(made, false);
  try {
    putAway(folder);
  } catch {
    // None yet, or a program holds it (Windows).
  }
  if (statSync(folder, { throwIfNoEntry: false })) {
    // Held: emptied, filled where it is and closed again, or the turn doesn't start.
    for (const dir of [folder, made]) setOpen(dir, true);
    for (const name of readdirSync(folder)) rmSync(path.join(folder, name), { recursive: true, force: true });
    for (const name of readdirSync(made)) renameSync(path.join(made, name), path.join(folder, name));
    setOpen(folder, false);
    rmSync(made, { recursive: true, force: true });
  } else renameSync(made, folder);
  const mine = Symbol();
  owners.set(folder, mine);
  const close = () => {
    if (owners.get(folder) !== mine) return;
    owners.delete(folder);
    try {
      putAway(folder);
    } catch {
      // A program holds it (Windows): the session's next turn empties it.
    }
  };
  return { folder, close };
}

/** Makes its commands begin in the folder it works in (`SHELL_START`); no such way on Windows. */
export const agyShellEnv = (folder: string) => ({ BASH_ENV: path.join(folder, SHELL_START), ZDOTDIR: folder });

/** A path as one of the CLI's rules; none for one it would read as a pattern. */
const rule = (does: string, dir: string) => (dir.includes("*") ? [] : [`${does}(${dir})`]);

/**
 * `--settings` of a turn that starts in `folder` and works in `cwd`: it reads its project and, in a `work` turn, writes
 * in `cwd` but for what the CLI keeps from a turn that starts there too, and never in `folder`, its commands included.
 */
export function agyWorkSettings(folder: string, cwd: string, profile: "work" | "plan"): string {
  const here = realFolder(cwd);
  const work = profile === "work";
  const allow = [
    `mcp(${CODEX_MCP_SERVER}/*)`,
    ...rule("read_file", projectOf(here)),
    ...(work ? rule("write_file", here) : []),
  ];
  const closed = [folder, ...(work ? [path.join(here, ".git"), path.join(here, ".vscode")] : [])];
  return JSON.stringify({ permissions: { allow, deny: closed.flatMap((dir) => rule("write_file", dir)) } });
}

/** What such a turn is told of where it works, `folder` the one it starts in. */
export function agyWorkNote(cwd: string, folder: string, platform: NodeJS.Platform = process.platform): string {
  const here = realFolder(cwd);
  return [
    `Your working folder is ${here}.`,
    platform === "win32"
      ? "Begin each command with `cd` to it, and name its files by their full path."
      : "Your terminal begins there; name its files by their full path.",
    `${folder} is the runner's own, your workspace only because the CLI starts there: nothing of yours goes in it.`,
    "A subagent works in the same folder, never in a copy of the repository (`inherit`, not `branch` or `share`).",
    ...(rule("write_file", here).length > 0
      ? []
      : [
          `Your own file tools end the turn in a folder of this name: read and write with \`run_code\` of ${CODEX_MCP_SERVER}.`,
        ]),
    ...(projectOf(here) === here
      ? []
      : [
          `Your own file tools only read the rest of its repository, and writing there ends the turn: change it with \`run_code\` of ${CODEX_MCP_SERVER}.`,
        ]),
  ].join(" ");
}
