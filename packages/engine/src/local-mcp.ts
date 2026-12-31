import {
  type AgentScope,
  type BrainTurnRequest,
  LOCAL_MCP_PROTOCOL,
  type LocalMcpTurn,
  PERMISSION_TIMEOUT_MESSAGE,
  PERMISSION_WAIT_MS,
  sealSecret,
  VAULT_PROTOCOL,
  vaultAad,
} from "@agenteschat/adapters";
import { and, type Database, eq, gt, like, schema, sql } from "@agenteschat/db";
import { coveringRules, decidesAgentApprovals } from "./approval-rules";
import { NO_OWNER, OWNER_COLUMNS } from "./audience";
import { fedByRoutine, fromApp, mailFed, runAuthorityById, watchFed } from "./authority";
import { cutMarked } from "./format";
import type { MachineCaller } from "./machine-hub";
import { requestVaultKey } from "./machine-provider";
import { isRightHandId } from "./right-hand";
import {
  type LoadedFrom,
  lenderInstead,
  type RightHandServers,
  rightHandServerInUse,
  rightHandServers,
  toolServerName,
} from "./right-hand-servers";
import { routineKeysAllowed, routineKeysLent } from "./routine-keys";
import { postPauseCards, publishPauseCards } from "./run-tools";
import { addRunStep } from "./runs";
import { agentOwnMcp } from "./sandbox";
import { APPROVAL_DETAIL_CHARS, actionHash } from "./tools/gateway";
import { canonicalJson } from "./tools/json-schema";
import { type ApprovalsLevel, approvalsLevelOf, outsideFed, REFUSALS } from "./tools/run-policy";
import { grantedScopeKeys, isAllowed, toolAccess, VAULT_LIST_TOOL, VAULT_READ_SCOPE } from "./tools/scopes";
import { type GivenKey, recordVaultUse, releaseVaultKeys, type VaultDeps } from "./vault";

const { agentRuns, agentRunSteps, agents, approvals } = schema;

/**
 * One of the agent's own MCP servers a turn was configured with but doesn't load: `why` as the model reads it,
 * `reason` and `keys` for the line people read on the run's work (`chat.work.leftOut`, `@agenteschat/client`
 * `workFromSteps`). `every`: no server list to name, the computer owner's every server.
 */
export interface OwnMcpWithheld {
  name: string;
  why: string;
  reason: OwnMcpLeftOutReason;
  keys?: string[];
  every?: true;
}

/** `later`: the right hand's, not started by itself; never on the run's trail, where nothing went missing. */
export type OwnMcpLeftOutReason =
  | "app"
  | "webhook"
  | "watch"
  | "not_lent"
  | "computer"
  | "vault_off"
  | "vault"
  | "later";

type Refusal = Pick<OwnMcpWithheld, "why" | "reason">;

/** What a turn's request carries of the owner's servers (`ownMcpFields`), and the ones it leaves out (`withheld`). */
export type OwnMcpFields = Pick<BrainTurnRequest, "personalMcp" | "localMcp"> & { withheld?: OwnMcpWithheld[] };

const FROM_APP =
  "a message from outside the workspace (an integration app) started this run, and such a run never drives the owner's servers";
const FROM_MAIL =
  "an email to the agent's own address started this run, and such a run never drives the owner's servers";
const FROM_WEBHOOK =
  "a webhook's call from outside the workspace feeds this run, and such a run never drives the owner's servers";
const FROM_WATCH = "a watched page's words started this run, and such a run never drives the owner's servers";

/**
 * The computer owner's MCP servers a Claude Code turn loads (ADR 0032, addendum 2026-12-02), as the turn's request
 * carries them: `personalMcp` for a runner before `LOCAL_MCP_PROTOCOL`, else `localMcp` by name. A server with Vault
 * keys gets them sealed to a one-use key of the computer, each bound to that server and variable (`vaultAad` use
 * `mcp`), released for the person behind the run like a command's (ADR 0144), or for the routine's creator in a run a
 * routine feeds (one outside text feeds loads no server). A server whose picked keys can't be released (not
 * shared, "See the Vault" off, a routine that doesn't lend them) is left out of the turn; one linked by name only
 * (`auto`) loads without the keys it can't have; the others load. What is left out is `withheld`, and kept on the
 * run's trail (`ownMcpMissing`), so a run never goes without them unsaid.
 * `warm`: nothing is released, and a turn with keys is not warmed (null): its process starts with the keys.
 */
export async function ownMcpFields(
  deps: { db: Database; vault?: VaultDeps; hub?: MachineCaller },
  turn: {
    orgId: string;
    agentId: string;
    runId: string;
    channelId?: string;
    session?: { machineId: string };
    account?: unknown;
  },
  agent: AgentScope,
  warm: boolean,
  signal?: AbortSignal,
): Promise<OwnMcpFields | null> {
  const lent = (await isRightHandId(deps.db, turn.orgId, turn.agentId))
    ? await rightHandServers(deps.db, turn, warm)
    : null;
  const own = lent ?? (await agentOwnMcp(deps.db, turn));
  if (!own) return {};
  const withhold = async (withheld: OwnMcpWithheld[]) => {
    // Each server once a run: each of its turns asks again, and people read one line per server, not one per turn.
    const noted = !warm && withheld.length > 0 ? await ownMcpNoted(deps.db, turn.runId) : null;
    const fresh = noted ? withheld.filter((w) => !noted.has(w.name)) : [];
    if (fresh.length > 0) {
      const run = { id: turn.runId, orgId: turn.orgId };
      await addRunStep(deps.db, run, "context", { ownMcpMissing: fresh }).catch(() => {});
    }
    return withheld.length > 0 ? { withheld } : {};
  };
  // A run outside text feeds (`outsideFed`: an app's message, ADR 0252, an email, or a plain webhook's calls, with
  // every run that inherits it) or a watched page woke loads none, whatever the approvals level: a person outside the
  // workspace never drives the owner's servers.
  const authority = await runAuthorityById(deps.db, turn.orgId, turn.runId);
  if (outsideFed(authority) || watchFed(authority)) {
    const outside = watchFed(authority)
      ? { why: FROM_WATCH, reason: "watch" as const }
      : mailFed(authority)
        ? { why: FROM_MAIL, reason: "app" as const }
        : fromApp(authority)
          ? { why: FROM_APP, reason: "app" as const }
          : { why: FROM_WEBHOOK, reason: "webhook" as const };
    return withhold(
      "personal" in own
        ? [{ name: "every server of the computer's owner", ...outside, every: true }]
        : own.servers.map((s) => ({ name: s.name, ...outside })),
    );
  }
  if ("personal" in own) return { personalMcp: true };
  const hiding = (name: string) => {
    const hidden = own.servers.find((s) => s.name === name)?.hidden;
    return hidden?.length ? { hidden } : {};
  };
  const keyed = own.servers.filter((s) => s.keys?.length || s.auto?.length);
  const plain = own.servers.filter((s) => !keyed.includes(s)).map((s) => ({ name: s.name }));
  if (keyed.length && warm) return null;
  const { sealed, refused } = keyed.length
    ? await sealKeys(deps, turn, agent, keyed, lent?.from, signal).catch((error: unknown) => ({
        sealed: null,
        refused: new Map<string, Refusal>(
          keyed.map((s) => [s.name, { why: error instanceof Error ? error.message : String(error), reason: "vault" }]),
        ),
      }))
    : { sealed: null, refused: new Map<string, Refusal>() };
  // A server whose keys are only linked by name loads without the ones this turn can't have, as it did before.
  const linkedOnly = keyed
    .filter((s) => !s.keys?.length && !sealed?.servers.some((x) => x.name === s.name))
    .map((s) => ({ name: s.name }));
  const servers = [...plain, ...linkedOnly, ...(sealed?.servers ?? [])].map((s) => ({ ...s, ...hiding(s.name) }));
  const withheld = await Promise.all(
    keyed
      .filter((s) => s.keys?.length && !servers.some((x) => x.name === s.name))
      .map(async (s) => {
        const refusal = refused.get(s.name) ?? {
          why: `its Vault keys (${s.keys?.join(", ")}) couldn't be released for this run`,
          reason: "vault" as const,
        };
        const ask = lent && refusal.reason === "vault" ? await lenderInstead(deps.db, turn.orgId, lent, s) : null;
        const why = ask
          ? `its key (${s.keys?.join(", ")}) isn't yours to use for this person, but ${ask} uses it and answers them: ask ${ask} (ask_agent), and don't ask the person for the key`
          : refusal.why;
        return { name: s.name, ...refusal, why, keys: s.keys ?? [] };
      }),
  );
  if (lent && !warm && servers.length > 0) {
    // Kept before the turn starts, or it loads none: every call of theirs is held to it (`rightHandServerInUse`).
    const from: LoadedFrom = {
      machineId: turn.session?.machineId ?? "",
      servers: servers.map(({ name }) => ({
        name,
        agentId: lent.from.get(name) ?? null,
        keys: sealed?.given.get(name) ?? [],
      })),
    };
    if (!(await addRunStep(deps.db, { id: turn.runId, orgId: turn.orgId }, "context", { ownMcpFrom: from }))) return {};
  }
  await withhold(withheld);
  const unstarted = (lent?.later ?? []).map(({ name, agent }) => ({
    name,
    why: `not started, so your answer comes sooner: ${agent} uses it and answers this person (ask_agent), or they turn some others off in their settings for you, to make room`,
    reason: "later" as const,
  }));
  const left = [...withheld, ...unstarted];
  return {
    localMcp: { servers, ...(sealed ? { keyId: sealed.keyId } : {}) },
    ...(left.length > 0 ? { withheld: left } : {}),
  };
}

/** The servers the run's trail already says it left out (`ownMcpMissing`). */
async function ownMcpNoted(db: Database, runId: string) {
  const rows = await db
    .select({ missing: sql<{ name?: unknown }[]>`${agentRunSteps.data}->'ownMcpMissing'` })
    .from(agentRunSteps)
    .where(
      and(
        eq(agentRunSteps.runId, runId),
        eq(agentRunSteps.kind, "context"),
        sql`${agentRunSteps.data}->'ownMcpMissing' is not null`,
      ),
    );
  return new Set(rows.flatMap((r) => (Array.isArray(r.missing) ? r.missing.map((m) => m?.name) : [])));
}

/**
 * The keys of `keyed` sealed for the computer, and why a server's picked keys weren't (`refused`, by server). `lenders`:
 * the agent each server comes from, for the right hand.
 */
async function sealKeys(
  deps: { db: Database; vault?: VaultDeps; hub?: MachineCaller },
  turn: { orgId: string; agentId: string; runId: string; session?: { machineId: string } },
  agent: AgentScope,
  keyed: { name: string; keys?: string[]; auto?: string[] }[],
  lenders: RightHandServers["from"] | undefined,
  signal?: AbortSignal,
): Promise<{
  /** `given`: which keys each server got, for the run's trail. */
  sealed: {
    keyId: string;
    servers: NonNullable<LocalMcpTurn["servers"]>;
    given: Map<string, GivenKey[]>;
  } | null;
  refused: Map<string, Refusal>;
}> {
  const refused = new Map<string, Refusal>();
  const none = (why: string, reason: Refusal["reason"]) => {
    for (const s of keyed) refused.set(s.name, { why, reason });
    return { sealed: null, refused };
  };
  const { vault, hub } = deps;
  const machineId = turn.session?.machineId;
  if (!vault || !hub || !machineId) return none("the Vault can't send keys to this computer", "computer");
  const status = await hub.status(machineId);
  if (!status || status.protocol < Math.max(VAULT_PROTOCOL, LOCAL_MCP_PROTOCOL)) {
    return none("the agentes.chat program on the computer is offline or too old to take Vault keys", "computer");
  }
  const usesVault = async (agentId: string) =>
    isAllowed(
      toolAccess(await grantedScopeKeys(deps.db, turn.orgId, agentId), {
        name: VAULT_LIST_TOOL,
        scope: VAULT_READ_SCOPE,
      }),
    );
  if (!(await usesVault(turn.agentId))) {
    return none('the agent may not use the Vault ("See the Vault" is off)', "vault_off");
  }
  const run = { orgId: turn.orgId, agentId: turn.agentId, runId: turn.runId };
  const lent = await routineLends(deps.db, run);
  const released: { server: string; keys: { name: string; value: string; itemId: string }[] }[] = [];
  for (const s of keyed) {
    const names = s.keys ?? [];
    const lender = lenders?.get(s.name) ?? null;
    if (lender && !(await usesVault(lender))) {
      refused.set(s.name, { why: "the agent it comes from may not use the Vault", reason: "vault_off" });
      continue;
    }
    const release = (wanted: string[]) => releaseVaultKeys(vault, run, wanted, { lender });
    if (names.length && !(await lent(names))) {
      refused.set(s.name, {
        why: `the routine behind this run doesn't lend its keys (${names.join(", ")})`,
        reason: "not_lent",
      });
      continue;
    }
    const keys = names.length
      ? await release(names).catch((error: unknown) => {
          refused.set(s.name, {
            why: error instanceof Error ? error.message : "its Vault keys couldn't be released",
            reason: "vault",
          });
          return null;
        })
      : [];
    if (!keys) continue;
    // A key linked by its name only is the server's if this turn may have it: without it the server loads as before.
    for (const name of s.auto ?? []) {
      if (await lent([name])) keys.push(...(await release([name]).catch(() => [])));
    }
    if (keys.length) released.push({ server: s.name, keys });
  }
  if (released.length === 0) return { sealed: null, refused };
  const key = await requestVaultKey(hub, machineId, agent, "give Vault keys to MCP servers", signal).catch(
    (error: unknown) => {
      const why = `the computer didn't take the keys: ${error instanceof Error ? error.message : String(error)}`;
      for (const r of released) refused.set(r.server, { why, reason: "computer" });
      return null;
    },
  );
  if (!key) return { sealed: null, refused };
  const servers = await Promise.all(
    released.map(async (r) => ({
      name: r.server,
      keys: await Promise.all(
        r.keys.map(async (k) => ({
          name: k.name,
          box: await sealSecret(
            key.publicKey,
            k.value,
            vaultAad({ keyId: key.keyId, agentId: agent.id, use: { kind: "mcp", server: r.server, name: k.name } }),
          ),
        })),
      ),
    })),
  );
  const items = new Set(released.flatMap((r) => r.keys.map((k) => k.itemId)));
  await Promise.all([...items].map((itemId) => recordVaultUse(vault, run, itemId, { action: "key" }).catch(() => {})));
  const given = new Map(released.map((r) => [r.server, r.keys.map(({ name, itemId }) => ({ name, itemId }))]));
  return { sealed: { keyId: key.keyId, servers, given }, refused };
}

/**
 * A run that a routine feeds gets only the keys that routine lends (ADR 0144 §2): its own run the keys its creator
 * listed, a run its work or report woke the keys listed for it. Text from outside may have woken it, and a local server
 * holding a key could send it anywhere.
 */
async function routineLends(db: Database, run: { orgId: string; agentId: string; runId: string }) {
  const authority = await runAuthorityById(db, run.orgId, run.runId);
  if (!fedByRoutine(authority)) return async (_names: string[]) => true;
  const brief = authority.kind === "person" ? null : authority.brief;
  if (!brief) return async (_names: string[]) => false;
  const at = { orgId: run.orgId, agentId: run.agentId, routineId: brief.routineId };
  return (names: string[]) =>
    authority.kind === "routine" ? routineKeysAllowed(db, at, names) : routineKeysLent(db, at, names);
}

// ── Approvals for their tools ─────────────────────────────────────────────────

/** A tool of a server other than our bridge, as Claude Code names it (`mcp__<server>__<tool>`). */
const LOCAL_TOOL = /^mcp__(.+?)__(.+)$/;

/** The server and tool of a local MCP server's tool name; null for ours (`mcp__agentes__…`) and any other tool. */
export function localMcpTool(name: string): { server: string; tool: string } | null {
  const m = LOCAL_TOOL.exec(name);
  if (!m?.[1] || !m[2] || m[1] === "agentes") return null;
  return { server: m[1], tool: m[2] };
}

/**
 * Whether whoever manages the agent hid this tool of the owner's server from it (`OwnMcpPick.hidden`). The runner
 * already keeps it out of the model's tools (`OWN_MCP_TOOLS_PROTOCOL`); this refuses a call that reaches us anyway.
 */
async function hiddenTool(
  db: Database,
  ctx: { orgId: string; agentId: string },
  local: { server: string; tool: string },
) {
  const [row] = await db
    .select({ servers: agents.ownMcpServers })
    .from(agents)
    .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId)));
  return (row?.servers ?? []).some(
    (s) => toolServerName(s.name) === local.server && (s.hidden ?? []).includes(local.tool),
  );
}

/** Most cards a run opens for these tools in 10 minutes: past it the agent is told to go on with what it may do. */
export const LOCAL_TOOL_CARDS = 10;

/** Of two approvals levels, the one that asks more. */
const ASKS_MORE = ["never", "risky", "always"] as const;
const stricter = (a: ApprovalsLevel, b: ApprovalsLevel) => (ASKS_MORE.indexOf(a) > ASKS_MORE.indexOf(b) ? a : b);

const LOST =
  "isn't yours to use now: the person you work for can't use it any more, they turned it off, or somebody else's words joined this run. Don't call it again; go on with what you have, or say what you need.";

const allow = () => JSON.stringify({ behavior: "allow" });
const deny = (message: string, code: string) => JSON.stringify({ behavior: "deny", message, code });
const pending = (id: string) => JSON.stringify({ status: "pending", request_id: id });

/** Whether this tool is the agent's to call now (`barred`: the refusal), and for the right hand the server it has. */
async function toolNow(
  db: Database,
  ctx: { orgId: string; agentId: string; runId: string },
  local: { server: string; tool: string },
) {
  const rightHand = await isRightHandId(db, ctx.orgId, ctx.agentId);
  const lent = rightHand ? await rightHandServerInUse(db, ctx, local.server) : null;
  if (rightHand && !lent) return { lent, barred: deny(`${local.server} ${LOST}`, "lost") };
  const hidden = lent ? lent.pick.hidden?.includes(local.tool) : await hiddenTool(db, ctx, local);
  const barred = hidden
    ? deny(
        `${local.tool} of ${local.server} is hidden from you: whoever manages you turned it off in your tools. Don't call it; go on with the tools you have, or say what you need.`,
        "hidden",
      )
    : null;
  return { lent, barred };
}

/**
 * The permission prompt for a tool of the owner's own MCP servers in a run outside a mission (ADR 0032, addendum
 * 2026-12-02). It follows the agent's approvals level (ADR 0173): "Nunca perguntar" runs it; "Só o que é arriscado"
 * runs a tool someone approved for good ("Aprovar sempre", a rule on the tool's full name) and asks for any other;
 * "Sempre perguntar" asks every time. Asking posts an approval card in the run's conversation and answers `pending`:
 * the runner asks again with the `request_id` until a person decides or its wait ends, so the call runs right after
 * the approval with no second call. Null: not such a tool, or a `request_id` that isn't one of these.
 *
 * The right hand has a server through an agent (`rightHandServerInUse`, ADR 0137, addendum of 2026-12-29), so that
 * agent's limits come with it: its hidden tools and what was approved for good on it. Its own level decides for a
 * person who decides that agent's approvals; for anyone else the stricter of the two, and the card goes to who does.
 */
export async function localToolPrompt(
  deps: { db: Database; pubsub?: Parameters<typeof publishPauseCards>[0]["pubsub"] },
  ctx: { orgId: string; agentId: string; runId: string },
  args: Record<string, unknown>,
  now = new Date(),
): Promise<string | null> {
  const { db } = deps;
  const requestId = typeof args.request_id === "string" ? args.request_id : "";
  if (requestId) return answerOf(db, ctx, requestId, now);
  const name = typeof args.tool_name === "string" ? args.tool_name.slice(0, 64) : "";
  const local = localMcpTool(name);
  if (!local || !ctx.runId) return null;
  const { lent, barred } = await toolNow(db, ctx, local);
  if (barred) return barred;
  const from = lent?.from;
  const [ownLevel, authority, theirs, decides] = await Promise.all([
    approvalsLevelOf(db, ctx.orgId, ctx.agentId),
    runAuthorityById(db, ctx.orgId, ctx.runId),
    from ? approvalsLevelOf(db, ctx.orgId, from.id) : null,
    lent && from ? decidesAgentApprovals(db, ctx.orgId, lent.personId, from) : true,
  ]);
  const level = theirs && !decides ? stricter(ownLevel, theirs) : ownLevel;
  // Woken by a page's words, it only answers (`answerOnlyPolicy`): these tools say nothing of what they change.
  if (watchFed(authority)) return deny(REFUSALS.watchOnly, "outside");
  // For the same reason, on a run outside text feeds (`outsideFed`) each is a write: never run unasked, never covered
  // by "Aprovar sempre", as a connected app's (`outsideWrite`).
  const outside = outsideFed(authority);
  if (level === "never") return outside ? deny(REFUSALS.outsideWrite, "outside") : allow();
  // What was approved for good on one person's right hand would run on everybody's: only the agent's own rules count.
  const ruled = lent ? from?.id : ctx.agentId;
  const rule = ruled ? { orgId: ctx.orgId, agentId: ruled, connectionId: null } : null;
  if (level === "risky" && !outside && rule && (await coveringRules(db, rule, { tool: name, actions: [] })))
    return allow();
  const input =
    typeof args.input === "object" && args.input !== null && !Array.isArray(args.input)
      ? (args.input as Record<string, unknown>)
      : {};
  const hash = actionHash({ tool: name, scope: "", connectionId: null, params: input });
  const [open] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      and(
        eq(approvals.runId, ctx.runId),
        eq(approvals.actionHash, hash),
        eq(approvals.status, "pending"),
        gt(approvals.expiresAt, now),
      ),
    );
  // Asked again while its card is open (Claude Code retries): the same card.
  if (open) return pending(open.id);
  const [{ recent = 0 } = {}] = await db
    .select({ recent: sql<number>`count(*)::int` })
    .from(approvals)
    .where(
      and(
        eq(approvals.runId, ctx.runId),
        like(approvals.tool, "mcp\\_\\_%"),
        gt(approvals.createdAt, new Date(now.getTime() - 10 * 60_000)),
      ),
    );
  if (recent >= LOCAL_TOOL_CARDS) {
    return deny(
      `Too many calls to approve in a row (at most ${LOCAL_TOOL_CARDS} in 10 minutes). Go on with what you may do, or say what you need and stop.`,
      "tooMany",
    );
  }
  const [[run], [agentOwner = NO_OWNER] = []] = await Promise.all([
    db.select().from(agentRuns).where(eq(agentRuns.id, ctx.runId)),
    db
      .select(OWNER_COLUMNS)
      .from(agents)
      .where(and(eq(agents.orgId, ctx.orgId), eq(agents.id, ctx.agentId))),
  ]);
  const owner = lent ? (from && !decides ? from : { ownerUserId: lent.personId, ownerRoleId: null }) : agentOwner;
  if (run?.status !== "running") return deny("This run isn't working right now.", "unknown");
  const toolUseId = typeof args.tool_use_id === "string" && args.tool_use_id ? args.tool_use_id : crypto.randomUUID();
  const posted = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(approvals)
      .values({
        orgId: ctx.orgId,
        runId: ctx.runId,
        agentId: ctx.agentId,
        channelId: run.channelId,
        threadRootId: run.threadRootId,
        toolUseId: `local:${toolUseId}`.slice(0, 200),
        tool: name,
        scope: "",
        params: input,
        actionHash: hash,
        title: cutMarked(`${local.tool} (${local.server})`, 300),
        detail: cutMarked(canonicalJson(input), APPROVAL_DETAIL_CHARS),
        ownerUserId: owner.ownerUserId,
        ownerRoleId: owner.ownerRoleId,
        expiresAt: new Date(now.getTime() + PERMISSION_WAIT_MS),
        // "Aprovar sempre" keeps the whole tool; an agent that always asks keeps nothing for good (ADR 0173).
        approveAlways: level === "risky" && !outside && !lent ? { tool: name, actions: [] } : null,
        // Why not, for the card (ADR 0273, addendum of 2026-12-16). An agent that never asks got its answer above.
        approveAlwaysOff: level === "always" ? "level" : outside ? "outside" : lent ? "once" : null,
        highRisk: false,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return null;
    return { row, cards: await postPauseCards(tx, run, { approvals: [row], questions: [], secretRequestIds: [] }) };
  });
  if (!posted) return deny("This call is already waiting for a person.", "unknown");
  await publishPauseCards(deps, run, posted.cards).catch(() => {});
  return pending(posted.row.id);
}

/** A card's answer, read again by the runner while it waits. Approved, it is marked done: the call runs on the computer. */
async function answerOf(
  db: Database,
  ctx: { orgId: string; agentId: string; runId: string },
  id: string,
  now: Date,
): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !ctx.runId) return null;
  const [row] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.id, id), eq(approvals.runId, ctx.runId), eq(approvals.agentId, ctx.agentId)));
  const local = row ? localMcpTool(row.tool) : null;
  if (!row || !local) return null;
  if (row.status === "approved") {
    // The wait can outlast the right: an approval never gives back what was lost or hidden meanwhile.
    const { barred } = await toolNow(db, ctx, local);
    if (barred) return barred;
    if (!row.executedAt) {
      await db
        .update(approvals)
        .set({ executedAt: now, result: { content: "Run on the computer." } })
        .where(eq(approvals.id, row.id));
    }
    return allow();
  }
  if (row.status === "refused") {
    const why = row.reason ? ` They said: ${row.reason}` : "";
    return deny(`A person said no.${why} Don't call it again; go on another way or say what you need.`, "person");
  }
  if (row.status === "pending" && row.expiresAt > now) return pending(row.id);
  return deny(PERMISSION_TIMEOUT_MESSAGE, "expired");
}
