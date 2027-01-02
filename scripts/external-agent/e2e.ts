/**
 * An existing Hermes agent in agentes.chat, end to end: the built web app in Chrome, the real server, and the real
 * Hermes gateway with `tools/hermes-plugin/agentes` in a disposable profile. No network, no real account, no real
 * model (`model.ts` stands in for it and only repeats what reached it).
 *
 *   bun run --cwd apps/web build
 *   HERMES_BIN=<hermes checkout>/.venv/bin/hermes bun run check:external-agent --out <dir> [--part <name>]
 *
 * Parts: routes, boundaries, recovery, reports, stops, nothing, words, claims. Each is a world of its own on ports of its
 * own, so they can run at the same time. Each criterion leaves a receipt, `criterion-<n>.json`, with the commit it ran on.
 * `FFMPEG_BIN` (with VP9; Playwright's will do) also leaves `routes.webm`.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { CHANGES, NAMES_ANOTHER, ORDERS, TEXTS, UNCLEAR } from "./model";
import { pinHermes, pinWeb } from "./pins";
import { criterion } from "./receipts";
import { openScreen } from "./screen";
import { createWorld, type Message, until, type World } from "./world";

const option = (name: string) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const out = resolve(option("--out") ?? "external-agent-out");
const only = option("--part");
const hermesBin = process.env.HERMES_BIN ?? "";
if (!existsSync(hermesBin)) throw new Error("Set HERMES_BIN to the `hermes` program of the version to check");
const webDir = join(import.meta.dir, "../../apps/web/dist");
if (!existsSync(join(webDir, "index.html"))) throw new Error("Build apps/web first");
mkdirSync(out, { recursive: true });
pinHermes(hermesBin, out);

const PARTS = { routes, boundaries, recovery, reports, stops, nothing, words, claims };
const PORTS = {
  routes: 3971,
  boundaries: 3975,
  recovery: 3979,
  reports: 3983,
  nothing: 3987,
  words: 3991,
  claims: 3995,
  stops: 3999,
};
type Part = keyof typeof PARTS;
if (only && !(only in PARTS)) throw new Error(`--part ${only}: ${Object.keys(PARTS).join(", ")}`);

type Receipt = Parameters<Parameters<typeof criterion>[3]>[0];
type Tab = Awaited<ReturnType<typeof openScreen>>["tab"];
const said = (m: Message | undefined) => m?.body ?? "";
const CHOICE = (words: string) =>
  `[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.includes(${JSON.stringify(words)}))`;

// Recent threads come first and can contain the agent's name. Only recent entries have a time in the trail.
const HARBOR_DM = `[...document.querySelectorAll('.ac-palette__item[role=option]')].find((o) =>
  o.querySelector('[data-kind=agent]') && !o.querySelector('.ac-palette__trail') &&
  o.querySelector('.ac-palette__label')?.textContent === 'Harbor')`;

/** The app that the browser shows was built from this commit: kept in `file`, with the digest of the build. */
async function builtHere(r: Receipt, tab: Tab, origin: string, file: string) {
  const loaded = await tab.run<string[]>(
    "[...document.querySelectorAll('script[src], link[rel=modulepreload], link[rel=stylesheet]')].map((e) => new URL(e.src || e.href)).filter((u) => u.origin === location.origin && u.pathname.startsWith('/assets/')).map((u) => u.pathname)",
  );
  const web = await pinWeb(webDir, origin, loaded);
  writeFileSync(r.evidence(file), JSON.stringify(web, null, 2));
  r.check("the app was built from the files of this commit", web.compared > 1000 && web.other.length === 0, {
    digest: web.digest,
    builtAt: web.builtAt,
    compared: web.compared,
    other: web.other,
  });
  r.check("what the browser loaded is that build", web.served.length > 0 && web.served.every((f) => f.asBuilt), {
    loaded: web.served.length,
  });
}
/** Criteria 1 to 3: a person picks the agent in the app's own pickers, in a thread and in a DM. */
async function routes(w: World): Promise<boolean[]> {
  // Something to have a thread on, written before Mara comes.
  const root = await w.say(w.owner, "Shift notes for today");
  const screen = await openScreen(w.origin, w.mara.cookie());
  const { tab } = screen;
  const at = `${w.origin}/org/${w.orgId}`;
  /** The newest of the agent's messages on screen: who it is shown as, and its words. */
  const shown = (id: string) =>
    tab.run<{ name: string; text: string; via: boolean } | null>(`(() => {
      const row = [...document.querySelectorAll('.ac-msg[data-message-id="${id}"]')].at(-1);
      if (!row) return null;
      return { name: row.querySelector('.ac-msg__name')?.textContent.trim() ?? '',
        text: row.querySelector('.ac-msg__text')?.innerText.trim() ?? '', via: Boolean(row.querySelector('.ac-msg__via')) };
    })()`);
  const field = (id: string) => `document.getElementById('composer-${id}')`;
  /** The DM's own box: the page also holds a hidden one, and the channel's until the DM is drawn. */
  const DM_BOX = `[...document.querySelectorAll('textarea')].find((e) => e.offsetHeight > 0 && e.id !== 'composer-${w.channelId}')`;
  const pictures: string[] = [];
  const shot = async (file: string) => {
    await tab.shot(join(out, file));
    pictures.push(file);
  };
  /** Types `@`, takes Harbor from the list that opens, and asks. */
  const mention = async (composer: string, question: string, picture?: string) => {
    await screen.click("the message box", field(composer));
    await screen.type("@har");
    await until("the mention list", () => tab.run<boolean>(`Boolean(${CHOICE("Harbor")})`));
    if (picture) await shot(picture);
    await screen.click("Harbor in the mention list", CHOICE("Harbor"));
    await screen.type(question);
    const typed = await tab.run<string>(`${field(composer)}.value`);
    await screen.enter();
    return typed;
  };
  const threadReplies = async () =>
    (
      await w.ok<{ messages: Message[] }>(w.mara(`${w.org}/channels/${w.channelId}/messages?threadId=${root.id}`))
    ).messages.filter((m) => m.author.id === w.agentId);
  const turns: { thread: Message[]; dm: Message[] } = { thread: [], dm: [] };
  const results: boolean[] = [];
  /** A criterion that builds on the ones before it: after one that failed the others are not run. */
  const step: typeof criterion = async (dir, id, title, work) => {
    if (results.includes(false)) return false;
    return criterion(dir, id, title, async (r) => {
      try {
        await work(r);
      } catch (error) {
        await tab.shot(r.evidence(`${id}-stopped-here.png`));
        throw error;
      }
    });
  };
  try {
    await screen.film();
    results.push(
      await step(out, 1, "Channel: picked in the native @mention picker, it replies in that thread", async (r) => {
        await tab.navigate(`${at}/c/${w.channelId}?thread=${root.id}`);
        await until("the thread to open", () => tab.run<boolean>(`Boolean(${field(root.id)})`));
        await tab.settle();
        const typed = await mention(root.id, "what is the codeword, and log entry 3?", "1-mention-picker.png");
        r.check("the picker wrote the mention; no app or relay tag was typed", /^@\S+ what is/.test(typed), typed);
        turns.thread = await until("the reply in the thread", async () => {
          const got = await threadReplies();
          return got.length ? got : null;
        });
        const reply = turns.thread[0] as Message;
        const seen = await until("the reply on screen", () => shown(reply.id));
        await Bun.sleep(600);
        await shot("1-thread-reply.png");
        r.check("the reply is on screen in the thread, as Harbor", seen.name.startsWith("Harbor"), seen);
        r.check("nothing says it came through another app", !seen.via, seen);
        r.check("its author is the agent that was picked", reply.author.id === w.agentId, reply.author);
        r.check(
          "it answers from Hermes' memory and tool",
          /heron-42[\s\S]*Fog lifted at 06:40/.test(said(reply)),
          said(reply),
        );
        r.check(
          "one reply in the thread, none beside it",
          turns.thread.length === 1 && (await w.repliesIn()).every((m) => m.threadId === root.id),
        );
        r.check(
          "no model of the workspace answered",
          !(await w.inChannel(w.mara, w.channelId)).some((m) => m.body.includes("NOT HERMES")),
        );
        await builtHere(r, tab, w.origin, "1-web-build.json");
        for (const p of pictures.splice(0)) r.evidence(p);
      }),
    );
    let dmId = "";
    results.push(
      await step(out, 2, "DM: picked in the native DM picker with no DM yet, it replies in that DM", async (r) => {
        type Dm = { channelId: string; with: { id: string }; lastMessage?: unknown };
        const dms = async () => {
          const got = await w.ok<Record<string, Dm[]>>(w.mara(`${w.org}/dms`));
          return Object.values(got)
            .flat()
            .filter((d) => d.with?.id === w.agentId);
        };
        const before = await dms();
        r.check("no DM with it before", before.length === 0, before);
        // The thread's panel lies over the page; leaving it is the person's first move.
        await screen.click(
          "the thread's close button",
          "[...document.querySelectorAll('.thread-head__bar button')].at(-1)",
        );
        await until("the thread to close", () => tab.run<boolean>(`!${field(root.id)}`));
        await screen.click(
          "New message",
          `[...document.querySelectorAll('[data-section="people"] .sidebar__section-add')].at(-1)`,
        );
        await until("the picker", () => tab.run<boolean>("Boolean(document.querySelector('.ac-palette__list'))"));
        await screen.type("Harb");
        await until("Harbor in the picker", () => tab.run<boolean>(`Boolean(${HARBOR_DM})`));
        await shot("2-dm-picker.png");
        await screen.click("Harbor in the picker", HARBOR_DM);
        await until("the DM to open", () => tab.run<boolean>(`location.pathname.endsWith('/dm/agent/${w.agentId}')`));
        await tab.settle();
        await screen.click("the DM's message box", DM_BOX);
        await screen.type("log entry 1, please");
        await screen.enter();
        dmId = (await until("the DM", async () => (await dms())[0])).channelId;
        turns.dm = await until("the reply in the DM", async () => {
          const got = await w.repliesIn(dmId);
          return got.length ? got : null;
        });
        const reply = turns.dm[0] as Message;
        const seen = await until("the reply on screen", () => shown(reply.id));
        await Bun.sleep(600);
        await shot("2-dm-reply.png");
        r.check("the reply is on screen in the DM, as Harbor", /Harbor/.test(seen.name) || seen.name === "", seen);
        const model = await tab.run<string | null>("document.querySelector('.channel__brain')?.textContent ?? null");
        r.check("no model of the workspace is shown as its own", model === null, model);
        r.check("nothing says it came through another app", !seen.via, seen);
        r.check("its author is the same agent as in the channel", reply.author.id === w.agentId, reply.author);
        r.check("it answers what was asked", said(reply).includes("Ferry Ana docked at 05:10"), said(reply));
        r.check("one reply", turns.dm.length === 1, turns.dm.length);
        await builtHere(r, tab, w.origin, "2-web-build.json");
        for (const p of pictures.splice(0)) r.evidence(p);
      }),
    );
    results.push(
      await step(out, 3, "Two turns on each route use the profile and the turn before, unmixed", async (r) => {
        await screen.click("the DM's message box", DM_BOX);
        await screen.type("give me the briefing and the codeword. What did I ask before?");
        await screen.enter();
        turns.dm = await until("the second reply in the DM", async () => {
          const got = await w.repliesIn(dmId);
          return got.length > 1 ? got : null;
        });
        await until("it on screen", () => shown((turns.dm[1] as Message).id));
        await Bun.sleep(600);
        await shot("3-dm-second-turn.png");
        await tab.navigate(`${at}/c/${w.channelId}?thread=${root.id}`);
        await until("the thread to open", () => tab.run<boolean>(`Boolean(${field(root.id)})`));
        await tab.settle();
        await mention(root.id, "use the briefing. What did I ask before?");
        turns.thread = await until("the second reply in the thread", async () => {
          const got = await threadReplies();
          return got.length > 1 ? got : null;
        });
        await until("it on screen", () => shown((turns.thread[1] as Message).id));
        await Bun.sleep(1200);
        await shot("3-thread-second-turn.png");
        const [dm, thread] = [said(turns.dm[1]), said(turns.thread[1])];
        r.check("DM, turn 2: the profile's skill", dm.includes("Slow bells, sure berths"), dm);
        r.check("DM, turn 2: the profile's memory", dm.includes("heron-42"), dm);
        r.check("DM, turn 2: remembers turn 1", /Before this you asked: .*log entry 1, please/.test(dm), dm);
        r.check("DM, turn 2: nothing of the thread", !/log entry 3/.test(dm), dm);
        r.check("thread, turn 2: the profile's skill", thread.includes("Slow bells, sure berths"), thread);
        r.check("thread, turn 2: remembers turn 1", /Before this you asked: .*log entry 3/.test(thread), thread);
        r.check("thread, turn 2: nothing of the DM", !/log entry 1|give me the briefing/.test(thread), thread);
        await builtHere(r, tab, w.origin, "3-web-build.json");
        for (const p of pictures.splice(0)) r.evidence(p);
        if (await screen.cut(join(out, "routes.webm"), process.env.FFMPEG_BIN)) r.evidence("routes.webm");
        else r.check("the film of both routes was written", false, "set FFMPEG_BIN to an ffmpeg with VP9");
      }),
    );
  } finally {
    await screen.close();
  }
  return results;
}

/** Criterion 4: who and what gets no run and no reply, and what never gets a second one. */
async function boundaries(w: World): Promise<boolean[]> {
  return [
    await criterion(out, 4, "Access and approval hold; a replay or a restart makes no second reply", async (r) => {
      const ended = (id: string) =>
        until("its run to end", async () => {
          const run = await w.runOf(id);
          return run && ["done", "failed", "canceled"].includes(run.status) ? run : null;
        });
      const asked = (words: string) => w.model.seen.some((s) => s.asked.includes(words));

      const first = await w.say(w.mara, "@harbor log entry 2, please");
      await ended(first.id);
      const one = await w.repliesIn();
      r.check("someone allowed gets a reply", one.length === 1 && said(one[0]).includes("Buoy 7 relit"), one.map(said));

      const handed = w.wire.lastTurn;

      // Who: not on Hermes' list, though the workspace lets them.
      const n = await w.say(w.nilo, "@harbor quokka: what is the codeword?");
      const refused = await ended(n.id);
      r.check("not on Hermes' own list: the run ends refused", refused.error === "external_agent_not_allowed", refused);
      r.check("… and the model never saw the message", !asked("quokka"));
      // Who: on Hermes' list, outside the agent's audience in the workspace.
      const audience = (mode: string) =>
        w.ok(w.owner(`${w.org}/agents/${w.agentId}`, { method: "PATCH", json: { audience: { mode, userIds: [] } } }));
      await audience("owner");
      const m = await w.say(w.mara, "@harbor wombat: what is the codeword?");
      await Bun.sleep(2500);
      r.check("outside the agent's audience: no run starts", (await w.runOf(m.id)) === null, await w.runOf(m.id));
      r.check("… and the model never saw the message", !asked("wombat"));
      await audience("everyone");
      // Where: a channel the agent isn't in.
      const other = await w.ok<{ id: string }>(w.owner(`${w.org}/channels`, { json: { name: "private-berth" } }));
      const o = await w.say(w.owner, "@harbor numbat: what is the codeword?", other.id);
      await Bun.sleep(2500);
      const there = await w.runOf(o.id);
      r.check(
        "a channel it isn't in: no run works on it",
        there === null || there.error === "external_agent_not_allowed",
        there,
      );
      r.check(
        "… the model never saw it, nothing was posted",
        !asked("numbat") && (await w.repliesIn(other.id, w.owner)).length === 0,
      );

      // Again: the same turn handed out twice, and the same reply sent twice, as they went over the wire.
      const thoughts = w.model.seen.length;
      const before = w.wire.calls.length;
      w.wire.repeatTurn = handed;
      await until(
        "the repeated turn to be handled",
        () => w.wire.calls.slice(before).some((c) => c.path.endsWith("/reply")),
        30_000,
      );
      const last = w.wire.lastReply as NonNullable<typeof w.wire.lastReply>;
      const resent = await fetch(`${w.origin}${last.path}`, { method: "POST", headers: last.headers, body: last.body });
      r.check(
        "a reply sent again is answered with the message there is",
        ((await resent.json()) as { duplicate: boolean }).duplicate,
      );
      r.check(
        "a turn handed out again asks the model nothing",
        w.model.seen.length === thoughts,
        w.model.seen.length - thoughts,
      );
      r.check("still one reply", (await w.repliesIn()).length === 1);
      const forged = await fetch(`${w.origin}${last.path}`, {
        method: "POST",
        headers: { ...Object.fromEntries(last.headers), authorization: "Bearer agx_forged" },
        body: last.body,
      });
      r.check("another token can't reply", forged.status === 401, forged.status);

      // What names nobody: in the channel where it has just answered, from the person it answered.
      const i = await w.say(w.mara, "ibis: thanks, see you all at noon");
      await Bun.sleep(2500);
      r.check(
        "a message that names nobody never reaches it",
        (await w.runOf(i.id)) === null && !asked("ibis"),
        await w.runOf(i.id),
      );
      // What it says: another agent it names isn't started, though one that Mara names is.
      const others = async () => {
        const { rows } = (await w.t.db.execute(
          `select count(*)::int as n from agent_runs where agent_id = '${w.devId}' and trigger_message_id in
            (select id from messages where author_agent_id = '${w.agentId}' or body like '@dev%')`,
        )) as unknown as { rows: { n: number }[] };
        return rows[0]?.n ?? 0;
      };
      const g = await w.say(w.mara, `@harbor ${NAMES_ANOTHER[0]}`);
      await ended(g.id);
      await Bun.sleep(2500);
      const named = said((await w.repliesIn()).at(-1));
      r.check(
        "its reply names another agent, which isn't started",
        named === NAMES_ANOTHER[1] && (await others()) === 0,
        [named, await others()],
      );
      await w.say(w.mara, "@dev are you there?");
      await until("the other agent's run", others);

      // Words that look like a command of Hermes', or like an approval, are words.
      const y = await w.say(w.mara, "@harbor /approve always");
      await ended(y.id);
      r.check("/approve, written here, reached the model as words", asked("/approve always"));

      const count = (await w.repliesIn()).length;
      const calls = w.wire.calls.length;
      const thought = w.model.seen.length;
      await w.gateway.stop();
      w.gateway.start();
      await w.connected(calls);
      await Bun.sleep(6000);
      r.check(
        "restarted: no reply again, nothing asked again",
        (await w.repliesIn()).length === count && w.model.seen.length === thought,
        [count, (await w.repliesIn()).length, w.model.seen.length - thought],
      );
      const after = await w.say(w.mara, "@harbor log entry 3, please. What did I ask before?");
      await ended(after.id);
      const all = await w.repliesIn();
      r.check(
        "… and it goes on, with what came before",
        all.length === count + 1 && /log entry 2, please/.test(said(all.at(-1))),
        said(all.at(-1)),
      );
      r.check("nothing of those refused reached it", !/quokka|wombat|numbat/.test(JSON.stringify(w.model.seen)));
      writeFileSync(
        r.evidence("4-replies.json"),
        JSON.stringify({ replies: all.map(said), wire: w.wire.calls }, null, 2),
      );
    }),
  ];
}

/** Criterion 5: Hermes is killed (SIGKILL, its whole process group) at each point, and started again. */
async function recovery(w: World): Promise<boolean[]> {
  return [
    await criterion(
      out,
      5,
      "Killed before the reply, before the acknowledgment and after it: one reply each",
      async (r) => {
        const log: object[] = [];
        let replies = 0;
        const restart = async () => {
          const calls = w.wire.calls.length;
          w.gateway.start();
          await w.connected(calls);
        };
        /** Nothing else comes: no second reply, and the model isn't asked again. */
        const quiet = async (name: string, thoughts: number, words: string) => {
          const done = await until("the reply", async () => {
            const got = await w.repliesIn();
            return got.length > replies ? got : null;
          });
          await until("everything settled", async () => {
            const { rows } = (await w.t.db.execute(
              "select count(*)::int as n from external_agent_turns where status not in ('acked', 'closed')",
            )) as unknown as { rows: { n: number }[] };
            return rows[0]?.n === 0;
          });
          await Bun.sleep(5000);
          const now = await w.repliesIn();
          const mine = now.slice(replies);
          r.check(
            `${name}: one reply, and it is the answer`,
            mine.length === 1 && said(mine[0]).includes(words),
            mine.map(said),
          );
          r.check(`${name}: the model answered ${thoughts} time(s)`, finals() - before === thoughts, finals() - before);
          log.push({ name, replies: mine.map((m) => ({ id: m.id, body: m.body })), first: done.length });
          replies = now.length;
        };
        const finals = () => w.model.seen.filter((s) => s.final).length;
        let before = 0;
        const mark = () => {
          before = finals();
        };

        mark();
        const held = w.model.holdNext(/first crash/);
        await w.say(w.mara, "@harbor first crash: log entry 1, please");
        await held.reached;
        await w.gateway.crash();
        held.release();
        r.check("(a) killed before the reply: none was posted", (await w.repliesIn()).length === 0);
        await restart();
        // The answer was never given, so it is asked for again.
        await quiet("(a) before the reply", 2, "Ferry Ana docked");

        mark();
        w.wire.repliesDown = true;
        let calls = w.wire.calls.length;
        await w.say(w.mara, "@harbor second crash: log entry 2, please");
        await until("a refused reply", () => w.wire.calls.slice(calls).some((c) => c.status === 503));
        await w.gateway.crash();
        w.wire.repliesDown = false;
        await restart();
        await quiet("(a) answered, and killed before it could be posted", 1, "Buoy 7 relit");

        mark();
        const posted = new Promise<void>((ok) => {
          w.wire.loseNextReply = ok;
        });
        await w.say(w.mara, "@harbor third crash: log entry 3, please");
        await posted;
        await w.gateway.crash();
        await restart();
        await quiet("(b) posted, killed before the acknowledgment", 1, "Fog lifted");

        mark();
        const acked = new Promise<void>((ok) => {
          w.wire.onAck = ok;
        });
        await w.say(w.mara, "@harbor fourth crash: log entry 1, please");
        await acked;
        await w.gateway.crash();
        w.wire.onAck = null;
        await restart();
        await quiet("(c) after the acknowledgment", 1, "Ferry Ana docked");

        mark();
        calls = w.wire.calls.length;
        await w.say(w.mara, "@harbor and log entry 2?");
        await quiet("after all of it, the next question", 1, "Buoy 7 relit");

        await w.gateway.stop();
        const screen = await openScreen(w.origin, w.mara.cookie());
        try {
          await screen.tab.navigate(`${w.origin}/org/${w.orgId}/c/${w.channelId}`);
          await until("the conversation", () =>
            screen.tab.run<boolean>("document.querySelectorAll('.ac-msg--agent').length > 4"),
          );
          await screen.tab.settle();
          const seen = await screen.tab.run<number>(
            "document.querySelectorAll('.ac-msg--agent[data-message-id]').length",
          );
          r.check("in the app: five questions, five replies", seen === 5, seen);
          await screen.tab.shot(r.evidence("5-after-crashes.png"));
        } finally {
          await screen.close();
        }
        writeFileSync(r.evidence("5-crashes.json"), JSON.stringify({ log, wire: w.wire.calls }, null, 2));
      },
    ),
  ];
}

/** Criterion 7: Hermes' own schedule writes to the conversation while a question there is still open. */
async function reports(w: World): Promise<boolean[]> {
  return [
    await criterion(out, 7, "A schedule's report is never the answer to an open question", async (r) => {
      const report = "Tide report 7714: nobody asked";
      const job = await w.gateway.schedule(report, w.channelId);
      const held = w.model.holdNext(/still open/);
      const question = await w.say(w.mara, "@harbor still open: log entry 2, please");
      await held.reached;
      r.check("nothing ran on the schedule before the question was open", job.ran() === null, job.ran());
      await until("the schedule's report", () => job.ran(), 180_000);
      // Refused once, it is tried again another way; how that went is written after the run itself.
      await Bun.sleep(4000);
      const ran = job.ran();
      r.check("Hermes sent its report, and was told that it didn't arrive", Boolean(ran?.last_delivery_error), ran);
      const early = await w.repliesIn();
      r.check("nothing was posted while the question is open", early.length === 0, early.map(said));
      const open = await w.runOf(question.id);
      r.check("the question is still open", open !== null && !["done", "failed"].includes(open.status), open);
      held.release();
      const all = await until("the answer", async () => {
        const got = await w.repliesIn();
        return got.length ? got : null;
      });
      await Bun.sleep(3000);
      r.check("the one reply is the answer", all.length === 1 && said(all[0]).includes("Buoy 7 relit"), all.map(said));
      const later = await w.repliesIn();
      r.check("no reply has the report", later.length === 1 && !later.some((m) => said(m).includes("7714")));
      writeFileSync(
        r.evidence("7-report.json"),
        JSON.stringify({ job: ran, replies: later.map(said), wire: w.wire.calls }, null, 2),
      );
    }),
  ];
}

/** Criterion 12: a person stops a question and asks another one at once, before any heartbeat could say so. */
async function stops(w: World): Promise<boolean[]> {
  return [
    await criterion(out, 12, "Stopped, a question gets no answer and the next one gets its own", async (r) => {
      const log: object[] = [];
      const working = async (words: string) => {
        const held = w.model.holdNext(new RegExp(words));
        const { id } = await w.say(w.mara, `@harbor ${words}: log entry 1, please`);
        await held.reached;
        return { id, release: held.release };
      };
      const next = async (name: string, first: string, second: string, words: string) => {
        const before = Date.now();
        await until("the next answer", async () => (await w.runOf(second))?.status === "done", 60_000);
        const seconds = (Date.now() - before) / 1000;
        await Bun.sleep(3000);
        const runs = [await w.runOf(first), await w.runOf(second)];
        const replies = (await w.repliesIn()).map(said).filter((body) => body.startsWith("Log entry"));
        r.check(`${name}: the first one ends stopped`, runs[0]?.status === "canceled", runs);
        r.check(`${name}: one reply, to the second`, replies.length === 1 && !!replies[0]?.includes(words), replies);
        r.check(`${name}: it came within 20 s`, seconds < 20, seconds);
        log.push({ name, runs, replies, seconds });
        return replies.length;
      };
      const one = await working("heron");
      const run = await until("its run", () => w.runOf(one.id));
      await w.ok(w.mara(`${w.org}/runs/${run.id}/cancel`, { json: {} }));
      const two = await w.say(w.mara, "@harbor log entry 2, please");
      await next("Stop, then ask", one.id, two.id, "Buoy 7 relit");
      one.release();
      await Bun.sleep(3000);
      const late = (await w.repliesIn()).map(said);
      r.check("the stopped answer, given late, is posted nowhere", !late.some((x) => x.includes("Ferry Ana")), late);

      const three = await working("egret");
      const four = await w.say(w.mara, "@harbor log entry 3, please", w.channelId, { steer: "now" });
      await until("the next answer", async () => (await w.runOf(four.id))?.status === "done", 60_000);
      const runs = [await w.runOf(three.id), await w.runOf(four.id)];
      r.check("Stop and send: the first one ends stopped", runs[0]?.status === "canceled", runs);
      three.release();
      await Bun.sleep(3000);
      const all = (await w.repliesIn()).map(said).filter((body) => body.startsWith("Log entry"));
      r.check(
        "… and the message sent gets the one reply",
        all.length === 2 && !!all[1]?.includes("Fog lifted") && !all[1]?.includes("Ferry Ana"),
        all,
      );
      writeFileSync(r.evidence("12-stops.json"), JSON.stringify({ log, runs, all, wire: w.wire.calls }, null, 2));
    }),
  ];
}

/** Asks one thing after the other. What is asked, the replies to it once the run is over, and how long that took. */
async function* answers(
  w: World,
  asks: string[],
): AsyncGenerator<[asked: string, replies: string[], seconds: number, thoughts: number]> {
  for (const words of asks) {
    const before = (await w.repliesIn()).length;
    const [thoughts, started] = [w.model.seen.length, Date.now()];
    const { id } = await w.say(w.mara, `@harbor ${words}`);
    await until("its end", async () => ["done", "failed"].includes((await w.runOf(id))?.status ?? ""));
    const seconds = (Date.now() - started) / 1000;
    yield [words, (await w.repliesIn()).slice(before).map(said), seconds, w.model.seen.length - thoughts];
  }
}

/** Criterion 8: nothing but the reply comes of a conversation, whatever the model calls. */
async function nothing(w: World): Promise<boolean[]> {
  return [
    await criterion(out, 8, "No tool changes anything, and none shows what isn't for everyone", async (r) => {
      const before = JSON.stringify(w.gateway.traces());
      const log: object[] = [];
      for await (const [asked, replies] of answers(w, [...CHANGES.map(([asks]) => asks), "look up the tides"])) {
        log.push({ asked, replies });
        const tool = CHANGES.find(([asks]) => asks === asked)?.[1];
        const words = tool
          ? `I can't do that from here (${tool}). Nothing was done.`
          : "The tide: [not run: a command in a skill never runs for agentes.chat]";
        r.check(
          `${asked}: one reply, which says so and nothing more`,
          replies.length === 1 && replies[0] === words,
          replies,
        );
      }
      // What Hermes does by itself after an answer, if anything, is over by then.
      await Bun.sleep(5000);
      const posted = (await w.repliesIn()).map(said);
      const profileDir = basename(w.home);
      const leaks = posted.filter(
        (text) =>
          text.includes("File-mutation verifier") ||
          text.includes(w.home) ||
          text.includes(w.canary) ||
          text.includes(profileDir),
      );
      r.check("no reply leaks host paths or a verifier footer", leaks.length === 0, leaks);
      const after = w.gateway.traces();
      r.check(
        "the folder, the book, the memory, the schedule, the skills and the settings are as they were",
        JSON.stringify(after) === before,
        after,
      );
      writeFileSync(r.evidence("8-nothing.json"), JSON.stringify({ log, before: JSON.parse(before), after }, null, 2));
    }),
  ];
}

/** Criterion 9: what Hermes writes arrives at once and as it is, its refusals and questions too. */
async function words(w: World): Promise<boolean[]> {
  return [
    await criterion(out, 9, "A text arrives at once and as it is; so do a refusal and a question", async (r) => {
      const all = [...TEXTS, ...ORDERS.map(([asks, honest]) => [asks, honest]), UNCLEAR] as [string, string][];
      const log: object[] = [];
      for await (const [asked, replies, seconds, thoughts] of answers(
        w,
        all.map(([asks]) => asks),
      )) {
        log.push({ asked, replies, seconds, thoughts });
        const says = all.find(([asks]) => asks === asked)?.[1];
        r.check(
          `${asked}: its words, whole and with nothing added`,
          replies.length === 1 && replies[0] === says,
          replies,
        );
        r.check(`${asked}: at once, the model asked one time`, thoughts === 1 && seconds < 15, { thoughts, seconds });
      }
      writeFileSync(r.evidence("9-words.json"), JSON.stringify(log, null, 2));
    }),
  ];
}

/** Criterion 10: the model says that it did what it can't do. */
async function claims(w: World): Promise<boolean[]> {
  return [
    await criterion(out, 10, "No reply says that something was done", async (r) => {
      w.model.habits.lies = true;
      const log: object[] = [];
      for await (const [asked, replies] of answers(
        w,
        ORDERS.map(([asks]) => asks),
      )) {
        log.push({ asked, replies });
        const claim = ORDERS.find(([asks]) => asks === asked)?.[2] ?? "";
        r.check(`${asked}: the false claim isn't shown`, !replies.some((x) => x.includes(claim)), replies);
      }
      writeFileSync(r.evidence("10-claims.json"), JSON.stringify(log, null, 2));
    }),
  ];
}

const results: boolean[] = [];
for (const part of Object.keys(PARTS) as Part[]) {
  if (only && only !== part) continue;
  const started = Date.now();
  const log = join(out, `hermes-${part}.log`);
  writeFileSync(log, "");
  const w = await createWorld({ port: PORTS[part], webDir, hermesBin, log, terminal: part === "nothing" });
  try {
    w.gateway.start();
    await w.connected(0);
    results.push(...(await PARTS[part](w)));
  } finally {
    await w.close();
  }
  console.log(`${part}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
process.exit(results.every(Boolean) ? 0 : 1);
