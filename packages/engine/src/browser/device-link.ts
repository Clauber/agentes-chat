import type { PubSub } from "@agenteschat/adapters";
import {
  BROWSER_PROTOCOL,
  type BrowserAnswer,
  type BrowserMiss,
  type BrowserMore,
  type BrowserOffer,
  browserSite,
  DEVICE_LIMITS,
  type PlanFeed,
} from "@agenteschat/adapters/browser-device";
import { and, type Database, eq, gt, inArray, isNotNull, isNull, lt, or, schema, sql } from "@agenteschat/db";
import { UUID } from "../authority";
import { RUN_CANCEL_TOPIC } from "../cancel";
import { aesGcmDecrypt, aesGcmEncrypt, deriveSecret } from "../crypto";
import { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } from "../errors";
import type { Judge } from "../judge";
import { ownerOnlyPerson } from "../personal-use";
import type { TargetCache } from "../screen/targets";
import { assertCanWork } from "../standing";
import type { ToolContext } from "../tools/types";
import { meantControl } from "./device-find";
import { lookForColleagues } from "./device-wait";
import {
  BROWSER_STALE_MS,
  type BrowserDeviceDeps,
  type BrowserDeviceRow,
  browserDeviceTopic,
  browserDeviceView,
  notifyBrowser,
  pairedBrowser,
} from "./devices";

const {
  browserDevices: devices,
  browserDeviceGrants: grants,
  browserDeviceCalls: calls,
  channels,
  agentRuns,
  agents,
  messages,
} = schema;
type Call = typeof calls.$inferSelect;
type Run = Pick<ToolContext, "orgId" | "agentId" | "runId">;
export interface BrowserLinkDeps extends BrowserDeviceDeps {
  secret: string;
}

type Request = BrowserOffer["command"];
/** `before`: what its agent was told while the steps after that were still being done. */
type Reply = BrowserAnswer & { before?: string };

/** Keep the waiting command and its answer opaque even to a database dump. Each direction has its own binding. */
function box(secret: string, c: Pick<Call, "id" | "orgId" | "deviceId" | "runId" | "agentId">) {
  const key = Buffer.from(deriveSecret(secret, "browser-device-calls"), "hex");
  const aad = [c.orgId, c.deviceId, c.agentId, c.runId, c.id].join("/");
  return {
    seal: (kind: "request" | "reply", data: Reply | Request) =>
      aesGcmEncrypt(key, Buffer.from(JSON.stringify(data)), `${aad}/${kind}`),
    open: <T>(kind: "request" | "reply", data: string): T =>
      JSON.parse(aesGcmDecrypt(key, data, `${aad}/${kind}`).toString("utf8")),
  };
}

/**
 * Only a person's own request in their private DM. Resolve both the requester and the agent from the stored run.
 * `granted` false: the person's paired, unpaused browsers this agent has no grant on yet (`request_permission` offers
 * them), under the same conditions.
 */
export async function browsersForRun(db: Database, ctx: Run, deviceId?: string, granted = true) {
  const { orgId, agentId, runId } = ctx;
  if (!UUID.test(runId) || !UUID.test(agentId) || !UUID.test(orgId)) return [];
  const rows = await db
    .select({
      device: devices,
      domains: agents.browserAllowedDomains,
      agentName: agents.name,
      /** The browser whose panel sent the request, with the tab it names. */
      sentFrom: sql<string | null>`${messages.meta} ->> 'browser'`,
    })
    .from(devices)
    .leftJoin(grants, and(eq(grants.orgId, orgId), eq(grants.deviceId, devices.id), eq(grants.agentId, agentId)))
    .innerJoin(agents, and(eq(agents.orgId, orgId), eq(agents.id, agentId), isNull(agents.archivedAt)))
    .innerJoin(agentRuns, and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, runId), eq(agentRuns.agentId, agentId)))
    .innerJoin(channels, and(eq(channels.orgId, orgId), eq(channels.id, agentRuns.channelId)))
    .innerJoin(
      messages,
      and(eq(messages.orgId, orgId), eq(messages.channelId, channels.id), eq(messages.id, agentRuns.triggerMessageId)),
    )
    .where(
      and(
        eq(devices.orgId, orgId),
        // A code's grants wait for the browser it is for.
        isNull(devices.pairExpiresAt),
        granted ? isNotNull(grants.agentId) : and(isNull(grants.agentId), eq(devices.paused, false)),
        deviceId ? eq(devices.id, deviceId) : undefined,
        eq(channels.kind, "dm"),
        eq(channels.dmKey, sql`'a:' || ${agents.id}::text || '|u:' || ${devices.ownerUserId}`),
        eq(messages.authorType, "person"),
        eq(messages.authorUserId, devices.ownerUserId),
        eq(messages.origin, "app"),
        isNull(messages.deletedAt),
        eq(agentRuns.background, false),
        eq(agentRuns.status, "running"),
      ),
    )
    .orderBy(devices.createdAt);
  const first = rows[0];
  if (!first || (await ownerOnlyPerson({ db, orgId, agentId, runId })) !== first.device.ownerUserId) return [];
  return rows;
}

export type RunBrowser = Awaited<ReturnType<typeof browsersForRun>>[number];

/** A reading this old no longer says how the page is. */
const READING_MS = 8_000;
/**
 * The page beside a request, as the browser read it for this agent while the person sent that: the run it starts has
 * it before it asks (`openPageNow`), and nobody waits for one more way there and back (ADR 0341 §7). Kept as an
 * answered call of that run, under the run's own id, so there is one and it goes with the first look.
 */
export async function keepReading(
  { db, secret }: Pick<BrowserLinkDeps, "db" | "secret">,
  { id: deviceId, orgId }: BrowserDeviceRow,
  { agentId, messageId, tab, url }: { agentId: string; messageId: string; tab: string; url: string },
  text: string,
) {
  const [run] = await db
    .select({ id: agentRuns.id, domains: agents.browserAllowedDomains })
    .from(agentRuns)
    .innerJoin(agents, and(eq(agents.orgId, orgId), eq(agents.id, agentRuns.agentId)))
    .where(and(eq(agentRuns.orgId, orgId), eq(agentRuns.agentId, agentId), eq(agentRuns.triggerMessageId, messageId)));
  if (!run || !browserSite(url, run.domains)) return;
  const ids = { orgId, agentId, runId: run.id, id: run.id, deviceId };
  const crypt = box(secret, ids);
  await db
    .insert(calls)
    .values({
      ...ids,
      state: "done",
      command: crypt.seal("request", { action: "read", tab }),
      reply: crypt.seal("reply", { ok: true, text }),
      expiresAt: new Date(Date.now() + READING_MS),
    })
    .onConflictDoNothing();
}
/** That reading, once, for a run that asks for just that page. */
async function keptReading({ db, secret }: BrowserLinkDeps, ids: Run & { deviceId: string }, command: Request) {
  const [step, another] = command.action === "plan" && !command.open ? command.steps : [];
  if (step?.action !== "read" || another || step.on !== undefined || step.ref !== undefined) return;
  const own = { ...ids, id: ids.runId };
  const [row] = await db
    .delete(calls)
    .where(and(eq(calls.orgId, ids.orgId), eq(calls.id, own.id), eq(calls.deviceId, ids.deviceId)))
    .returning();
  if (!row?.reply || row.expiresAt.getTime() < Date.now()) return;
  const crypt = box(secret, own);
  const kept = crypt.open<Request>("request", row.command);
  return "tab" in kept && kept.tab === step.tab ? crypt.open<BrowserAnswer>("reply", row.reply) : undefined;
}

const gone = () => new ConflictError("This browser request is no longer active");

/** Rechecked when offering the action and again after any local permission prompt. */
async function permit(deps: BrowserLinkDeps, call: Call, device: BrowserDeviceRow) {
  const [[target], browser] = await Promise.all([
    browsersForRun(deps.db, call, call.deviceId),
    pairedBrowser(deps.db, device),
    assertCanWork(deps.db, call.orgId, call.agentId),
  ]);
  if (!target || target.device.paused) throw gone();
  if (!browser.agents.some((a) => a.id === call.agentId)) throw new ForbiddenError();
  const command = box(deps.secret, call).open<Request>("request", call.command);
  const { domains, agentName } = target;
  if (!sitesAllowed(command, domains)) throw new ForbiddenError("This site isn't allowed");
  return { command, domains, agentName };
}

/** Whether an agent may go where a step leads. The extension checks it again there. */
export const siteAllowed = (step: object, domains: string[] | null) =>
  !("url" in step) || (typeof step.url === "string" && !!browserSite(step.url, domains));
const sitesAllowed = (command: Request, domains: string[] | null) =>
  (command.action === "plan" ? command.steps : [command]).every((step) => siteAllowed(step, domains));

/** Subscribe before reading, so even an answer between the read and the wait wakes the caller. `id`: only its answer. */
function wakeOnChange(
  pubsub: PubSub,
  deviceId: string,
  waitingFor: "call" | "answer",
  signal?: AbortSignal,
  id?: string,
) {
  let wake: (() => void) | undefined;
  let changed = false;
  let regranted = false;
  const notify = () => {
    changed = true;
    wake?.();
  };
  // A reply wakes the agent, never the extension's next poll. Grant changes must wake both.
  const off = pubsub.subscribe(browserDeviceTopic(deviceId), ({ type, call }) => {
    if ((type === waitingFor && (!id || call === undefined || call === id)) || type === "changed") {
      regranted ||= type === "changed";
      notify();
    }
  });
  signal?.addEventListener("abort", notify);
  return {
    notify,
    /** Who may use the browser changed meanwhile. */
    get regranted() {
      return regranted;
    },
    /** Until something changes, for at most this long. False: no time is left. */
    async wait(ms: number) {
      if (!changed && !signal?.aborted && ms > 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, ms);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      changed = false;
      wake = undefined;
      return ms > 0;
    },
    dispose() {
      off();
      signal?.removeEventListener("abort", notify);
    },
  };
}

const signalDevice = ({ pubsub }: BrowserDeviceDeps, deviceId: string, type: "call" | "answer", call?: string) =>
  pubsub.publish(browserDeviceTopic(deviceId), { type, ...(call ? { call } : {}) }).catch(() => {});

const expired = { ok: false, text: "This browser action stopped or expired. Check the tab before trying it again." };

/**
 * Work for a person's browser, answered. Any number at once, from one agent or several (ADR 0341 §7). `found`: the
 * browser as the caller just read it for this run. The extension's own request checks it all again before it gets it.
 * `feed`: the plan's steps, while the agent still writes them.
 */
export async function callPersonalBrowser(
  deps: BrowserLinkDeps,
  ctx: Run & Pick<ToolContext, "onItsWay" | "signal">,
  deviceId: string,
  command: Request,
  found?: RunBrowser,
  feed?: PlanFeed,
): Promise<BrowserAnswer> {
  if (ctx.signal?.aborted) return expired;
  const target = found ?? (await browsersForRun(deps.db, ctx, deviceId))[0];
  if (!target) return { ok: false, text: "This browser isn't shared with you here." };
  if (target.device.paused || !browserDeviceView(target.device, []).online)
    return { ok: false, text: "The person's browser is paused or offline. Ask them to reconnect or resume it." };
  if (!sitesAllowed(command, target.domains)) return { ok: false, text: "This site isn't allowed." };

  const { orgId, agentId, runId } = ctx;
  const kept = await keptReading(deps, { orgId, agentId, runId, deviceId }, command);
  if (kept) return kept;
  const id = Bun.randomUUIDv7();
  const ids = { orgId, agentId, runId, id, deviceId };
  const crypt = box(deps.secret, ids);
  const { db } = deps;
  const onCall = and(eq(calls.orgId, orgId), eq(calls.id, id));
  const waiter = wakeOnChange(deps.pubsub, deviceId, "answer", ctx.signal, id);
  let answered = false;
  let begun = false;
  let stopped = false;
  /** Answered with steps still being done: the call stays until they are. */
  let going = false;
  // The extension hears that a plan under way was called off, and stops it between two steps.
  const callOff = async () => {
    await db.delete(calls).where(onCall);
    void signalDevice(deps, deviceId, "call");
  };
  // A run a computer thinks for has no signal here: stopped by a person, what it left in the browser stops with it.
  const offStop = deps.pubsub.subscribe(RUN_CANCEL_TOPIC, (event) => {
    if (event.runId !== runId) return;
    stopped = true;
    if (going) void callOff().catch(() => {});
    waiter.notify();
  });
  const over = () => stopped || ctx.signal?.aborted;
  /** What the extension was given of a plan that is still being written. */
  let sent = command.action === "plan" ? { steps: command.steps.length, open: command.open === true } : null;
  const follow = async () => {
    while (feed?.open && !answered && !over()) {
      await feed.changed();
      waiter.notify();
    }
  };
  const grow = async () => {
    if (!feed || !sent || command.action !== "plan") return;
    const { steps, open } = feed;
    if (steps.length === sent.steps && open === sent.open) return;
    const { open: _, ...plan } = command;
    const next = { ...plan, steps: [...steps], ...(open ? { open } : {}) };
    sent = { steps: next.steps.length, open };
    await db
      .update(calls)
      .set({ command: crypt.seal("request", next) })
      .where(onCall);
    void signalDevice(deps, deviceId, "call");
  };
  void follow();
  /** Nobody knows how far the browser got with what it had taken. */
  const cut = async () => {
    const [row] = await db.select({ state: calls.state }).from(calls).where(onCall);
    return begun || row?.state === "started" ? { ...expired, partly: true } : expired;
  };
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 120_000);
  try {
    await db.delete(calls).where(and(eq(calls.orgId, orgId), eq(calls.deviceId, deviceId), lt(calls.expiresAt, now)));
    await db.insert(calls).values({ ...ids, command: crypt.seal("request", command), expiresAt });
    void signalDevice(deps, deviceId, "call");
    ctx.onItsWay?.();
    while (!over() && Date.now() < expiresAt.getTime()) {
      const [row] = await db.select({ reply: calls.reply, state: calls.state }).from(calls).where(onCall);
      answered = !row || !!row.reply;
      begun ||= row?.state === "started";
      if (!row) return await cut();
      if (row.reply) {
        const { before, ...answer } = crypt.open<Reply>("reply", row.reply);
        going = row.state === "going";
        return before === undefined ? answer : { ...answer, text: [before, answer.text].filter(Boolean).join("\n") };
      }
      await grow();
      // If an instance missed a NOTIFY it can still recover the result.
      await waiter.wait(Math.min(3000, expiresAt.getTime() - Date.now()));
    }
    return await cut();
  } finally {
    waiter.dispose();
    if (going) setTimeout(offStop, expiresAt.getTime() - Date.now()).unref();
    else {
      offStop();
      // What came of the calls before it is in this one's answer: the browser did them first.
      const before = and(
        eq(calls.orgId, orgId),
        eq(calls.runId, runId),
        eq(calls.deviceId, deviceId),
        lt(calls.id, id),
      );
      if (answered) await db.delete(calls).where(or(onCall, and(before, eq(calls.state, "over"))));
      else await callOff();
    }
  }
}

/** The steps a run left under way in a browser are over well before this, however many. */
const LEFT_MS = 45_000;
/** A browser that is there has asked for work again before this. */
const SILENT_MS = 30_000;
/**
 * A run about to end: waits for the steps its agent was answered about before they were done. `undone`: what came to
 * nothing of them, "" when nothing did. `lost`: nobody will hear how they ended, as its browser was closed or its
 * computer sleeps. Those are called off, so none is done once nobody expects it.
 */
export async function leftInBrowser(deps: BrowserLinkDeps, { orgId, runId, signal }: Run & { signal?: AbortSignal }) {
  const { db } = deps;
  const mine = and(eq(calls.orgId, orgId), eq(calls.runId, runId), inArray(calls.state, ["going", "over"]));
  const look = () =>
    db
      .select({ call: calls, seen: devices.lastSeenAt })
      .from(calls)
      .innerJoin(devices, and(eq(devices.orgId, orgId), eq(devices.id, calls.deviceId)))
      .where(mine)
      .orderBy(calls.id);
  let rows = await look();
  const [first] = rows;
  if (!first) return { undone: "", lost: false };
  const waiter = wakeOnChange(deps.pubsub, first.call.deviceId, "answer", signal);
  try {
    const end = Date.now() + LEFT_MS;
    while (true) {
      rows = await look();
      const now = Date.now();
      const busy = rows.some(
        ({ call, seen }) =>
          call.state === "going" && call.expiresAt.getTime() > now && (seen?.getTime() ?? 0) > now - SILENT_MS,
      );
      if (!busy || signal?.aborted || !(await waiter.wait(Math.min(1_000, end - now)))) break;
    }
  } finally {
    waiter.dispose();
  }
  // Stopped, or taken over by another worker: whoever goes on with it hears of them.
  if (signal?.aborted) return { undone: "", lost: false };
  await db.delete(calls).where(mine);
  // The last one of each browser says it for those before it.
  const last = [...new Map(rows.map(({ call }) => [call.deviceId, call])).values()];
  const lost = last.filter(({ state }) => state === "going");
  for (const { deviceId } of lost) void signalDevice(deps, deviceId, "call");
  const said = last.map((row) =>
    row.reply && row.state === "over" ? box(deps.secret, row).open<Reply>("reply", row.reply).text : "",
  );
  return { undone: said.filter(Boolean).join("\n"), lost: lost.length > 0 };
}

const forDevice = (device: BrowserDeviceRow) =>
  and(eq(calls.orgId, device.orgId), eq(calls.deviceId, device.id), gt(calls.expiresAt, new Date()));
const underWay = inArray(calls.state, ["started", "going"]);

export interface BrowserPoll {
  wait?: boolean;
  /** What the extension speaks (`BROWSER_PROTOCOL`). Absent: a version before plans. */
  protocol?: number;
  /** The plans it is on now, so the answer says which of them were called off. */
  running?: string[];
  /** Of those whose agent is still writing them: how many steps it has. */
  have?: Record<string, number>;
}
export interface BrowserWork {
  offers: BrowserOffer[];
  ended: string[];
  more: BrowserMore[];
}

/** The extension polls below Chromium's worker idle limit. Neither end replays a command after a lost reply. */
export async function pollPersonalBrowser(
  deps: BrowserLinkDeps,
  device: BrowserDeviceRow,
  { wait = true, protocol = 1, running = [], have = {} }: BrowserPoll = {},
  signal?: AbortSignal,
): Promise<BrowserWork> {
  const { db } = deps;
  const plans = protocol >= BROWSER_PROTOCOL;
  const waiter = wakeOnChange(deps.pubsub, device.id, "call", signal);
  try {
    const [live] = await db
      .update(devices)
      .set({ lastSeenAt: new Date(), protocol: Math.min(protocol, BROWSER_PROTOCOL) })
      .where(and(eq(devices.id, device.id), eq(devices.orgId, device.orgId), eq(devices.tokenHash, device.tokenHash)))
      .returning();
    if (!live) throw new UnauthorizedError();
    if (!device.lastSeenAt || device.lastSeenAt.getTime() < Date.now() - BROWSER_STALE_MS)
      void notifyBrowser(deps, live);
    const mine = forDevice(live);
    /** Steps written since it last asked, for a plan it is on. */
    const added = (call: Call): BrowserMore[] => {
      const steps = have[call.id];
      if (steps === undefined || live.paused) return [];
      const command = box(deps.secret, call).open<Request>("request", call.command);
      if (command.action !== "plan" || (command.open && command.steps.length <= steps)) return [];
      return [{ id: call.id, steps: command.steps.slice(steps), open: command.open === true }];
    };
    const look = async () => {
      const [taken, still] = await Promise.all([
        live.paused ? [] : plans ? takeAll() : takeOne(),
        running.length
          ? db
              .select()
              .from(calls)
              .where(and(mine, inArray(calls.id, running)))
          : [],
      ]);
      return { taken, ended: running.filter((id) => !still.some((r) => r.id === id)), more: still.flatMap(added) };
    };
    const takeAll = () =>
      db
        .update(calls)
        .set({ state: "started" })
        .where(and(mine, eq(calls.state, "pending")))
        .returning();
    /** An extension from before plans refuses a second command while it is on one, so the others wait here. */
    const takeOne = async () => {
      const [busy] = await db
        .select({ id: calls.id })
        .from(calls)
        .where(and(mine, inArray(calls.state, ["offered", "started"])))
        .limit(1);
      if (busy) return [];
      const next = db
        .select({ id: calls.id })
        .from(calls)
        .where(and(mine, eq(calls.state, "pending")))
        .orderBy(calls.id)
        .limit(1);
      return db
        .update(calls)
        .set({ state: "offered" })
        .where(and(mine, eq(calls.state, "pending"), inArray(calls.id, next)))
        .returning();
    };
    let { taken, ended, more } = await look();
    const end = Date.now() + 18_000;
    const quiet = () => !taken.length && !ended.length && !more.length && !waiter.regranted;
    while (wait && quiet() && !signal?.aborted && Date.now() < end) {
      await waiter.wait(end - Date.now());
      if (!signal?.aborted) ({ taken, ended, more } = await look());
    }
    const offers = await Promise.all(
      taken.map(async (call): Promise<BrowserOffer | null> => {
        try {
          const { id, agentId, expiresAt } = call;
          return { id, run: call.runId, agentId, expiresAt: expiresAt.getTime(), ...(await permit(deps, call, live)) };
        } catch {
          await db.delete(calls).where(and(eq(calls.orgId, device.orgId), eq(calls.id, call.id)));
          void signalDevice(deps, live.id, "answer", call.id);
          return null;
        }
      }),
    );
    return { offers: offers.filter((o) => o !== null), ended, more };
  } finally {
    waiter.dispose();
  }
}

/**
 * The go-ahead again, right before acting: once for a command from before plans, and for a plan after a person was
 * asked something in the panel.
 */
export async function beginBrowserAction(deps: BrowserLinkDeps, device: BrowserDeviceRow, id: string) {
  const [call] = await deps.db
    .select()
    .from(calls)
    .where(and(forDevice(device), eq(calls.id, id), inArray(calls.state, ["offered", "started"])));
  if (!call) throw gone();
  const { domains, command } = await permit(deps, call, device);
  if (command.action === "plan") return { domains };
  const [started] = await deps.db
    .update(calls)
    .set({ state: "started" })
    .where(and(forDevice(device), eq(calls.id, id), eq(calls.state, "offered")))
    .returning({ id: calls.id });
  if (!started) throw gone();
  return { domains };
}

/** Which control a step of a plan under way means, when the page has none so called (`meantControl`). */
export async function findBrowserControl(
  deps: BrowserLinkDeps & { judge?: Judge; cache: TargetCache },
  device: BrowserDeviceRow,
  id: string,
  miss: BrowserMiss,
) {
  const [call] = await deps.db
    .select()
    .from(calls)
    .where(and(forDevice(device), eq(calls.id, id), underWay));
  if (!call) throw gone();
  const command = box(deps.secret, call).open<Request>("request", call.command);
  if (command.action !== "plan" || !command.ask || !deps.judge) return;
  return meantControl({ judge: deps.judge, cache: deps.cache, ...call }, command.steps[miss.step], miss);
}

/** A plan under way got to a line that waits for its agent's colleagues: how that stands now. */
export async function waitInBrowserPlan(
  deps: BrowserLinkDeps,
  device: BrowserDeviceRow,
  { id, step, told }: { id: string; step: number; told?: string[] },
) {
  const [call] = await deps.db
    .select()
    .from(calls)
    .where(and(forDevice(device), eq(calls.id, id), underWay));
  if (!call) throw gone();
  const command = box(deps.secret, call).open<Request>("request", call.command);
  if (command.action !== "plan" || !command.steps[step]?.team) throw new ValidationError("Unexpected wait");
  return lookForColleagues({ db: deps.db, ...call }, command.steps, step, told);
}

export async function answerBrowserAction(
  deps: BrowserLinkDeps,
  device: BrowserDeviceRow,
  id: string,
  answer: BrowserAnswer,
) {
  const { going, hold } = answer;
  const state = going ? eq(calls.state, "started") : answer.ok ? underWay : or(underWay, eq(calls.state, "offered"));
  const [call] = await deps.db
    .select()
    .from(calls)
    .where(and(forDevice(device), eq(calls.id, id), state));
  if (!call) throw gone();
  const crypt = box(deps.secret, call);
  const command = crypt.open<Request>("request", call.command);
  const plan = command.action === "plan" ? command : null;
  if (going && (!answer.ok || !plan)) throw new ValidationError("Unexpected answer");
  if (hold && (answer.ok || !plan || hold.step >= plan.steps.length)) throw new ValidationError("Unexpected decision");
  const pictures = plan ? plan.steps.some((s) => s.action === "screenshot") : command.action === "screenshot";
  if (answer.image !== undefined && (!answer.ok || !pictures)) throw new ValidationError("Unexpected image");
  if (answer.text.length > DEVICE_LIMITS.text) throw new ValidationError("The answer is too long");
  if (answer.ok) await permit(deps, call, device);
  const before = call.reply ? crypt.open<Reply>("reply", call.reply).text : undefined;
  const [done] = await deps.db
    .update(calls)
    .set({
      state: going ? "going" : before === undefined ? "done" : "over",
      reply: crypt.seal("reply", { ...answer, before }),
    })
    .where(and(forDevice(device), eq(calls.id, id), state))
    .returning({ id: calls.id });
  if (!done) throw gone();
  await signalDevice(deps, device.id, "answer", id);
  // The next one waits for this one there (`takeOne`).
  if (!plan) await signalDevice(deps, device.id, "call");
}
