import type { TFunction } from "i18next";
import type {
  Skill,
  SkillAccess,
  SkillAccessPatch,
  SkillChange,
  SkillDetail,
  SkillEvent,
  SkillFinding,
  SkillLevel,
  SkillPeople,
  SkillTest,
  SkillVersion,
  SkillViewer,
} from "../api/types";
import { joinNames, relativeTime, upperFirst } from "./format";
import { agentGrammar } from "./grammar";

/*
 * A team skill's change, versions and access in words (ADR 0348), said the same on the web and the phone.
 */

/** What both apps call the ids a skill holds. */
export interface SkillNames {
  me: string;
  person: (userId: string) => string;
  agent: (agentId: string) => string;
  /** Null: a role that is gone. */
  role: (roleId: string) => string | null;
}

/** What the person reading it may do with a skill; an older server says nothing, so its rule then: who manages agents. */
export function skillViewer(
  s: Pick<Skill, "ownerUserId"> & { you?: SkillViewer | null },
  userId: string,
  managesAgents: boolean,
): SkillViewer {
  if (s.you) return s.you;
  const may = s.ownerUserId ? s.ownerUserId === userId : managesAgents;
  return { level: may ? "edit" : "use", manages: may, answers: may };
}

type By = SkillChange["by"];
const nameOf = (t: TFunction, by: By, names: SkillNames) =>
  by?.type === "agent" ? names.agent(by.id) : by ? names.person(by.id) : t("channel.unknownPerson");

/** Who decides what waits on it, as its author reads it: the agent or the role that approves, else the person. */
export function skillApprover(
  s: Pick<Skill, "responsibleUserId" | "access">,
  c: Pick<SkillChange, "hold">,
  names: SkillNames,
): string | null {
  const agent = s.access?.approverAgentId;
  if (agent && c.hold === "suggested") return names.agent(agent);
  const role = s.access?.approverRoleId;
  const team = role && names.role(role);
  if (team) return team;
  return s.responsibleUserId ? names.person(s.responsibleUserId) : null;
}

/** The card's first line: whose change it is and where it stands. */
export function skillChangeTitle(
  t: TFunction,
  s: Pick<Skill, "responsibleUserId" | "access">,
  c: SkillChange,
  names: SkillNames,
): string {
  if (!c.mine) {
    const name = nameOf(t, c.by, names);
    return c.fromVersion
      ? t("skills.change.titleBack", { name, version: c.fromVersion })
      : t("skills.change.title", { name });
  }
  if (c.status === "checking") return t("skills.change.mine.checking");
  if (c.status === "returned") return t("skills.change.mine.returned");
  const name = skillApprover(s, c, names);
  return name ? t("skills.change.mine.waiting", { name }) : t("skills.change.mine.waitingAny");
}

/** What it does, in its evaluation's one line, else in the words it was asked in; null when nobody said. */
export const skillChangeSays = (t: TFunction, c: Pick<SkillChange, "check" | "words" | "status">) =>
  (c.status !== "returned" && c.check?.why) || (c.words ? t("skills.one.quoted", { words: c.words }) : null);

/** One line of what was found about a change: by its evaluation, or by an agent that read it. */
export interface SkillReviewLine {
  id: string;
  /** Whose face leads it; without one, the evaluation's mark. */
  agentId?: string;
  /** `look`: for a person to see before deciding; `bad`: it failed; `busy`: still being read. */
  tone: "ok" | "look" | "bad" | "busy";
  title: string;
  text: string | null;
}

const findingText = (t: TFunction, f: SkillFinding) =>
  f.kind === "meaning" || f.kind === "test" ? null : t(`skills.change.finding.${f.kind}`, { value: f.value ?? "" });

const quoted = (t: TFunction, test: SkillTest) => t("skills.one.quoted", { words: test.ask });
const sentences = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" ") || null;

/** What its evaluation found and what each agent that read it says, for whoever wrote the change or decides it. */
export function skillReview(t: TFunction, c: SkillChange, names: SkillNames): SkillReviewLine[] {
  const lines: SkillReviewLine[] = [];
  const check = c.check;
  if (c.status === "checking")
    return [{ id: "check", tone: "busy", title: t("skills.change.checking"), text: t("skills.change.checkingText") }];
  if (c.status === "returned") {
    const broken = (check?.tests ?? []).filter((test) => !test.ok);
    if (broken.length === 0)
      lines.push({ id: "check", tone: "bad", title: t("skills.change.failed"), text: check?.why ?? null });
    broken.forEach((test, i) => {
      lines.push({
        id: `test:${i}`,
        agentId: test.agentId,
        tone: "bad",
        title: t("skills.change.testFailed", { name: names.agent(test.agentId) }),
        text: sentences([test.why, quoted(t, test)]),
      });
    });
    return lines;
  }
  if (check) {
    const found = check.findings.map((f) => findingText(t, f)).filter((x) => x !== null);
    const tests = check.tests ?? [];
    if (found.length > 0)
      lines.push({ id: "found", tone: "look", title: t("skills.change.found"), text: found.join(" ") });
    if (check.unchecked)
      lines.push({
        id: "check",
        tone: "look",
        title: t("skills.change.unchecked"),
        text: t("skills.change.uncheckedText"),
      });
    else if (found.length === 0)
      lines.push({
        id: "check",
        tone: "ok",
        title: t("skills.change.passed"),
        text:
          tests.length > 0
            ? t("skills.change.tested", {
                names: joinNames([...new Set(tests.map((x) => names.agent(x.agentId)))], t),
              })
            : t("skills.change.passedText"),
      });
  }
  if (c.hold === "outdated")
    lines.push({
      id: "outdated",
      tone: "look",
      title: t("skills.change.outdated"),
      text: t("skills.change.outdatedText"),
    });
  for (const o of c.opinions) {
    const g = agentGrammar(names.agent(o.agentId));
    lines.push({
      id: `agent:${o.agentId}`,
      agentId: o.agentId,
      tone: o.state === "reading" ? "busy" : o.state === "failed" ? "look" : o.ok ? "ok" : "look",
      title:
        o.state === "reading"
          ? t("skills.change.opinion.reading", g)
          : o.state === "failed"
            ? t("skills.change.opinion.failed", g)
            : o.ok
              ? t("skills.change.opinion.ok", g)
              : t(o.askedByUserId ? "skills.change.opinion.no" : "skills.change.opinion.left", g),
      text: o.state === "done" ? (o.why ?? null) : null,
    });
  }
  return lines;
}

/** Its tests one by one ("Ver os testes"): what was asked of which agent, and how it went with the change. */
export const skillTestLines = (
  t: TFunction,
  c: Pick<SkillChange, "check" | "status">,
): (SkillTest & { id: string })[] =>
  c.status === "returned"
    ? []
    : (c.check?.tests ?? []).map((test, i) => ({
        ...test,
        id: `${i}`,
        ask: quoted(t, test),
        why: test.why ?? t("skills.change.testOk"),
      }));

/** The agents to ask what they think: who uses the skill first, never the one that wrote it nor one already asked. */
export const skillReaders = <A extends { id: string }>(
  agents: readonly A[],
  s: Pick<Skill, "agentIds">,
  c: Pick<SkillChange, "by" | "opinions">,
): A[] => {
  const uses = new Set(s.agentIds ?? []);
  const asked = new Set(c.opinions.filter((o) => o.state !== "failed").map((o) => o.agentId));
  return agents
    .filter((a) => !asked.has(a.id) && !(c.by?.type === "agent" && c.by.id === a.id))
    .sort((a, b) => Number(uses.has(b.id)) - Number(uses.has(a.id)));
};

/** The changes on its page: the reader's own first (its author's view), then what waits for them, oldest first. */
export function openSkillChanges(s: Pick<SkillDetail, "open">) {
  const open = s.open ?? [];
  return {
    mine: open.find((c) => c.mine) ?? null,
    waiting: open.filter((c) => c.mayDecide).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  };
}

/** The skills with a change that waits for the reader, the one that waits the longest first. */
export const skillsToDecide = <S extends Pick<Skill, "nextToDecide">>(skills: readonly S[]) =>
  skills
    .flatMap((skill) => (skill.nextToDecide ? [{ skill, change: skill.nextToDecide }] : []))
    .sort((a, b) => a.change.createdAt.localeCompare(b.change.createdAt));

/**
 * What saving a text of a skill does for the reader, said where they write it: worth it at once, once its evaluation
 * passes, or once somebody approves. `theirs`: a change that waits for them, which saving lets in as they leave it.
 */
export function skillSavesText(
  t: TFunction,
  s: Pick<Skill, "agentIds" | "responsibleUserId" | "access">,
  you: Pick<SkillViewer, "level" | "answers">,
  names: SkillNames,
  theirs?: Pick<SkillChange, "by"> | null,
): string {
  if (theirs) return t("skills.change.savesTheirs", { name: nameOf(t, theirs.by, names) });
  if (you.answers) {
    const agents = joinNames((s.agentIds ?? []).map(names.agent), t);
    return agents ? t("skills.change.savesNow", { agents }) : t("skills.change.savesNobody");
  }
  if (you.level === "edit") return t("skills.change.savesChecked");
  const name = skillApprover(s, { hold: "suggested" }, names);
  return name ? t("skills.change.savesWaiting", { name }) : t("skills.change.savesWaitingAny");
}

// ── Versions ─────────────────────────────────────────────────────────────────

/** A line of "Versões": what changed the skill, the newest first. */
export interface SkillVersionRow {
  id: string;
  event: SkillEvent;
  /** Null: from before versions were kept, or a change taken back. */
  version: number | null;
  name: string;
  /** Its state or its day. */
  end: string;
  current: boolean;
  /** Its page can show what it changed. */
  readable: boolean;
}

/** What a line of its history says happened: "Júlia editou o texto", "Atualizada do link". */
export function skillEventText(t: TFunction, e: SkillEvent, names: SkillNames): string {
  const name = nameOf(t, e.by, names);
  if (e.fromVersion) return t("skills.one.event.back", { name, version: e.fromVersion });
  if (e.kind === "link") return t("skills.one.event.link");
  if (e.kind === "rewritten")
    return e.words
      ? t("skills.one.event.rewrittenWords", { name, words: e.words })
      : t("skills.one.event.rewritten", { name });
  return t(`skills.one.event.${e.kind}`, { name, ...(e.by?.type === "agent" ? agentGrammar(name) : {}) });
}

export function skillVersionRows(
  t: TFunction,
  lang: string,
  s: Pick<SkillDetail, "history" | "version">,
  names: SkillNames,
): SkillVersionRow[] {
  let marked = false;
  return (s.history ?? []).map((e) => {
    const version = e.version ?? null;
    const current = !marked && version === s.version && !e.undone;
    marked ||= current;
    return {
      id: e.id,
      event: e,
      version,
      name: version ? t("skills.versions.name", { version }) : skillEventText(t, e, names),
      end: current ? t("skills.versions.current") : e.undone ? t("skills.history.undone") : relativeTime(t, lang, e.at),
      current,
      readable: version !== null || (e.before !== null && e.after !== null && e.before !== e.after),
    };
  });
}

/**
 * What a version changed: its text and the one before it, as they are kept, else the two its line has. `before` null:
 * what came before is gone, so its text alone.
 */
export function skillVersionText(
  s: Pick<SkillDetail, "description" | "body">,
  e: Pick<SkillEvent, "before" | "after">,
  kept: Pick<SkillVersion, "before" | "after" | "files"> | null | undefined,
): Pick<SkillVersion, "before" | "after" | "files"> {
  const after = kept?.after ?? { description: s.description, body: e.after ?? s.body };
  const before = kept?.before ?? (e.before !== null ? { description: after.description, body: e.before } : null);
  return { before, after, files: kept?.files ?? [] };
}

/** The line under a change's title: when, then what it is for. The short part first, so no line starts with the dot. */
export const skillChangeLine = (
  t: TFunction,
  lang: string,
  c: SkillChange,
  says: string | null | undefined = skillChangeSays(t, c),
): string => [upperFirst(relativeTime(t, lang, c.createdAt)), says].filter(Boolean).join(" · ");

/** Whether the reader may take this version back: who answers for the skill, who made it and who let it in. */
export const mayUndoVersion = (
  e: Pick<SkillEvent, "undoable" | "by" | "approvedByUserId">,
  you: Pick<SkillViewer, "answers">,
  me: string,
) => e.undoable && (you.answers || (e.by?.type === "person" && e.by.id === me) || e.approvedByUserId === me);

/** What is known of a version past who did it: when, what it changed and who let it in. */
export function skillVersionFacts(t: TFunction, lang: string, e: SkillEvent, names: SkillNames): string {
  const approved = e.approvedByUserId
    ? names.person(e.approvedByUserId)
    : e.approvedByAgentId
      ? names.agent(e.approvedByAgentId)
      : null;
  return [relativeTime(t, lang, e.at), e.why, approved && t("skills.versions.approvedBy", { name: approved })]
    .filter(Boolean)
    .join(" · ");
}

/** The line under a version's name: what it did, when, and who let it in. */
export const skillVersionLine = (t: TFunction, lang: string, e: SkillEvent, names: SkillNames): string =>
  upperFirst(
    [e.why ? null : skillEventText(t, e, names), skillVersionFacts(t, lang, e, names)].filter(Boolean).join(" · "),
  );

// ── Access ───────────────────────────────────────────────────────────────────

/** Someone on a skill's lists. */
export interface SkillSubject {
  kind: "person" | "role";
  id: string;
}

const LISTS = [
  ["edit", "editors"],
  ["suggest", "suggesters"],
  ["use", "users"],
] as const satisfies readonly (readonly [SkillLevel, keyof SkillAccess])[];
const listOf = (p: SkillPeople, kind: SkillSubject["kind"]) => (kind === "person" ? p.userIds : p.roleIds);

/** The level a person or a role was given by name; undefined: they are on no list. */
export const skillLevelOf = (a: SkillAccess, s: SkillSubject): SkillLevel | undefined =>
  LISTS.find(([, list]) => listOf(a[list], s.kind).includes(s.id))?.[0];

/** The lists with someone at a level, off the others; null takes them out. */
export function withSkillLevel(a: SkillAccess, s: SkillSubject, level: SkillLevel | null): SkillAccess {
  const next = { ...a };
  for (const [l, list] of LISTS) {
    const key = s.kind === "person" ? "userIds" : "roleIds";
    const rest = a[list][key].filter((id) => id !== s.id);
    next[list] = { ...a[list], [key]: l === level ? [...rest, s.id] : rest };
  }
  return next;
}

/**
 * The levels a person or a role may be given by name: seeing it is one of its own only while the skill isn't everyone's
 * to see. The higher level a person has, from anywhere, is theirs.
 */
export const skillLevelsFor = (a: Pick<SkillAccess, "everyone">): SkillLevel[] =>
  a.everyone === "none" ? ["edit", "suggest", "use"] : ["edit", "suggest"];

/** What someone gets as they are added: to see it while it is closed, else to edit it. */
export const firstSkillLevel = (a: Pick<SkillAccess, "everyone">): SkillLevel =>
  a.everyone === "none" ? "use" : "edit";

/** What the agents that have it do: as the skill says, else as the workspace's "Agentes melhoram as skills sozinhos". */
export const agentsSkillLevel = (a: Pick<SkillAccess, "agents">, agentsImprove: boolean | undefined): SkillLevel =>
  a.agents ?? (agentsImprove === false ? "use" : "edit");

/** Only what changed of its access, to save. */
export function skillAccessPatch(
  was: SkillAccess & { responsibleUserId?: string | null },
  now: SkillAccess & { responsibleUserId?: string | null },
): SkillAccessPatch {
  const { responsibleUserId, ...access } = now;
  const patch: SkillAccessPatch = {};
  for (const key of Object.keys(access) as (keyof SkillAccess)[])
    if (JSON.stringify(was[key]) !== JSON.stringify(access[key])) Object.assign(patch, { [key]: access[key] });
  if (responsibleUserId && responsibleUserId !== was.responsibleUserId) patch.responsibleUserId = responsibleUserId;
  return patch;
}

/** A line of "Acessos" on its page. `id`: the person's, the role's or the agent's. */
export interface SkillAccessRow {
  key: string;
  kind: "person" | "role" | "everyone" | "agent" | "managers";
  id?: string;
  name: string;
  level: string;
}

/** Who has access, in the order of the list "Acessos" opens: who answers for it, everyone, then who is named. */
export function skillAccessRows(
  t: TFunction,
  s: Pick<Skill, "ownerUserId" | "responsibleUserId" | "access">,
  names: SkillNames,
): SkillAccessRow[] {
  const person = (id: string, level: string): SkillAccessRow => ({
    key: `u:${id}`,
    kind: "person",
    id,
    name: id === names.me ? t("skills.access.you") : names.person(id),
    level,
  });
  if (s.ownerUserId) return [person(s.ownerUserId, t("skills.access.onlyYou"))];
  const a = s.access;
  const rows: SkillAccessRow[] = [
    s.responsibleUserId
      ? person(s.responsibleUserId, t("skills.access.level.owner"))
      : { key: "managers", kind: "managers", name: t("skills.access.managers"), level: t("skills.access.level.owner") },
  ];
  if (!a) return rows;
  if (a.approverAgentId)
    rows.push({
      key: `a:${a.approverAgentId}`,
      kind: "agent",
      id: a.approverAgentId,
      name: names.agent(a.approverAgentId),
      level: t("skills.access.level.approves"),
    });
  const approves = a.approverRoleId ? names.role(a.approverRoleId) : null;
  if (a.approverRoleId && approves)
    rows.push({
      key: `a:${a.approverRoleId}`,
      kind: "role",
      id: a.approverRoleId,
      name: approves,
      level: t("skills.access.level.approves"),
    });
  if (a.everyone !== "none")
    rows.push({
      key: "everyone",
      kind: "everyone",
      name: t("skills.access.everyone"),
      level: t(`skills.access.level.${a.everyone}`),
    });
  for (const [level, list] of LISTS) {
    const said = t(`skills.access.level.${level}`);
    for (const id of a[list].userIds) rows.push(person(id, said));
    for (const id of a[list].roleIds) {
      const name = names.role(id);
      if (name) rows.push({ key: `r:${id}`, kind: "role", id, name, level: said });
    }
  }
  return rows;
}

/** Who approves what waits, as "Quem aprova" picks it: the person responsible (null), a role or an agent. */
export type SkillApprover = { kind: "role" | "agent"; id: string } | null;

export const skillApproverOf = (a: SkillAccess): SkillApprover =>
  a.approverAgentId
    ? { kind: "agent", id: a.approverAgentId }
    : a.approverRoleId
      ? { kind: "role", id: a.approverRoleId }
      : null;

/** One approves: picking a role or an agent takes the place of the other. */
export const withSkillApprover = <A extends SkillAccess>(a: A, by: SkillApprover): A => ({
  ...a,
  approverAgentId: by?.kind === "agent" ? by.id : null,
  approverRoleId: by?.kind === "role" ? by.id : null,
});

/** What the skill's text changes between two texts of it, or null when only its files do. */
export const skillTextChanged = (a: { description: string; body: string }, b: { description: string; body: string }) =>
  a.body !== b.body || a.description !== b.description;

/** The words its list shows after a skill's name: where the reader's own change to it stands. */
export const myChangeText = (t: TFunction, s: Pick<Skill, "myChange">) =>
  s.myChange ? t(`skills.page.mine_${s.myChange}`) : null;
