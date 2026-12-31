/**
 * Test fake — who sees and edits a team skill, what becomes of a change to it and its versions (ADR 0348), as
 * packages/engine/src/skill-access.ts and skill-changes.ts decide them. `evaluate` stands for the evaluation (it passes
 * unless a test says otherwise) and `put` brings a change someone else, or an agent, sent.
 */
import {
  ApiError,
  type SkillAccess,
  type SkillChange,
  type SkillChangeDetail,
  type SkillDetail,
  type SkillFileChange,
  type SkillLevel,
  type SkillPeople,
  type SkillText,
  type SkillVersion,
  type SkillViewer,
} from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import { clone, type MockContext, MockNotFoundError, mockId } from "./context";

type Check = NonNullable<SkillChange["check"]>;
/** How an evaluation ends: `ok` false goes back to its author, a finding or `unchecked` waits, null goes on. */
export type FakeEvaluation = Partial<Omit<Check, "at">> | null;

export interface FakeSkillChanges {
  /** What the evaluation says of each change sent; null: it is still being read. Passes with nothing to say. */
  evaluate: (change: SkillChange, after: SkillText) => FakeEvaluation;
  /** What an agent asked to read a change says; null: it is still reading. */
  opinion: (agentId: string, change: SkillChange) => { ok: boolean; why: string } | null;
  /** A change as the server holds it, from whoever `by` says, on the skill's text with `after` over it. */
  put(
    orgId: string,
    skillId: string,
    input: Partial<Omit<SkillChange, "mine" | "mayDecide">> & {
      after?: Partial<SkillText>;
      files?: SkillFileChange[];
      conflict?: boolean;
    },
  ): Promise<SkillChange>;
  /** Ends the evaluation of a change being read, with what `evaluate` says now. */
  settle(orgId: string, changeId: string): Promise<void>;
}

const nobody = (): SkillPeople => ({ userIds: [], roleIds: [] });
/** A team skill's levels when nobody chose any: everyone suggests, its agents as the workspace says. */
export const teamAccess = (over: Partial<SkillAccess> = {}): SkillAccess => ({
  everyone: "suggest",
  editors: nobody(),
  suggesters: nobody(),
  users: nobody(),
  agents: null,
  approverAgentId: null,
  approverRoleId: null,
  ...over,
});

interface Row {
  c: Omit<SkillChange, "mine" | "mayDecide">;
  before: SkillText;
  after: SkillText;
  files: SkillFileChange[];
  conflict: boolean;
}

/** Its author's to fix: the AI's reading, or an agent's test that went worse. */
const failed = (check: Check) => check.findings.some((f) => f.kind === "meaning" || f.kind === "test");
const OPEN: SkillChange["status"][] = ["checking", "returned", "waiting"];

export function createFakeSkillChanges(
  ctx: MockContext,
  log: (method: string, ...args: unknown[]) => void,
  store: (orgId: string) => Promise<SkillDetail[]>,
  /** A new text of a skill, in its history as whoever made it wrote it. */
  write: (
    orgId: string,
    s: SkillDetail,
    text: SkillText,
    by: SkillChange["by"],
    line: { kind: "edited" | "rewritten" | "restored" | "agent"; words: string | null; why?: string | null } & {
      fromVersion?: number | null;
      approvedByUserId?: string | null;
      approvedByAgentId?: string | null;
    },
  ) => Promise<void>,
  /** The texts a skill had, by version. */
  texts: (skillId: string) => Map<number, SkillText>,
) {
  const rows: Row[] = [];
  const fake: FakeSkillChanges = {
    evaluate: () => ({ ok: true }),
    opinion: () => ({ ok: true, why: "Ficou mais claro do que antes." }),
    put: async (orgId, skillId, input) => {
      const s = await find(orgId, skillId);
      const { after, files = [], conflict = false, ...c } = input;
      const before = { description: s.description, body: s.body };
      const row: Row = {
        c: { ...blank(s), check: { ok: true, by: "ai", findings: [], at: now() }, status: "waiting", ...c },
        before,
        after: { ...before, ...after },
        files,
        conflict,
      };
      rows.push(row);
      return view(row, s);
    },
    settle: async (orgId, changeId) => {
      const row = await rowOf(orgId, changeId);
      await settle(orgId, row, await find(orgId, row.c.skillId));
    },
  };
  const now = () => ctx.now().toISOString();
  const person = async () => (await ctx.lookup.me())?.user.id ?? "";
  const find = async (orgId: string, id: string) => {
    const s = (await store(orgId)).find((x) => x.id === id);
    if (!s) throw new MockNotFoundError("Skill não encontrada.");
    return s;
  };
  const blank = (s: SkillDetail): Row["c"] => ({
    id: mockId("skillchange"),
    skillId: s.id,
    number: rows.filter((r) => r.c.skillId === s.id).length + 1,
    kind: "edit",
    status: "checking",
    hold: null,
    by: null,
    viaAgentId: null,
    words: null,
    check: null,
    baseVersion: s.version,
    fromVersion: null,
    appliedVersion: null,
    opinions: [],
    decidedByUserId: null,
    decidedByAgentId: null,
    decidedAt: null,
    note: null,
    createdAt: now(),
  });

  /** What the person reading may do with a skill, by its levels. */
  const viewerOf = async (orgId: string, s: SkillDetail): Promise<SkillViewer | null> => {
    const me = await person();
    if (s.ownerUserId) return s.ownerUserId === me ? { level: "edit", manages: true, answers: true } : null;
    const org = (await ctx.lookup.me())?.organizations.find((o) => o.id === orgId);
    const admin = can(org, "manage_agents");
    const access = s.access ?? teamAccess();
    const roles = (await ctx.lookup.members(orgId)).find((m) => m.userId === me)?.roleIds ?? [];
    const named = (p: SkillPeople) => p.userIds.includes(me) || p.roleIds.some((r) => roles.includes(r));
    const answers = s.responsibleUserId ? s.responsibleUserId === me : admin;
    const level: SkillLevel | null =
      answers || access.everyone === "edit" || named(access.editors)
        ? "edit"
        : access.everyone === "suggest" || named(access.suggesters) || admin
          ? "suggest"
          : access.everyone === "use" || named(access.users)
            ? "use"
            : null;
    return level && { level, manages: answers || admin, answers };
  };
  const view = async (row: Row, s: SkillDetail): Promise<SkillChange> => {
    const me = await person();
    const mine = row.c.by?.type === "person" && row.c.by.id === me;
    const answers = (await viewerOf(orgOf.get(s.id) ?? "", s))?.answers ?? false;
    return { ...clone(row.c), mine, mayDecide: answers && !mine && row.c.status === "waiting" };
  };
  /** The workspace of each skill read here, for whoever only has its change. */
  const orgOf = new Map<string, string>();
  const rowOf = async (orgId: string, changeId: string) => {
    const row = rows.find((r) => r.c.id === changeId);
    if (!row) throw new MockNotFoundError("Mudança não encontrada.");
    orgOf.set(row.c.skillId, orgId);
    return row;
  };
  const decided = () => new ApiError(409, "skill.change_decided", "This change was already decided");

  const apply = async (orgId: string, row: Row, s: SkillDetail, text: SkillText) => {
    await write(orgId, s, text, row.c.by, {
      kind:
        row.c.by?.type === "agent"
          ? "agent"
          : row.c.kind === "restore"
            ? "restored"
            : row.c.words
              ? "rewritten"
              : "edited",
      words: row.c.words,
      why: row.c.check?.why ?? null,
      fromVersion: row.c.fromVersion,
      approvedByUserId: row.c.decidedByUserId,
      approvedByAgentId: row.c.decidedByAgentId,
    });
    Object.assign(row.c, { status: "applied", appliedVersion: s.version, decidedAt: now() });
  };
  /** The evaluation, then what it leads to (`settleSkillChange`). */
  const settle = async (orgId: string, row: Row, s: SkillDetail) => {
    const said = fake.evaluate(clone({ ...row.c, mine: true, mayDecide: false }), row.after);
    if (!said) return;
    const check: Check = { ok: true, by: "ai", findings: [], ...said, at: now() };
    row.c.check = check;
    if (failed(check)) return void Object.assign(row.c, { status: "returned", decidedAt: now() });
    const suggested = row.c.hold === "suggested";
    const wait = (hold: SkillChange["hold"]) => void Object.assign(row.c, { status: "waiting", hold });
    if (check.findings.length > 0) return wait("found");
    if (check.unchecked) return wait("unchecked");
    const approver = suggested ? s.access?.approverAgentId : null;
    if (approver) {
      const read = fake.opinion(approver, clone({ ...row.c, mine: true, mayDecide: false }));
      row.c.opinions = [{ agentId: approver, askedByUserId: null, state: "done", ...read, at: now() }];
      if (!read?.ok) return wait("agent");
      row.c.decidedByAgentId = approver;
    } else if (suggested) return wait("suggested");
    await apply(orgId, row, s, row.after);
  };
  const submit = async (
    orgId: string,
    s: SkillDetail,
    text: SkillText,
    fields: Partial<Row["c"]>,
    level: SkillLevel,
  ) => {
    const me = await person();
    for (const r of rows)
      if (r.c.skillId === s.id && r.c.by?.id === me && OPEN.includes(r.c.status)) r.c.status = "replaced";
    const row: Row = {
      c: {
        ...blank(s),
        by: { type: "person", id: me },
        ...(level === "suggest" ? { hold: "suggested" } : {}),
        ...fields,
      },
      before: { description: s.description, body: s.body },
      after: text,
      files: [],
      conflict: false,
    };
    rows.push(row);
    orgOf.set(s.id, orgId);
    await settle(orgId, row, s);
    return view(row, s);
  };
  /** The changes of a skill the person has to do with, newest first, and the oldest that waits for them. */
  const openOf = async (orgId: string, s: SkillDetail) => {
    orgOf.set(s.id, orgId);
    const answers = (await viewerOf(orgId, s))?.answers;
    const all = await Promise.all(
      rows.filter((r) => r.c.skillId === s.id && OPEN.includes(r.c.status)).map((r) => view(r, s)),
    );
    // One that failed is between its author and the evaluation: nobody else hears of it.
    return all.filter((c) => c.mine || (answers && c.status === "waiting")).reverse();
  };

  const waiting = async (orgId: string, changeId: string) => {
    const row = await rowOf(orgId, changeId);
    if (row.c.status !== "waiting") throw decided();
    return { row, s: await find(orgId, row.c.skillId) };
  };
  return {
    fake,
    viewerOf,
    submit,
    openOf,
    /** An undo of what a change made: a person's yes asks them again, else it is done with. */
    undone: (skillId: string, version: number) => {
      const row = rows.find((r) => r.c.skillId === skillId && r.c.appliedVersion === version);
      if (!row) return;
      Object.assign(row.c, {
        status: row.c.decidedByUserId ? "waiting" : "undone",
        hold: row.c.hold ?? "suggested",
        appliedVersion: null,
        decidedByUserId: null,
      });
    },
    api: {
      setAccess: async (orgId: string, id: string, patch: Partial<SkillAccess> & { responsibleUserId?: string }) => {
        log("skills.setAccess", orgId, id, patch);
        const s = await find(orgId, id);
        const { responsibleUserId, ...access } = patch;
        const was = s.access ?? teamAccess();
        const before = s.responsibleUserId;
        s.access = { ...was, ...access };
        if (responsibleUserId && responsibleUserId !== before) {
          s.responsibleUserId = responsibleUserId;
          const editors = [...s.access.editors.userIds, ...(before ? [before] : [])];
          s.access.editors = {
            ...s.access.editors,
            userIds: [...new Set(editors)].filter((x) => x !== responsibleUserId),
          };
        }
        return clone(s);
      },
      version: async (orgId: string, id: string, version: number): Promise<SkillVersion> => {
        const s = await find(orgId, id);
        const kept = texts(id);
        const after = version === s.version ? { description: s.description, body: s.body } : kept.get(version);
        if (!after) throw new ApiError(404, "skill.version_gone", "This version is no longer kept");
        return clone({ version, before: kept.get(version - 1) ?? null, after, files: [] });
      },
      change: async (orgId: string, changeId: string): Promise<SkillChangeDetail> => {
        const row = await rowOf(orgId, changeId);
        const s = await find(orgId, row.c.skillId);
        const { before, after, files, conflict } = clone(row);
        return { ...(await view(row, s)), before, after, files, conflict };
      },
      approveChange: async (orgId: string, changeId: string, read: { version: number; text?: SkillText }) => {
        log("skills.approveChange", orgId, changeId, read);
        const { row, s } = await waiting(orgId, changeId);
        row.c.decidedByUserId = await person();
        await apply(orgId, row, s, read.text ?? row.after);
        return view(row, s);
      },
      refuseChange: async (orgId: string, changeId: string, note?: string) => {
        log("skills.refuseChange", orgId, changeId, ...(note ? [note] : []));
        const { row, s } = await waiting(orgId, changeId);
        Object.assign(row.c, {
          status: "refused",
          decidedByUserId: await person(),
          decidedAt: now(),
          note: note ?? null,
        });
        return view(row, s);
      },
      withdrawChange: async (orgId: string, changeId: string) => {
        log("skills.withdrawChange", orgId, changeId);
        const row = await rowOf(orgId, changeId);
        if (!OPEN.includes(row.c.status)) throw decided();
        Object.assign(row.c, { status: "withdrawn", decidedAt: now() });
        return view(row, await find(orgId, row.c.skillId));
      },
      reopenChange: async (orgId: string, changeId: string) => {
        log("skills.reopenChange", orgId, changeId);
        const row = await rowOf(orgId, changeId);
        if (row.c.status !== "refused" && row.c.status !== "withdrawn") throw decided();
        const back = row.c.check && failed(row.c.check);
        Object.assign(row.c, {
          status: back ? "returned" : "waiting",
          decidedByUserId: null,
          decidedAt: null,
          note: null,
        });
        return view(row, await find(orgId, row.c.skillId));
      },
      askOpinion: async (orgId: string, changeId: string, agentId: string) => {
        log("skills.askOpinion", orgId, changeId, agentId);
        const { row, s } = await waiting(orgId, changeId);
        const said = fake.opinion(agentId, await view(row, s));
        row.c.opinions = [
          ...row.c.opinions.filter((o) => o.agentId !== agentId),
          { agentId, askedByUserId: await person(), state: said ? "done" : "reading", ...said, at: now() },
        ];
        return view(row, s);
      },
    },
  };
}
