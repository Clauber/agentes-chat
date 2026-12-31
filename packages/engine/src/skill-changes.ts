import type { BlobStoreResolver, PubSub } from "@agenteschat/adapters";
import { and, asc, type Database, desc, eq, inArray, isNotNull, isNull, lt, schema, sql } from "@agenteschat/db";
import { appLocale } from "@agenteschat/i18n/locale";
import { recordAgentActions } from "./agent-actions";
import { getAgent } from "./agents";
import { canTalkTo, speakerOf } from "./audience";
import { recordAudit } from "./audit";
import type { ContextDeps } from "./context/summaries";
import { ConflictError, ForbiddenError, NotFoundError, TooManyError, ValidationError } from "./errors";
import { publishAgentsChanged } from "./events";
import { cutText, cutTextEnd } from "./format";
import { notifySkillChange, reaskSkillChange, resolveSkillChange } from "./notification-producers";
import { can, getMembership, type Membership, requirePermission } from "./organizations";
import { BusyJobError, enqueue } from "./outbox";
import {
  decidesForSkill,
  onRightHand,
  personSkillLevel,
  rightHandSkills,
  type SkillLevel,
  seesSkill,
  waitsForAdmins,
  writesSkillNow,
} from "./skill-access";
import { assertNoSecretAdded, checkSkillChange, type SkillFileChange } from "./skill-check";
import { failedCheck, flaggedCheck, type SkillCheck } from "./skill-check-result";
import { queueSkillDescribe } from "./skill-library";
import { readChangeAsAgent } from "./skill-opinion";
import { skillTesters } from "./skill-tests";
import {
  assertSkillSize,
  classifyFile,
  editedByAgents,
  pinBlobs,
  planFiles,
  runsCode,
  type SkillFileInput,
  type SkillRow,
  skillFilesOf,
  skillFolderFiles,
  skillFor,
  storeFiles,
  validateSkill,
  visibleSkillText,
  writeSkillVersion,
} from "./skills";
import { mergeWikiText } from "./wiki-git-merge";

const { skills, skillFiles, skillChanges, skillVersions, agentRuns, agentSkills, agents, users } = schema;

/*
 * Changes to a team skill by someone who doesn't answer for it (ADR 0348 §3 and §4): evaluated first, and one that
 * fails goes back to who made it with why. One that passes is live, for who edits the skill, or let in by the agent
 * that approves it, or waits for the person responsible, who applies it, edited or not, or refuses it.
 */

export type SkillChangeRow = typeof skillChanges.$inferSelect;
type Status = SkillChangeRow["status"];
type Hold = NonNullable<SkillChangeRow["hold"]>;

export interface SkillChangeDeps {
  db: Database;
  blobs?: BlobStoreResolver;
  pubsub?: PubSub;
  context?: ContextDeps;
}

/** The job that evaluates a change whose save didn't wait for it to end. */
export const SKILL_CHECK_JOB = "skills.check";
/** The job that reads a change as an agent someone asked (`askSkillOpinion`). */
export const SKILL_OPINION_JOB = "skills.opinion";
/**
 * How long saving waits for the evaluation: past it, it answers that the change is being checked. A person's page shows
 * it go on; an agent waits longer, since it can fix in the same turn what comes back.
 */
const ANSWER_WITHIN_MS = { person: 2_500, agent: 40_000 };
/** When the job looks at a change its own save was evaluating (a server that stopped meanwhile). */
const TAKE_OVER_MS = 180_000;
/** How long a change waits for a plan busy with agents' turns before it goes on with no AI, and between tries. */
const PLAN_WAIT_MS = 300_000;
const PLAN_AGAIN_MS = 10_000;
/** How many changes of one skill wait at once. */
export const SKILL_CHANGES_WAITING = 20;
/** How much of a file's text a change shows (as a waiting update from its link, `PENDING_FILE_CHARS`). */
const SHOWN_CHARS = 64_000;
/** The changes of a skill decided last whose files are kept, for Undo. */
const FILES_KEPT = 5;

/** Still someone's to finish: being evaluated, back with its author to fix, or waiting for who decides. */
const OPEN: Status[] = ["checking", "returned", "waiting"];
/**
 * Whether a change that failed is with this person to fix. One an agent made, for itself or for them, came back to the
 * agent in its own turn, which fixes it there: it is nobody's page's.
 */
const isBackWith = (c: Pick<SkillChangeRow, "status" | "byUserId" | "byAgentId">, userId: string) =>
  c.status === "returned" && c.byUserId === userId && !c.byAgentId;

/** A change's files are the skill's under this version, below every real one. */
const heldVersion = (c: Pick<SkillChangeRow, "number">) => -c.number;

export interface SkillChangeInput {
  kind: "edit" | "rewrite" | "upload" | "restore" | "agent";
  /** The version it was made on. */
  baseVersion: number;
  description?: string;
  body?: string;
  metadata?: Record<string, unknown>;
  source?: schema.SkillChangeSource;
  /** Files changed or added (`patch`), or every file of the skill (`whole`). */
  files?: { mode: "patch" | "whole"; list: SkillFileInput[] };
  /** The version whose text and files it brings back. */
  fromVersion?: number;
  words?: string | null;
}

export interface SkillChangeAuthor {
  /** Whose change it is; null: an agent's own. */
  userId: string | null;
  agentId?: string | null;
  runId?: string | null;
  /** Edits: live once it passes. Suggests: it waits whatever the evaluation says. */
  level: Exclude<SkillLevel, "use">;
  /** The agent had read outside content before making it, or nobody typed the request behind it. */
  outside?: boolean;
  /** It had read outside content (the web, mail, a connected app). */
  readOutside?: boolean;
}

/** What a change's evaluation knows of the run that made it. */
type MadeAfter = Pick<SkillChangeAuthor, "outside" | "readOutside">;
const madeAfter = (a: MadeAfter) => ({
  ...(a.outside ? { outside: true } : {}),
  ...(a.readOutside ? { readOutside: true } : {}),
});

/** A change as people see it, with what the reader may do. */
export interface SkillChangeView {
  id: string;
  skillId: string;
  number: number;
  kind: SkillChangeInput["kind"];
  status: Status;
  hold: Hold | null;
  /** Who made it: the person, else the agent on its own. */
  by: { type: "person" | "agent"; id: string } | null;
  /** The agent that wrote it for the person. */
  viaAgentId: string | null;
  words: string | null;
  check: SkillCheck | null;
  baseVersion: number;
  fromVersion: number | null;
  appliedVersion: number | null;
  /** What the agents asked about it said. */
  opinions: schema.SkillOpinion[];
  decidedByUserId: string | null;
  /** The agent that let it in, where one approves. */
  decidedByAgentId: string | null;
  decidedAt: string | null;
  note: string | null;
  createdAt: string;
  mine: boolean;
  /** The reader applies or refuses it. */
  mayDecide: boolean;
}

export interface SkillChangeDetail extends SkillChangeView {
  before: { description: string; body: string };
  after: { description: string; body: string };
  files: SkillFileChange[];
  /** It and the skill changed the same lines since: whoever decides edits it before it goes in. */
  conflict: boolean;
}

/** Who reads a change, and whether the right hand has its skill on (`onRightHand`). */
interface ChangeViewer {
  userId: string;
  membership: Membership;
  rightHand: boolean;
}

/** Whether they decide on the skill: `decidesForSkill`, and only administrators where the right hand has it on. */
const decides = (s: SkillRow, v: ChangeViewer) =>
  v.rightHand ? can(v.membership, "administrator") : decidesForSkill(s, v.userId, v.membership);

/**
 * Who answers for the skill decides, their own change from before included, and so do the people of the role that
 * approves. With nobody responsible, who manages agents does. None but the person responsible, or an administrator on
 * one the right hand has on, decides what they made.
 */
const mayDecide = (c: SkillChangeRow, s: SkillRow, v: ChangeViewer) =>
  decides(s, v) && (v.rightHand || c.byUserId !== v.userId || s.responsibleUserId === v.userId);

export function skillChangeView(c: SkillChangeRow, s: SkillRow, viewer: ChangeViewer | null): SkillChangeView {
  const mine = !!viewer && c.byUserId === viewer.userId;
  // What each agent did and said is for who made the change and who decides it: others may not even see the agent.
  const inside = mine || (!!viewer && decides(s, viewer));
  const { tests, ...check } = c.check ?? {};
  return {
    id: c.id,
    skillId: c.skillId,
    number: c.number,
    kind: c.kind as SkillChangeInput["kind"],
    status: c.status,
    hold: c.status === "waiting" ? c.hold : null,
    by: c.byUserId ? { type: "person", id: c.byUserId } : c.byAgentId ? { type: "agent", id: c.byAgentId } : null,
    viaAgentId: c.byUserId ? c.byAgentId : null,
    words: c.words,
    check: c.check && inside ? c.check : c.check && (check as SkillCheck),
    baseVersion: c.baseVersion,
    fromVersion: c.fromVersion,
    appliedVersion: c.appliedVersion,
    opinions: inside ? c.opinions : [],
    decidedByUserId: c.decidedByUserId,
    decidedByAgentId: c.decidedByAgentId,
    decidedAt: c.decidedAt?.toISOString() ?? null,
    note: c.note,
    createdAt: c.createdAt.toISOString(),
    mine,
    mayDecide: !!viewer && c.status === "waiting" && mayDecide(c, s, viewer),
  };
}

const snapshotOf = (s: SkillRow) => ({
  version: s.version,
  body: s.body,
  description: s.description,
  metadata: s.metadata,
});

/** The text one of the skill's versions had: the one it has now, or one it replaced. Null: no longer kept. */
export async function skillTextAt(db: Database, s: SkillRow, version: number) {
  if (version === s.version) return snapshotOf(s);
  if (version < s.scopeVersion) return null;
  const [row] = await db
    .select()
    .from(skillVersions)
    .where(and(eq(skillVersions.skillId, s.id), eq(skillVersions.version, version)));
  return row ? { version, body: row.body, description: row.description, metadata: row.metadata } : null;
}

/** Text that shows, null when there is no such file, undefined when it can't be shown. */
const shown = (path: string, file: { data: Uint8Array } | undefined) => {
  if (!file) return null;
  const { mime, kind } = classifyFile(path);
  if (kind === "binary" && mime !== "image/svg+xml") return undefined;
  const text = new TextDecoder().decode(file.data);
  return text.length > SHOWN_CHARS || text.includes("\0") ? undefined : text;
};

/** The files a change would leave different from version `against` of the skill, with both texts. */
async function changedFiles(deps: SkillChangeDeps, s: SkillRow, c: SkillChangeRow, against = s.version) {
  if (c.files === "gone") return c.appliedVersion ? filesBetween(deps, s, c.appliedVersion - 1, c.appliedVersion) : [];
  if (c.files === "none" && c.kind !== "restore") return [];
  const after = c.kind === "restore" ? (c.fromVersion ?? against) : heldVersion(c);
  return filesBetween(deps, s, against, after, c.files === "patch");
}

/** The files that differ between two sets the skill keeps; `patch`: the second holds only the ones it writes. */
async function filesBetween(
  deps: SkillChangeDeps,
  s: Pick<SkillRow, "id" | "orgId">,
  against: number,
  after: number,
  patch = false,
): Promise<SkillFileChange[]> {
  if (!deps.blobs) return [];
  const rowsAt = (version: number) =>
    deps.db
      .select({ path: skillFiles.path, blobKey: skillFiles.blobKey, size: skillFiles.size })
      .from(skillFiles)
      .where(and(eq(skillFiles.skillId, s.id), eq(skillFiles.version, version)));
  const [was, now] = await Promise.all([rowsAt(against), rowsAt(after)]);
  const old = new Map(was.map((f) => [f.path, f]));
  const next = new Map(now.map((f) => [f.path, f]));
  const gone = patch ? [] : was.filter((f) => !next.has(f.path));
  // Versions share the bytes of the files they carry over: the same key is the same file, unread.
  const paths = [
    ...now.filter((f) => !f.blobKey || old.get(f.path)?.blobKey !== f.blobKey).map((f) => f.path),
    ...gone.map((f) => f.path),
  ];
  if (paths.length === 0) return [];
  const store = { db: deps.db, blobs: deps.blobs };
  const [olds, news] = await Promise.all([
    skillFolderFiles(store, { id: s.id, orgId: s.orgId, version: against }, paths),
    skillFolderFiles(store, { id: s.id, orgId: s.orgId, version: after }, paths),
  ]);
  const read = (files: typeof olds) => new Map(files.map((f) => [f.path, f]));
  const [a, b] = [read(olds), read(news)];
  return paths.sort().flatMap((path) => {
    const [x, y] = [a.get(path), b.get(path)];
    if (x && y && Buffer.compare(x.data, y.data) === 0) return [];
    // Listed but never kept, both before and now: nothing of it changed that could be told.
    if (!x && !y && old.get(path)?.size === next.get(path)?.size) return [];
    const [before, text] = [shown(path, x), shown(path, y)];
    const large = before === undefined || text === undefined || (!y && next.has(path)) || (!x && old.has(path));
    return [
      {
        path,
        before: large ? null : (before ?? null),
        after: large ? null : (text ?? null),
        large,
        runs: runsCode(path),
      },
    ];
  });
}

/** A three-way scalar: whichever side changed it, null when both did, differently. */
const mergeLine = (base: string, now: string, theirs: string) =>
  theirs === base || theirs === now ? now : now === base ? theirs : null;

/** Whether a change replaces the skill as a whole rather than some of it: it can't be joined to another one. */
const replacesAll = (c: SkillChangeRow) => c.files === "whole" || c.kind === "restore";

/**
 * The skill's text with the change in it, also when the skill moved on since: joined line by line. Null when both
 * changed the same lines, or the version it was made on is no longer kept.
 */
async function textWith(db: Database, s: SkillRow, c: SkillChangeRow) {
  if (c.baseVersion === s.version || replacesAll(c)) return { description: c.description, body: c.body };
  const base = await skillTextAt(db, s, c.baseVersion);
  if (!base) return null;
  const description = mergeLine(base.description, s.description, c.description);
  const body = mergeWikiText(base.body, s.body, c.body);
  return description === null || body === null ? null : { description, body };
}

/** Whether a file the change writes was written by someone else since the version it was made on. */
async function filesMoved(db: Database, s: SkillRow, c: SkillChangeRow) {
  if (c.files !== "patch" || c.baseVersion === s.version) return false;
  const rows = await db
    .select({ path: skillFiles.path, version: skillFiles.version, blobKey: skillFiles.blobKey })
    .from(skillFiles)
    .where(
      and(
        eq(skillFiles.skillId, s.id),
        inArray(skillFiles.version, [c.baseVersion, s.version]),
        sql`${skillFiles.path} in (select path from skill_files held where held.skill_id = ${s.id} and held.version = ${heldVersion(c)})`,
      ),
    );
  const at = (version: number) => new Map(rows.filter((r) => r.version === version).map((r) => [r.path, r.blobKey]));
  const [base, now] = [at(c.baseVersion), at(s.version)];
  return [...new Set(rows.map((r) => r.path))].some((path) => base.get(path) !== now.get(path));
}

async function loadChange(db: Database, orgId: string, changeId: string) {
  const [row] = await db
    .select({ change: skillChanges, skill: skills })
    .from(skillChanges)
    .innerJoin(skills, eq(skills.id, skillChanges.skillId))
    .where(and(eq(skillChanges.id, changeId), eq(skillChanges.orgId, orgId), isNull(skills.deletedAt)));
  if (!row) throw new NotFoundError("This change is no longer here");
  return row;
}

/** Who reads the evaluation: the person responsible, in their app's language (else who made the change). */
async function readerLocale(db: Database, s: SkillRow, c: SkillChangeRow) {
  const ids = [s.responsibleUserId, c.byUserId].filter((id): id is string => !!id);
  if (ids.length === 0) return "en" as const;
  const rows = await db.select({ id: users.id, locale: users.locale }).from(users).where(inArray(users.id, ids));
  return (
    appLocale(
      ids.map((id) => rows.find((r) => r.id === id)?.locale),
      true,
    ) ?? "en"
  );
}

/** The active agents that have it on: whose AI may read a change to it. */
const holdersOf = async (db: Database, s: SkillRow) =>
  (
    await db
      .select({ id: agents.id })
      .from(agentSkills)
      .innerJoin(agents, eq(agents.id, agentSkills.agentId))
      .where(
        and(
          eq(agentSkills.orgId, s.orgId),
          eq(agentSkills.skillId, s.id),
          eq(agentSkills.enabled, true),
          isNull(agents.archivedAt),
          isNull(agents.deletedAt),
        ),
      )
      .limit(3)
  ).map((a) => a.id);

/** What a change turns the skill from and into, as a model reads it. */
async function changeTexts(deps: SkillChangeDeps, s: SkillRow, c: SkillChangeRow) {
  const base = (await skillTextAt(deps.db, s, c.baseVersion)) ?? snapshotOf(s);
  return {
    orgId: s.orgId,
    name: s.name,
    before: base,
    after: { description: c.description, body: c.body },
    files: await changedFiles(deps, s, c, base.version),
    words: c.words,
    locale: await readerLocale(deps.db, s, c),
  };
}

async function evaluate(deps: SkillChangeDeps, s: SkillRow, c: SkillChangeRow, after: MadeAfter) {
  const holders = await holdersOf(deps.db, s);
  const check = await checkSkillChange(deps.context, {
    ...(await changeTexts(deps, s, c)),
    userId: c.byUserId,
    agentIds: [...new Set([...(c.byAgentId ? [c.byAgentId] : []), ...holders])],
    testers: await skillTesters(deps.db, s, {
      userId: c.byUserId,
      agentId: c.byAgentId,
      waits: c.hold === "suggested",
    }),
    outside: after.outside,
  });
  // A page or an email may have written it, and a model that reads it can be fooled as the agent was: what other agents
  // will follow goes in by a person.
  const eyes = after.readOutside && !c.byUserId && (c.hold === "suggested" || holders.some((id) => id !== c.byAgentId));
  return check === "busy" || !eyes
    ? check
    : { ...check, ok: false, findings: [...check.findings, { kind: "outside" as const }] };
}

/** What the agent that approves this skill's changes says about one; null: people do, or it couldn't read it. */
async function approverSays(deps: SkillChangeDeps, s: SkillRow, c: SkillChangeRow, check: SkillCheck) {
  const agentId = s.approverAgentId;
  // Its own change it doesn't let in: the person does.
  if (!agentId || agentId === c.byAgentId || !deps.context) return null;
  const texts = await changeTexts(deps, s, c);
  const said = await readChangeAsAgent(deps.context, {
    ...texts,
    agentId,
    userId: s.responsibleUserId,
    check,
    decides: true,
  });
  if (said === "busy" || !said) return said;
  return {
    agentId,
    ok: said.ok,
    opinion: {
      agentId,
      askedByUserId: null,
      state: "done",
      ok: said.ok,
      why: said.why,
      locale: texts.locale,
      at: new Date().toISOString(),
    } satisfies schema.SkillOpinion,
  };
}

/**
 * Files of changes decided before the last few go, and their bytes when no version has them. Each is marked first: with
 * its files gone, one that replaces the skill's would leave it with none.
 */
async function dropOldFiles(deps: SkillChangeDeps, s: Pick<SkillRow, "id" | "orgId">) {
  const all = await deps.db
    .select({
      id: skillChanges.id,
      number: skillChanges.number,
      status: skillChanges.status,
      byAgentId: skillChanges.byAgentId,
      files: skillChanges.files,
    })
    .from(skillChanges)
    .where(eq(skillChanges.skillId, s.id))
    .orderBy(sql`${skillChanges.decidedAt} desc nulls last`, desc(skillChanges.number));
  const open = all.filter((c) => OPEN.includes(c.status) && !(c.status === "returned" && c.byAgentId));
  const decided = all.filter((c) => !open.includes(c));
  const old = decided.slice(FILES_KEPT).filter((c) => c.files === "patch" || c.files === "whole");
  if (old.length > 0)
    await deps.db
      .update(skillChanges)
      .set({ files: "gone" })
      .where(
        inArray(
          skillChanges.id,
          old.map((c) => c.id),
        ),
      );
  const keep = [...open, ...decided.slice(0, FILES_KEPT)].map((c) => -c.number);
  const gone = await deps.db
    .delete(skillFiles)
    .where(
      and(
        eq(skillFiles.skillId, s.id),
        lt(skillFiles.version, 0),
        keep.length
          ? sql`${skillFiles.version} not in (${sql.join(
              keep.map((v) => sql`${v}`),
              sql`, `,
            )})`
          : undefined,
      ),
    )
    .returning({ blobKey: skillFiles.blobKey, storageConfigId: skillFiles.storageConfigId });
  await dropBytes(deps, s, gone);
}

/** Every file of the changes of a skill, whose changes just went (it left the team). */
export async function dropChangeFiles(deps: Pick<SkillChangeDeps, "db" | "blobs">, s: Pick<SkillRow, "id" | "orgId">) {
  const gone = await deps.db
    .delete(skillFiles)
    .where(and(eq(skillFiles.skillId, s.id), lt(skillFiles.version, 0)))
    .returning({ blobKey: skillFiles.blobKey, storageConfigId: skillFiles.storageConfigId });
  await dropBytes(deps, s, gone);
}

async function dropBytes(
  deps: Pick<SkillChangeDeps, "db" | "blobs">,
  s: Pick<SkillRow, "id" | "orgId">,
  rows: { blobKey: string | null; storageConfigId: string | null }[],
) {
  const keys = rows.flatMap((r) => (r.blobKey ? [{ key: r.blobKey, at: r.storageConfigId }] : []));
  if (!deps.blobs || keys.length === 0) return;
  const used = new Set(
    (
      await deps.db
        .selectDistinct({ key: skillFiles.blobKey })
        .from(skillFiles)
        .where(
          and(
            eq(skillFiles.skillId, s.id),
            inArray(
              skillFiles.blobKey,
              keys.map((k) => k.key),
            ),
          ),
        )
    ).map((r) => r.key),
  );
  for (const { key, at } of keys) {
    if (used.has(key)) continue;
    // Bytes that stay behind take room and nothing else: never a reason to fail the change.
    await deps.blobs
      .forConfig(s.orgId, at)
      .then((store) => store.delete(key))
      .catch(() => {});
  }
}

/** What whoever decides had in front of them: the skill's `version` they read the change against, and their own text. */
export interface SkillChangeRead {
  version?: number;
  text?: { description: string; body: string };
}

/** Who let a change in: a person, with what they read and wrote, or the agent that approves. */
type Decision = { userId: string; read: SkillChangeRead } | { agentId: string };
const personOf = (d: Decision | null) => (d && "userId" in d ? d.userId : null);
const approver = (d: Decision | null) =>
  !d ? null : "userId" in d ? { type: "person" as const, id: d.userId } : { type: "agent" as const, id: d.agentId };

const filesGone = () => new ConflictError("The files of this change are no longer kept", "skill.version_gone");

/**
 * Applies a change as a new version, in one transaction: after its evaluation passed (`decision` null, or the agent
 * that approves), or because a person decided it, with the text they edited or as it was made. Refused when someone
 * decided it meanwhile (`skill.change_decided`), when it and the skill changed the same lines
 * (`skill.change_conflict`), or when it would go over a version whoever decides didn't read
 * (`skill.changed_meanwhile`).
 */
async function applyChange(
  deps: SkillChangeDeps,
  change: Pick<SkillChangeRow, "id" | "orgId" | "skillId">,
  decision: Decision | null,
): Promise<{ skill: SkillRow; change: SkillChangeRow }> {
  const done = await deps.db.transaction(async (tx) => {
    const db = tx as unknown as Database;
    const [s] = await db
      .select()
      .from(skills)
      .where(and(eq(skills.id, change.skillId), eq(skills.orgId, change.orgId), isNull(skills.deletedAt)))
      .for("update");
    if (!s) throw new NotFoundError("Skill not found");
    const [c] = await db.select().from(skillChanges).where(eq(skillChanges.id, change.id)).for("update");
    const person = personOf(decision);
    if (!c || c.status !== (person ? "waiting" : "checking"))
      throw new ConflictError("This change was already decided", "skill.change_decided");
    if (c.files === "gone") throw filesGone();
    // With nobody looking, what replaces the whole skill, or a file someone wrote since, never goes over their change.
    const moved = c.baseVersion !== s.version && (replacesAll(c) || (await filesMoved(db, s, c)));
    const read = decision && "userId" in decision ? decision.read : null;
    const edited =
      read?.text && visibleSkillText({ description: read.text.description.trim(), body: read.text.body.trim() });
    // What whoever approves typed goes live with no other look at it.
    if (edited) assertNoSecretAdded(`${s.description}\n${s.body}`, `${edited.description}\n${edited.body}`);
    // Nor over what who decides wasn't shown: the skill moved after they read it.
    if (read && (moved || edited) && read.version !== s.version)
      throw new ConflictError(
        `The skill is on version ${s.version} now: read the change again and approve it with that version.`,
        "skill.changed_meanwhile",
        { version: s.version },
      );
    const text = edited ?? (moved && !person ? null : await textWith(db, s, c));
    if (!text)
      throw new ConflictError(
        "The skill changed in the same place since this change was made",
        "skill.change_conflict",
      );
    validateSkill({ name: s.name, ...text });
    const before = snapshotOf(s);
    const next = await writeSkillVersion(
      db,
      s,
      { ...text, ...(c.metadata ? { metadata: c.metadata } : {}) },
      c.kind === "restore" ? (c.fromVersion ?? s.version) : s.version,
    );
    if (c.files !== "none") {
      const held = sql`skill_id = ${s.id}::uuid and version = ${heldVersion(c)}`;
      await db.execute(sql`delete from skill_files where skill_id = ${s.id}::uuid and version = ${next.version}
        ${c.files === "whole" ? sql`` : sql`and path in (select path from skill_files where ${held})`}`);
      await db.execute(sql`insert into skill_files (org_id, skill_id, version, path, size, mime, status, storage_config_id, blob_key)
        select org_id, skill_id, ${next.version}, path, size, mime, status, storage_config_id, blob_key
        from skill_files where ${held}`);
    }
    const own = !c.byUserId;
    // Typed over a skill from a link, as its responsible's own edit (`saveSkillText`): it stops updating by itself.
    const typed = !own && !c.source && c.kind !== "rewrite" && s.source !== "manual";
    const [skill] = await db
      .update(skills)
      .set({
        lastUpdate: {
          from: before,
          version: next.version,
          at: new Date().toISOString(),
          changeId: c.id,
          ...(c.byUserId ? { byUserId: c.byUserId } : c.byAgentId ? { agentId: c.byAgentId } : {}),
          ...(typed ? { source: s.source } : {}),
          ...(c.source
            ? {
                link: {
                  source: s.source as schema.SkillChangeSource["source"],
                  sourceUrl: s.sourceUrl,
                  sourceVia: s.sourceVia,
                  sourceByFolder: s.sourceByFolder,
                  sourceHash: s.sourceHash,
                },
              }
            : {}),
          prior: { edited: s.editedSinceSource, linkBase: s.linkBase },
        },
        ...(typed ? { source: "manual" } : {}),
        ...(own ? editedByAgents(s) : {}),
        ...(c.source ? { ...sourceFields(s, c.source), editedSinceSource: false, linkBase: null } : {}),
      })
      .where(eq(skills.id, s.id))
      .returning();
    const [applied] = await db
      .update(skillChanges)
      .set({
        status: "applied",
        appliedVersion: next.version,
        ...text,
        ...(person ? { decidedByUserId: person } : decision ? { decidedByAgentId: approver(decision)?.id } : {}),
        decidedAt: new Date(),
      })
      .where(eq(skillChanges.id, c.id))
      .returning();
    if (!skill || !applied) throw new Error("applying a skill's change returned nothing");
    await recordChange(db, s, skill, applied, approver(decision));
    await queueSkillDescribe(db, s.orgId, s.id);
    return { skill, change: applied };
  });
  await dropOldFiles(deps, done.skill).catch(() => {});
  await publishAgentsChanged(deps.pubsub, done.skill.orgId);
  return done;
}

const sourceFields = (s: SkillRow, from: schema.SkillChangeSource) => ({
  source: from.source,
  sourceUrl: from.sourceUrl ?? s.sourceUrl,
  sourceVia: from.source === "url" ? (from.sourceVia ?? null) : s.sourceVia,
  sourceByFolder: from.source === "url" ? (from.sourceByFolder ?? false) : s.sourceByFolder,
  ...(from.sourceHash ? { sourceHash: from.sourceHash } : {}),
});

/** The applied change in the skill's history: an agent's as its receipt, a person's in the audit, with who let it in. */
async function recordChange(
  db: Database,
  was: SkillRow,
  now: SkillRow,
  c: SkillChangeRow,
  approvedBy: { type: "person" | "agent"; id: string } | null,
) {
  const texts = { before: cutTextEnd(was.body, 20_000), after: cutTextEnd(now.body, 20_000) };
  const [run] = c.runId
    ? await db
        .select({ channelId: agentRuns.channelId, triggerMessageId: agentRuns.triggerMessageId })
        .from(agentRuns)
        .where(and(eq(agentRuns.id, c.runId), eq(agentRuns.orgId, c.orgId)))
    : [];
  const receipt = !!(c.byAgentId && c.runId && run);
  const files =
    receipt && c.files !== "none"
      ? await db
          .select({ path: skillFiles.path })
          .from(skillFiles)
          .where(and(eq(skillFiles.skillId, c.skillId), eq(skillFiles.version, heldVersion(c))))
          .orderBy(skillFiles.path)
      : [];
  if (receipt)
    await recordAgentActions(
      db,
      {
        orgId: c.orgId,
        agentId: c.byAgentId as string,
        runId: c.runId as string,
        channelId: run?.channelId as string,
        triggerMessageId: run?.triggerMessageId ?? null,
      } as Parameters<typeof recordAgentActions>[1],
      [
        {
          kind: "skill.updated",
          target: { type: "skill", id: now.id, title: now.name },
          params: {
            name: now.name,
            changeId: c.id,
            ...(files.length ? { files: files.map((f) => f.path) } : {}),
            ...(approvedBy ? { approvedBy: approvedBy.id } : {}),
          },
          before: snapshotOf(was),
          after: snapshotOf(now),
        },
      ],
    );
  else
    await recordAudit(db, {
      orgId: c.orgId,
      actor: c.byUserId ? { type: "person", id: c.byUserId } : { type: "agent", id: c.byAgentId ?? "" },
      action: c.kind === "rewrite" ? "skill.rewritten" : "skill.updated",
      target: { type: "skill", id: now.id },
      details: {
        name: now.name,
        version: now.version,
        change: c.number,
        ...(c.words ? { words: cutText(c.words, 500) } : {}),
        ...(c.fromVersion ? { fromVersion: c.fromVersion } : {}),
        ...(approvedBy ? { approvedBy: approvedBy.id } : {}),
        ...texts,
      },
    });
  if (approvedBy)
    await recordAudit(db, {
      orgId: c.orgId,
      actor: approvedBy,
      action: "skill.change_approved",
      target: { type: "skill", id: now.id },
      details: { name: now.name, version: now.version, change: c.number, by: c.byUserId ?? c.byAgentId },
    });
}

/**
 * Evaluates a change and settles it (ADR 0348 §3). One that fails goes back to its author with why, and nobody else
 * hears of it. What the code flagged, or no AI could try, waits for the person responsible. The rest is live when its
 * author may edit, or when the agent that approves lets it in; else it waits. An agent's own change no AI could read is
 * decided by the code's checks alone (ADR 0219), unless it had read outside content. Does nothing for a change already
 * settled, and goes on from the evaluation a server that stopped left, so its save and its job may both try.
 */
export async function settleSkillChange(deps: SkillChangeDeps, orgId: string, changeId: string, after: MadeAfter = {}) {
  const found = await loadChange(deps.db, orgId, changeId).catch(() => null);
  if (found?.change.status !== "checking") return;
  const { change: c, skill: s } = found;
  const patient = Date.now() - c.createdAt.getTime() < PLAN_WAIT_MS;
  const answer = c.check ?? (await evaluate(deps, s, c, after));
  if (answer === "busy" && patient) throw new BusyJobError("every plan is busy", PLAN_AGAIN_MS);
  const check: SkillCheck =
    answer === "busy" ? { by: "code", ok: false, unchecked: true, findings: [], at: new Date().toISOString() } : answer;
  const keep = async (fields: Partial<typeof skillChanges.$inferInsert>) =>
    (
      await deps.db
        .update(skillChanges)
        .set(fields)
        .where(and(eq(skillChanges.id, c.id), eq(skillChanges.status, "checking")))
        .returning()
    )[0];
  if (!c.check && !(await keep({ check }))) return;
  if (failedCheck(check)) {
    const back = await keep({ status: "returned", decidedAt: new Date() });
    if (!back) return;
    if (!back.byAgentId) await notifySkillChange(deps, s, back, "returned").catch(() => {});
    await publishAgentsChanged(deps.pubsub, orgId);
    return;
  }
  const wait = async (hold: Hold, opinion?: schema.SkillOpinion) => {
    const held = await keep({ status: "waiting", hold, ...(opinion ? { opinions: [opinion] } : {}) });
    if (held) await tellHeld(deps, s, held);
  };
  // What everyone's right hand obeys goes in by an administrator, whoever edits the skill or approves for them.
  const author = c.byUserId ? await getMembership(deps.db, c.byUserId, orgId) : null;
  const admins = await waitsForAdmins(deps.db, s, author);
  const suggested = c.hold === "suggested" || admins;
  const agentsOwn = !c.byUserId && !after.outside;
  if (flaggedCheck(check)) return wait("found");
  if (check.unchecked && !(agentsOwn && !suggested)) return wait("unchecked");
  let decision: Decision | null = null;
  if (suggested) {
    const said = admins ? null : await approverSays(deps, s, c, check);
    if (said === "busy" && patient) throw new BusyJobError("the agent that approves is busy", PLAN_AGAIN_MS);
    if (!said || said === "busy") return wait("suggested");
    if (!said.ok) return wait("agent", said.opinion);
    if (!(await keep({ opinions: [said.opinion] }))) return;
    decision = { agentId: said.agentId };
  }
  try {
    const applied = await applyChange(deps, c, decision);
    // An agent's fix to a skill it made is its own work: nobody is told, its page has it.
    const own = !c.byUserId && s.origin === "agent" && s.ownerAgentId === c.byAgentId;
    if (!own) await notifySkillChange(deps, applied.skill, applied.change, "live").catch(() => {});
    if (decision) await notifySkillChange(deps, applied.skill, applied.change, "approved").catch(() => {});
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    if (error.code !== "skill.change_decided") await wait("outdated");
  }
}

async function tellHeld(deps: SkillChangeDeps, s: SkillRow, c: SkillChangeRow) {
  await notifySkillChange(deps, s, c, "waiting").catch(() => {});
  await publishAgentsChanged(deps.pubsub, s.orgId);
}

/**
 * Takes in a change by someone who doesn't answer for the skill, and answers with how it stands: live, waiting, or
 * still being checked past `ANSWER_WITHIN_MS`. A person's newer change takes the place of the one of theirs that
 * waits. Refused: a credential, a skill that moved since `baseVersion`, or too many waiting. Null: it changes nothing.
 */
export async function submitSkillChange(
  deps: SkillChangeDeps,
  s: SkillRow,
  author: SkillChangeAuthor,
  input: SkillChangeInput,
): Promise<SkillChangeRow | null> {
  const { db } = deps;
  if (s.ownerUserId) throw new ForbiddenError("Only its person changes a personal skill");
  const text = visibleSkillText({ description: input.description ?? s.description, body: input.body ?? s.body });
  validateSkill({ name: s.name, ...text });
  const same = text.description === s.description && text.body === s.body;
  if (same && !input.files && !input.source && input.kind !== "restore") return null;
  assertNoSecretAdded(`${s.description}\n${s.body}`, `${text.description}\n${text.body}`);
  const list = input.files?.list ?? [];
  if (list.length > 0 && !deps.blobs)
    throw new ValidationError("Skill files can't be changed on this server (no storage)");
  const planned = deps.blobs && input.files ? await planFiles({ db, blobs: deps.blobs }, s.orgId, list) : null;
  if (planned && input.files?.mode === "patch") {
    const written = new Set(planned.files.map((f) => f.path));
    assertSkillSize([
      ...(await skillFilesOf(db, s)).filter((f) => !written.has(f.path)),
      ...planned.files.map((f) => ({ path: f.path, size: f.size })),
    ]);
  }
  for (const f of planned?.files ?? [])
    if (classifyFile(f.path).kind !== "binary") assertNoSecretAdded("", new TextDecoder().decode(f.data));
  const blobs = deps.blobs ? await pinBlobs(deps.blobs, s.orgId) : undefined;
  const { change, replaced } = await db.transaction(async (tx) => {
    const t = tx as unknown as Database;
    const [now] = await t
      .select({ version: skills.version, scopeVersion: skills.scopeVersion, deletedAt: skills.deletedAt })
      .from(skills)
      .where(eq(skills.id, s.id))
      .for("update");
    if (!now || now.deletedAt) throw new NotFoundError("Skill not found");
    if (now.version !== input.baseVersion || now.scopeVersion !== s.scopeVersion)
      throw new ConflictError("The skill changed meanwhile.", "skill.changed_meanwhile", { version: now.version });
    // A person has one change of theirs on a skill at a time. An agent's are fixes of their own, each kept.
    const replaced =
      author.userId && !author.agentId
        ? await t
            .update(skillChanges)
            .set({ status: "replaced", decidedAt: new Date() })
            .where(
              and(
                eq(skillChanges.skillId, s.id),
                eq(skillChanges.byUserId, author.userId),
                isNull(skillChanges.byAgentId),
                inArray(skillChanges.status, OPEN),
              ),
            )
            .returning({ id: skillChanges.id })
        : [];
    const [count] = await t
      .select({
        last: sql<number>`coalesce(max(${skillChanges.number}), 0)::int`,
        open: sql<number>`(count(*) filter (where ${skillChanges.status} in ('checking', 'waiting')))::int`,
      })
      .from(skillChanges)
      .where(eq(skillChanges.skillId, s.id));
    if ((count?.open ?? 0) >= SKILL_CHANGES_WAITING)
      throw new TooManyError(
        "Too many changes to this skill already wait for the person responsible",
        "skill.too_many_waiting",
        { max: SKILL_CHANGES_WAITING },
      );
    const [change] = await t
      .insert(skillChanges)
      .values({
        orgId: s.orgId,
        skillId: s.id,
        number: (count?.last ?? 0) + 1,
        byUserId: author.userId,
        byAgentId: author.agentId ?? null,
        runId: author.runId ?? null,
        kind: input.kind,
        words: input.words ? cutText(input.words.trim(), 2000) || null : null,
        baseVersion: input.baseVersion,
        fromVersion: input.fromVersion ?? null,
        ...text,
        metadata: input.metadata ?? null,
        source: input.source ?? null,
        files: input.files?.mode ?? "none",
        ...(author.level === "suggest" ? { hold: "suggested" } : {}),
      })
      .returning();
    if (!change) throw new Error("skill change insert returned nothing");
    if (planned && blobs) await storeFiles({ db: t, blobs }, s, heldVersion(change), planned);
    await enqueue(t, {
      orgId: s.orgId,
      kind: SKILL_CHECK_JOB,
      payload: { changeId: change.id, ...madeAfter(author) },
      dedupeKey: `${SKILL_CHECK_JOB}:${change.id}`,
      runAt: new Date(Date.now() + TAKE_OVER_MS),
    });
    return { change, replaced };
  });
  for (const r of replaced) await resolveSkillChange(deps, s.orgId, r.id).catch(() => {});
  // A failure here leaves it to the job, which a busy plan brings forward: the person is told it is being checked.
  const settled = settleSkillChange(deps, s.orgId, change.id, author).catch(async (error) => {
    if (error instanceof BusyJobError) await queueCheck(db, s.orgId, change.id, author).catch(() => {});
  });
  await Promise.race([settled, Bun.sleep(author.agentId ? ANSWER_WITHIN_MS.agent : ANSWER_WITHIN_MS.person)]);
  const [now] = await db.select().from(skillChanges).where(eq(skillChanges.id, change.id));
  return now ?? change;
}

/** Has the job evaluate a change in a moment, apart from the one its save queued. */
const queueCheck = (db: Database, orgId: string, changeId: string, after: MadeAfter) =>
  enqueue(db, {
    orgId,
    kind: SKILL_CHECK_JOB,
    payload: { changeId, ...madeAfter(after) },
    dedupeKey: `${SKILL_CHECK_JOB}:${changeId}:${Date.now()}`,
    runAt: new Date(Date.now() + PLAN_AGAIN_MS),
  });

const membershipOf = (db: Database, actorId: string, orgId: string) => requirePermission(db, actorId, orgId, "read");

/** The change for someone who sees its skill; for anyone else it isn't there. */
async function changeFor(db: Database, actorId: string, orgId: string, changeId: string) {
  const membership = await membershipOf(db, actorId, orgId);
  const found = await loadChange(db, orgId, changeId);
  if (found.skill.ownerUserId || !seesSkill(found.skill, actorId, membership))
    throw new NotFoundError("This change is no longer here");
  return { ...found, viewer: { userId: actorId, membership, rightHand: await onRightHand(db, found.skill) } };
}

/**
 * The changes of a skill that wait or are being checked, newest first, for whoever sees it. One that came back is its
 * author's alone: the person responsible isn't shown what failed.
 */
export async function openSkillChanges(
  db: Database,
  actorId: string,
  orgId: string,
  id: string,
): Promise<SkillChangeView[]> {
  const s = await skillFor(db, actorId, orgId, id, "read");
  const membership = await membershipOf(db, actorId, orgId);
  const viewer = { userId: actorId, membership, rightHand: await onRightHand(db, s) };
  const rows = await db
    .select()
    .from(skillChanges)
    .where(and(eq(skillChanges.skillId, s.id), inArray(skillChanges.status, OPEN)))
    .orderBy(desc(skillChanges.createdAt));
  return rows
    .filter((c) => c.status !== "returned" || isBackWith(c, actorId))
    .map((c) => skillChangeView(c, s, viewer));
}

/**
 * How many changes of each skill wait for `actorId` to decide (`decide`), the one that waits the longest (`next`), and
 * how one of their own stands on each (`mine`): what the list of skills puts first.
 */
export async function waitingSkillChanges(db: Database, actorId: string, orgId: string) {
  const membership = await membershipOf(db, actorId, orgId);
  const rows = await db
    .select({ change: skillChanges, skill: skills })
    .from(skillChanges)
    .innerJoin(skills, eq(skills.id, skillChanges.skillId))
    .where(and(eq(skillChanges.orgId, orgId), inArray(skillChanges.status, OPEN), isNull(skills.deletedAt)))
    .orderBy(asc(skillChanges.createdAt));
  const lodi = rows.length > 0 ? await rightHandSkills(db, orgId) : new Set<string>();
  const decide = new Map<string, number>();
  const next = new Map<string, SkillChangeView>();
  const mine = new Map<string, "checking" | "returned" | "waiting">();
  for (const { change: c, skill: s } of rows) {
    if (c.byUserId === actorId && (c.status !== "returned" || isBackWith(c, actorId)))
      mine.set(s.id, c.status as "checking" | "returned" | "waiting");
    const viewer = { userId: actorId, membership, rightHand: lodi.has(s.id) };
    if (c.status !== "waiting" || !mayDecide(c, s, viewer)) continue;
    decide.set(s.id, (decide.get(s.id) ?? 0) + 1);
    if (!next.has(s.id)) next.set(s.id, skillChangeView(c, s, viewer));
  }
  return { decide, next, mine };
}

/** One change with what it changes: against the skill as it is while it waits, else against what it was made on. */
export async function getSkillChange(
  deps: SkillChangeDeps,
  actorId: string,
  orgId: string,
  changeId: string,
): Promise<SkillChangeDetail> {
  const { change: c, skill: s, viewer } = await changeFor(deps.db, actorId, orgId, changeId);
  if (c.status === "returned" && c.byUserId !== actorId) throw new NotFoundError("This change is no longer here");
  const open = OPEN.includes(c.status);
  const joined = open ? await textWith(deps.db, s, c) : null;
  const against = open ? s.version : c.appliedVersion ? c.appliedVersion - 1 : c.baseVersion;
  const before = (await skillTextAt(deps.db, s, against)) ?? snapshotOf(s);
  const after = joined ?? { description: c.description, body: c.body };
  return {
    ...skillChangeView(c, s, viewer),
    before: { description: before.description, body: before.body },
    after,
    files: await changedFiles(deps, s, c, before.version),
    conflict: open && !joined,
  };
}

/** A version the skill has or had, with the one before it (null: no longer kept) and the files that changed between. */
export interface SkillVersionDetail {
  version: number;
  before: { description: string; body: string } | null;
  after: { description: string; body: string };
  files: SkillFileChange[];
}

/** "Ver mudança" on a line of a skill's history: what that version changed. */
export async function getSkillVersion(
  deps: SkillChangeDeps,
  actorId: string,
  orgId: string,
  id: string,
  version: number,
): Promise<SkillVersionDetail> {
  const s = await skillFor(deps.db, actorId, orgId, id, "read");
  const at = await skillTextAt(deps.db, s, version);
  if (!at) throw new NotFoundError("This version is no longer kept", "skill.version_gone");
  const was = await skillTextAt(deps.db, s, version - 1);
  return {
    version,
    before: was && { description: was.description, body: was.body },
    after: { description: at.description, body: at.body },
    files: was ? await filesBetween(deps, s, version - 1, version) : [],
  };
}

async function waitingFor(deps: SkillChangeDeps, actorId: string, orgId: string, changeId: string, statuses: Status[]) {
  const found = await changeFor(deps.db, actorId, orgId, changeId);
  if (!statuses.includes(found.change.status))
    throw new ConflictError("This change was already decided", "skill.change_decided");
  return found;
}

function requireDecider(c: SkillChangeRow, s: SkillRow, viewer: ChangeViewer) {
  if (mayDecide(c, s, viewer)) return;
  throw c.byUserId === viewer.userId && decides(s, viewer)
    ? new ForbiddenError("Someone else approves your own change", "skill.own_change")
    : new ForbiddenError("Only who approves this skill's changes decides them", "skill.not_decider");
}

/** The change goes in as it is, or with the text whoever decides edited: a new version, and its author hears it. */
export async function approveSkillChange(
  deps: SkillChangeDeps,
  actorId: string,
  orgId: string,
  changeId: string,
  read: SkillChangeRead = {},
) {
  const { change: c, skill: s, viewer } = await waitingFor(deps, actorId, orgId, changeId, ["waiting"]);
  requireDecider(c, s, viewer);
  const applied = await applyChange(deps, c, { userId: actorId, read });
  await resolveSkillChange(deps, orgId, c.id).catch(() => {});
  await notifySkillChange(deps, applied.skill, applied.change, "approved").catch(() => {});
  return applied;
}

/** How many agents may say what they think of one change. */
const OPINIONS = 5;

/** Writes what one agent says about a change over what it had said, while the change still waits. */
async function putOpinion(deps: SkillChangeDeps, changeId: string, opinion: schema.SkillOpinion) {
  const row = await deps.db.transaction(async (tx) => {
    const [c] = await tx
      .select({ opinions: skillChanges.opinions, status: skillChanges.status })
      .from(skillChanges)
      .where(eq(skillChanges.id, changeId))
      .for("update");
    if (c?.status !== "waiting") return null;
    const others = c.opinions.filter((o) => o.agentId !== opinion.agentId);
    if (others.length >= OPINIONS)
      throw new TooManyError("Enough agents were asked about this change", "skill.too_many_opinions", {
        max: OPINIONS,
      });
    const [saved] = await tx
      .update(skillChanges)
      .set({ opinions: [...others, opinion] })
      .where(eq(skillChanges.id, changeId))
      .returning();
    return saved ?? null;
  });
  return row;
}

/**
 * Asks an agent what it thinks of a change that waits (ADR 0348 §4), for who decides it: one they may talk to and that
 * didn't make it. It reads it in a moment (`runSkillOpinion`) and the change's page shows what it says.
 */
export async function askSkillOpinion(
  deps: SkillChangeDeps,
  actorId: string,
  orgId: string,
  changeId: string,
  agentId: string,
) {
  const { change: c, skill: s, viewer } = await waitingFor(deps, actorId, orgId, changeId, ["waiting"]);
  requireDecider(c, s, viewer);
  const agent = await getAgent(deps.db, orgId, agentId);
  if (!agent || agent.archivedAt || !canTalkTo(agent, actorId, speakerOf(viewer.membership)))
    throw new NotFoundError("This agent isn't here for you");
  if (!c.byUserId && c.byAgentId === agentId)
    throw new ValidationError("This agent made the change", "skill.opinion_own");
  const row = await putOpinion(deps, c.id, {
    agentId,
    askedByUserId: actorId,
    state: "reading",
    at: new Date().toISOString(),
  });
  if (!row) throw new ConflictError("This change was already decided", "skill.change_decided");
  await enqueue(deps.db, {
    orgId,
    kind: SKILL_OPINION_JOB,
    payload: { changeId: c.id, agentId },
    dedupeKey: `${SKILL_OPINION_JOB}:${c.id}:${agentId}:${Date.now()}`,
  });
  await publishAgentsChanged(deps.pubsub, orgId);
  return skillChangeView(row, s, viewer);
}

/** Has the agent read the change it was asked about, and keeps what it says; one that can't says so. */
export async function runSkillOpinion(deps: SkillChangeDeps, orgId: string, changeId: string, agentId: string) {
  const found = await loadChange(deps.db, orgId, changeId).catch(() => null);
  const asked = found?.change.opinions.find((o) => o.agentId === agentId);
  if (found?.change.status !== "waiting" || asked?.state !== "reading") return;
  const { change: c, skill: s } = found;
  const texts = await changeTexts(deps, s, c);
  const said = deps.context
    ? await readChangeAsAgent(deps.context, {
        ...texts,
        agentId,
        userId: asked.askedByUserId,
        check: c.check,
        decides: false,
      })
    : null;
  if (said === "busy" && Date.now() - Date.parse(asked.at) < PLAN_WAIT_MS)
    throw new BusyJobError("the agent's plan is busy", PLAN_AGAIN_MS);
  const answered = said && said !== "busy";
  await putOpinion(deps, c.id, {
    ...asked,
    ...(answered ? { state: "done", ok: said.ok, why: said.why, locale: texts.locale } : { state: "failed" }),
    at: new Date().toISOString(),
  });
  await publishAgentsChanged(deps.pubsub, orgId);
}

async function close(
  deps: SkillChangeDeps,
  c: SkillChangeRow,
  from: Status[],
  to: Partial<typeof skillChanges.$inferInsert>,
) {
  const [row] = await deps.db
    .update(skillChanges)
    .set(to)
    .where(and(eq(skillChanges.id, c.id), inArray(skillChanges.status, from)))
    .returning();
  if (!row) throw new ConflictError("This change was already decided", "skill.change_decided");
  return row;
}

/** The change stays out, with a word on why or none, and its author hears it. */
export async function refuseSkillChange(
  deps: SkillChangeDeps,
  actorId: string,
  orgId: string,
  changeId: string,
  note?: string,
) {
  const { change: c, skill: s, viewer } = await waitingFor(deps, actorId, orgId, changeId, ["waiting"]);
  requireDecider(c, s, viewer);
  const row = await close(deps, c, ["waiting"], {
    status: "refused",
    decidedByUserId: actorId,
    decidedAt: new Date(),
    note: note?.trim() ? cutText(note.trim(), 1000) : null,
  });
  await auditDecision(deps.db, s, row, actorId, "skill.change_refused");
  await resolveSkillChange(deps, orgId, c.id).catch(() => {});
  await notifySkillChange(deps, s, row, "refused").catch(() => {});
  await publishAgentsChanged(deps.pubsub, orgId);
  return skillChangeView(row, s, viewer);
}

/** Its author takes the change back before anyone decides it. */
export async function withdrawSkillChange(deps: SkillChangeDeps, actorId: string, orgId: string, changeId: string) {
  const { change: c, skill: s, viewer } = await waitingFor(deps, actorId, orgId, changeId, OPEN);
  if (c.byUserId !== actorId) throw new ForbiddenError("Only who made a change takes it back", "skill.not_author");
  const row = await close(deps, c, OPEN, { status: "withdrawn", decidedAt: new Date() });
  await auditDecision(deps.db, s, row, actorId, "skill.change_withdrawn");
  await resolveSkillChange(deps, orgId, c.id).catch(() => {});
  await publishAgentsChanged(deps.pubsub, orgId);
  return skillChangeView(row, s, viewer);
}

/**
 * Undo of a refusal, by who decides it, or of taking one back, by its author: it is where it was, waiting, being
 * evaluated or back with its author to fix, so taking a failed one back never gets it to the person responsible.
 */
export async function reopenSkillChange(deps: SkillChangeDeps, actorId: string, orgId: string, changeId: string) {
  const { change: c, skill: s, viewer } = await waitingFor(deps, actorId, orgId, changeId, ["refused", "withdrawn"]);
  if (c.status === "withdrawn") {
    if (c.byUserId !== actorId) throw new ForbiddenError("Only who made a change brings it back", "skill.not_author");
  } else requireDecider(c, s, viewer);
  if (c.files === "gone") throw filesGone();
  const status = !c.check ? "checking" : failedCheck(c.check) ? "returned" : "waiting";
  const back = {
    status,
    hold: c.hold ?? (status === "waiting" ? "suggested" : null),
    decidedByUserId: null,
    decidedAt: null,
    note: null,
  } as const;
  const row = await close(deps, c, [c.status], back);
  await auditDecision(deps.db, s, row, actorId, "skill.change_reopened");
  if (status === "waiting") await tellHeld(deps, s, row);
  else {
    // What an agent had read when it wrote it isn't kept, so it counts as if it had.
    if (status === "checking") await queueCheck(deps.db, orgId, c.id, { outside: !!c.byAgentId });
    await publishAgentsChanged(deps.pubsub, orgId);
  }
  return skillChangeView(row, s, viewer);
}

const auditDecision = (db: Database, s: SkillRow, c: SkillChangeRow, actorId: string, action: string) =>
  recordAudit(db, {
    orgId: s.orgId,
    actor: { type: "person", id: actorId },
    action,
    target: { type: "skill", id: s.id },
    details: { name: s.name, change: c.number, by: c.byUserId ?? c.byAgentId, ...(c.note ? { note: c.note } : {}) },
  });

/**
 * The version a change made was undone: one a person had approved waits for them again, who is asked anew; one that
 * went live by itself is done with.
 */
export async function changeUndone(
  deps: SkillChangeDeps,
  s: Pick<SkillRow, "id" | "orgId" | "name" | "title" | "ownerUserId" | "responsibleUserId" | "approverRoleId">,
  changeId: string,
) {
  const [row] = await deps.db
    .update(skillChanges)
    .set({
      status: sql`case when ${skillChanges.decidedByUserId} is null then 'undone' else 'waiting' end`,
      hold: sql`coalesce(${skillChanges.hold}, 'suggested')`,
      decidedAt: sql`case when ${skillChanges.decidedByUserId} is null then now() end`,
      decidedByUserId: null,
      appliedVersion: null,
    })
    .where(and(eq(skillChanges.id, changeId), eq(skillChanges.orgId, s.orgId), eq(skillChanges.status, "applied")))
    .returning();
  if (row?.status === "waiting") await notifySkillChange(deps, s, row, "waiting").catch(() => {});
}

/** The undo of `changeUndone`'s change was itself undone, in a new version: it is live again, whoever approved it. */
export async function changeRedone(db: Database, changeId: string, version: number) {
  await db
    .update(skillChanges)
    .set({ status: "applied", appliedVersion: version, decidedAt: new Date() })
    .where(and(eq(skillChanges.id, changeId), inArray(skillChanges.status, ["undone", "waiting"])));
}

/** Someone else decides on these skills now: they are asked about what waits there, and who was asked before isn't. */
export async function reaskSkillChanges(deps: SkillChangeDeps, orgId: string, skillIds: string[]) {
  if (skillIds.length === 0) return;
  const rows = await deps.db
    .select({ change: skillChanges, skill: skills })
    .from(skillChanges)
    .innerJoin(skills, eq(skills.id, skillChanges.skillId))
    .where(
      and(
        eq(skillChanges.orgId, orgId),
        inArray(skillChanges.skillId, skillIds),
        eq(skillChanges.status, "waiting"),
        isNull(skills.deletedAt),
      ),
    )
    .orderBy(skillChanges.createdAt);
  for (const { change, skill } of rows) await reaskSkillChange(deps, skill, change).catch(() => {});
}

/** Who holds a role changed: what waits on the skills a role approves is asked of whoever holds it now. */
export async function reaskRoleSkillChanges(deps: SkillChangeDeps, orgId: string) {
  const rows = await deps.db
    .selectDistinct({ id: skills.id })
    .from(skills)
    .innerJoin(skillChanges, and(eq(skillChanges.skillId, skills.id), eq(skillChanges.status, "waiting")))
    .where(and(eq(skills.orgId, orgId), isNotNull(skills.approverRoleId), isNull(skills.deletedAt)));
  await reaskSkillChanges(
    deps,
    orgId,
    rows.map((r) => r.id),
  );
}

/** The skill was deleted: nothing waits on it, and nobody is asked about it. Call it with the delete. */
export async function closeSkillChanges(deps: SkillChangeDeps, s: Pick<SkillRow, "id" | "orgId">) {
  const closed = await deps.db
    .update(skillChanges)
    .set({ status: "withdrawn", decidedAt: new Date() })
    .where(and(eq(skillChanges.skillId, s.id), inArray(skillChanges.status, OPEN)))
    .returning({ id: skillChanges.id });
  for (const c of closed) await resolveSkillChange(deps, s.orgId, c.id).catch(() => {});
}

/** The versions of a skill whose text is kept, to go back to: all but the one it is at. */
export async function keptSkillVersions(db: Database, s: Pick<SkillRow, "id" | "version" | "scopeVersion">) {
  const rows = await db
    .select({ version: skillVersions.version })
    .from(skillVersions)
    .where(eq(skillVersions.skillId, s.id));
  return new Set(rows.map((r) => r.version).filter((v) => v >= s.scopeVersion && v !== s.version));
}

/**
 * Back to a version it had, text and files, as a new version (ADR 0348 §6): at once by who answers for the skill, a
 * change like another by anyone else. Null: it is live.
 */
export async function restoreSkillVersion(
  deps: SkillChangeDeps,
  actorId: string,
  orgId: string,
  id: string,
  version: number,
): Promise<{ skill: SkillRow; change: SkillChangeRow | null }> {
  const s = await skillFor(deps.db, actorId, orgId, id, "suggest");
  const membership = await membershipOf(deps.db, actorId, orgId);
  const old = version === s.version ? null : await skillTextAt(deps.db, s, version);
  if (!old) throw new NotFoundError("This version is no longer kept", "skill.version_gone");
  if (!(await writesSkillNow(deps.db, s, actorId, membership))) {
    const level = personSkillLevel(s, actorId, membership) === "edit" ? "edit" : "suggest";
    const change = await submitSkillChange(
      deps,
      s,
      { userId: actorId, level },
      {
        kind: "restore",
        baseVersion: s.version,
        fromVersion: version,
        description: old.description,
        body: old.body,
        metadata: old.metadata,
      },
    );
    return { skill: await skillFor(deps.db, actorId, orgId, id, "read"), change };
  }
  const skill = await deps.db.transaction(async (tx) => {
    const db = tx as unknown as Database;
    const [locked] = await db.select({ version: skills.version }).from(skills).where(eq(skills.id, s.id)).for("update");
    if (locked?.version !== s.version)
      throw new ConflictError("The skill changed meanwhile.", "skill.changed_meanwhile", {
        version: locked?.version ?? null,
      });
    const { version: _v, ...text } = old;
    const next = await writeSkillVersion(db, s, text, version);
    const [row] = await db
      .update(skills)
      .set({
        lastUpdate: {
          from: snapshotOf(s),
          version: next.version,
          at: new Date().toISOString(),
          byUserId: actorId,
          prior: { edited: s.editedSinceSource, linkBase: s.linkBase },
        },
        // Its link would bring back what was just taken out: it waits for a person, as an agent's change does.
        ...(s.source === "url" ? editedByAgents(s) : {}),
      })
      .where(eq(skills.id, s.id))
      .returning();
    await recordAudit(db, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "skill.updated",
      target: { type: "skill", id: s.id },
      details: {
        name: s.name,
        version: next.version,
        fromVersion: version,
        before: cutTextEnd(s.body, 20_000),
        after: cutTextEnd(old.body, 20_000),
      },
    });
    await queueSkillDescribe(db, orgId, s.id);
    return row ?? next;
  });
  await publishAgentsChanged(deps.pubsub, orgId);
  return { skill, change: null };
}
