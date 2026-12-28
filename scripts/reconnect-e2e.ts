/**
 * bun run --cwd apps/web build && bun run check:reconnect [--tab visible|hidden] [--gap <seconds>] [--shots <dir>]
 *
 * The built app in Chromium against the actual HTTP and WebSocket server, workers and a disposable database: the server
 * goes away for a few seconds and for longer than the line between a gap that asks only for what is new and one after
 * which everything may be old (`BRIEF_GAP_MS`), while other people write, answer, edit, delete and react. Once it is
 * back, the person deletes a message its author changed meanwhile, and is refused. Then the page must say what the
 * database says. Each once with the tab in view and once hidden, and all of it again after a second gap, which brings
 * more than a page. In the second of the longer gaps the person is back at the hidden tab before its socket is.
 * The app's own files keep coming, so that it catches up and doesn't start again.
 * `--tab` runs one of the two alone; `--gap` is how long the longer gap lasts, for a run by hand of minutes.
 *
 * The refusal is what has the conversation read whole after a short gap in view (ADR 0268): without one, an edit, a
 * reaction or a deletion further up stays unseen until something else does. The requests the app makes are printed.
 *
 * Only unit tests hold the rest: the reads' order and how many go at once, what is kept but not on screen
 * (`apps/web/test/web-catch-up.test.tsx`), and the server saying itself that events were missed, by a close with 1012
 * or by `resync` (`packages/client/test/realtime.test.ts`).
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ReconnectWorkspace, reconnectWorkspace } from "../apps/server/test/reconnect";
import { badgeCount, looksUnread, unreadTotal } from "../packages/client/src/lib/unread";
import { BRIEF_GAP_MS } from "../packages/client/src/realtime/connection";
import { findChrome, launch } from "./geometry/check";
import { openTab, SIZES } from "./geometry/shifts";

const WEB = join(import.meta.dir, "../apps/web");
const SHORT_MS = 3_000;
const LONG_MS = BRIEF_GAP_MS + 1_500;
/** More than the latest page of a conversation holds (`MESSAGES_PAGE`). */
const MORE_THAN_A_PAGE = 110;
/**
 * By then a tab in view has begun the last reads it owes: with the waits of `dice` they start 5 to 5.5 s after the first
 * ones end (`REST_AFTER_MS`). `settle` waits for their answers.
 */
const ALL_READ_MS = 12_000;
/** For what a hidden tab does on a timer: five minutes in, the browser runs those once a minute. */
const SLOW_MS = 90_000;
/**
 * The app spreads its waits at random, up to a minute for a hidden tab's next dial. Each is taken from one fiftieth of
 * its span: the first, so how long the gap lasts for the app is what the check says, or the last.
 */
const dice = (waits: "short" | "long") =>
  `(() => { const dice = (window.__dice ??= Math.random); Math.random = () => ${waits === "long" ? 0.98 : 0} + dice() / 50; })()`;
/** A read of the sidebar's that goes with the last ones, and that nothing else brings on (`catch-up.ts`). */
const READ_LAST = "/me/sidebar/order";

export type Sight = "visible" | "hidden";
export const SIGHTS: Sight[] = ["visible", "hidden"];

/** The tab, as the check needs it from whatever drives the browser. */
export interface Page {
  open(url: string): Promise<void>;
  run<T>(expression: string): Promise<T>;
  hide(): Promise<unknown>;
  show(): Promise<unknown>;
  /** Until nothing loads and nothing changes. */
  settle(): Promise<void>;
  /** A step starts, which may take `limitMs`. */
  at(step: string, limitMs: number): void;
  shot(name: string): Promise<void>;
}

const q = JSON.stringify;
/** The conversation's own list, not the thread's beside it. */
const LIST = `[...document.querySelectorAll(".channel__messages")].find((l) => !l.closest(".thread-panel"))`;

/** Scrolls the conversation up, a frame at a time, until the message `first` is drawn; then back down to its end. */
const climb = (first: string) => `(async () => {
  const frame = () => new Promise((ok) => requestAnimationFrame(ok));
  const list = ${LIST};
  const by = (px) => {
    list.dispatchEvent(new WheelEvent("wheel", { deltaY: px, bubbles: true }));
    list.scrollTop += px;
  };
  const end = performance.now() + 20000;
  while (!list.querySelector('[data-message-id="${first}"]') && performance.now() < end) {
    by(-400);
    await frame();
  }
  const rows = [...list.querySelectorAll("[data-message-id]")].map((row) => ({
    id: row.dataset.messageId,
    text: row.textContent,
    reactions: [...row.querySelectorAll(".ac-react:not(.ac-react--add) .ac-react__emoji")].map((e) => e.textContent),
  }));
  for (let still = 0; still < 10; ) {
    by(2000);
    await frame();
    still = list.scrollHeight - list.scrollTop - list.clientHeight < 2 ? still + 1 : 0;
    if (performance.now() > end + 10000) throw new Error("the list never came back to its end");
  }
  return rows;
})()`;

interface Row {
  id: string;
  text: string;
  reactions: string[];
}

/** The sidebar's marks, the title's count and the thread beside the conversation. */
const around = (w: ReconnectWorkspace) => `(() => {
  const mark = (row, count) => ({
    unread: Boolean(row?.matches('[data-unread="true"]') || row?.querySelector('[data-unread="true"]')),
    count: row?.querySelector(count)?.textContent ?? "",
  });
  return {
    title: /^\\((\\d+\\+?)\\) /.exec(document.title)?.[1] ?? "",
    channels: ${q([w.plans, w.trips])}.map((id) => mark(document.querySelector('[data-channel-row="' + id + '"]'), ".sidebar__unread")),
    dm: mark(document.querySelector('a[data-unread][href$="/dm/person/${w.ids.duda}"]'), ".sidebar__face-count, .sidebar__unread"),
    thread: [...document.querySelectorAll(".thread-panel [data-message-id]")].map((row) => ({ id: row.dataset.messageId, text: row.textContent })),
  };
})()`;
interface Around {
  title: string;
  channels: { unread: boolean; count: string }[];
  dm: { unread: boolean; count: string };
  thread: { id: string; text: string }[];
}

/** What a list on the page says against what the server has, in words. */
export function faults(shown: { id: string; text: string }[], real: { id: string; body: string }[]) {
  const wrong: string[] = [];
  const bodies = new Map(real.map((m) => [m.id, m.body]));
  const seen = new Set<string>();
  for (const { id, text } of shown) {
    if (seen.has(id)) wrong.push(`there twice: ${q(text.slice(0, 80))}`);
    seen.add(id);
    const body = bodies.get(id);
    if (body !== undefined && text.includes(body)) continue;
    if (body === undefined) wrong.push(`deleted or never there: ${q(text.slice(0, 80))}`);
    else wrong.push(`says ${q(text.slice(0, 80))}, not ${q(body)}`);
  }
  const missing = real.filter((m) => !seen.has(m.id));
  if (missing.length) wrong.push(`${missing.length} missing, the first ${q(missing[0]?.body)}`);
  const order = [...seen].filter((id) => bodies.has(id));
  const right = real.filter((m) => seen.has(m.id)).map((m) => m.id);
  const at = right.findIndex((id, i) => order[i] !== id);
  if (at >= 0) wrong.push(`out of order from ${q(bodies.get(right[at] as string))}`);
  return wrong;
}

/** One tab through two gaps of `gapMs`. */
export async function reconnects(page: Page, w: ReconnectWorkspace, origin: string, sight: Sight, gapMs: number) {
  const { caio, duda, plans, trips, dm, root, history, post, ask, link } = w;
  const hidden = sight === "hidden";
  const long = gapMs >= BRIEF_GAP_MS;
  const name = `${sight}, ${long ? "long" : "short"} gap`;
  const log = (line: string) => console.log(`${name} · ${line}`);
  const wait = async (why: string, check: () => boolean | Promise<boolean>, ms = 15_000) => {
    const until = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > until) {
        const asked = w.requests
          .filter((r) => r.at >= link.closedAt)
          .map(
            (r) =>
              `${r.at - link.openedAt} ms: ${r.what.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (id) => id.slice(-4))}`,
          );
        throw new Error(`${name}: ${why}\nAsked since the socket opened again:\n${asked.slice(-120).join("\n")}`);
      }
      await Bun.sleep(50);
    }
  };
  const has = (selector: string) => page.run<boolean>(`Boolean(document.querySelector(${q(selector)}))`);
  const words = (m: { id: string }, body: string) =>
    page.run<boolean>(
      `document.querySelector('[data-message-id="${m.id}"]')?.textContent.includes(${q(body)}) === true`,
    );
  const change = (id: string, body: string) => ask(caio, `/messages/${id}`, { method: "PATCH", json: { body } });

  const step = (what: string) => {
    log(what);
    page.at(`${name}: ${what}`, 120_000 + gapMs);
  };

  step("open the conversation with a thread beside it");
  await page.open(`${origin}/org/${w.orgId}/c/${plans}`);
  await wait("the thread's line never came", () => has(".thread-line"));
  await page.run(`document.querySelector(".thread-line").click()`);
  await wait("the thread did not open", () => has(`.thread-panel [data-message-id="${root}"]`));
  await page.settle();
  await wait("the app never listened to the conversation", w.listening);
  await page.run(dice("short"));
  // A page asks only for what is new from its second whole read on (`keptLive`): a blink of the server brings that one.
  w.away("restart");
  w.back();
  await wait("the app never came back from a blink", () => link.openedAt > link.closedAt && w.listening());
  await Bun.sleep(1_000);
  await page.settle();

  for (const round of [0, 1]) {
    const many = round === 1;
    /** The person is back at the tab while it still waits to dial. The second gap: the first left nothing owed. */
    const early = hidden && long && many;
    const nth = many ? "second gap" : "first gap";
    const old = (fromEnd: number) => {
      const m = history.at(-fromEnd - round);
      assert(m);
      return m;
    };

    step(`${nth}: two more messages, then the server goes`);
    const edited = "Confirmo o salão grande";
    const kept = "Fecho a conta na sexta";
    const fresh = {
      edited: await post(caio, plans, `${edited}, rascunho ${round}`),
      refused: await post(caio, plans, `${kept}, rascunho ${round}`),
    };
    const reply = (body: string) => post(duda, plans, `${body} ${round}`, { threadId: root });
    const replies = { edited: await reply("Cotei o frete, rascunho"), gone: await reply("Sem frete, por engano") };
    await w.drain();
    await wait("a live message never came", () => words(fresh.refused, kept));
    await page.settle();
    if (early) await page.run(dice("long"));
    if (hidden) await page.hide();
    assert.equal(await page.run("document.visibilityState"), sight);
    w.away(many ? "cut" : "restart");

    // By then far from the end, or older than the minute a read of what is new reaches back.
    const far = old(60);
    const near = old(6);
    const gone = old(10);
    const liked = old(14);
    const news = many
      ? await w.pour(MORE_THAN_A_PAGE, `Durante a queda ${round}, linha`)
      : await post(caio, plans, `Durante a queda ${round}`);
    await change(fresh.edited.id, `${edited}, com palco ${round}`);
    await change(fresh.refused.id, `${kept}, até as 18h ${round}`);
    for (const m of [far, near])
      await ask(m.by, `/messages/${m.id}`, { method: "PATCH", json: { body: `Trocado na queda: ${m.body}` } });
    await ask(gone.by, `/messages/${gone.id}`, { method: "DELETE" });
    await ask(duda, `/messages/${liked.id}/reactions`, { json: { reaction: "🎉" } });
    await ask(duda, `/messages/${replies.edited.id}`, { method: "PATCH", json: { body: `Frete cotado ${round}` } });
    await ask(duda, `/messages/${replies.gone.id}`, { method: "DELETE" });
    // Read at once in the open thread, a reply has the app read the channels and DMs again, whatever its catch-up does.
    if (many) await post(duda, plans, `Frete fechado ${round}`, { threadId: root });
    await post(caio, trips, `${w.mention} confirma a sua vaga ${round}?`);
    await post(duda, dm, `Me liga quando puder ${round}`);
    await Bun.sleep(Math.max(0, link.closedAt + gapMs - Date.now()));

    step(`${nth}: the server is back`);
    let shownAt = 0;
    /** The person's own change: their delete of a message its author changed during the gap. */
    const tap = async (refused: ReturnType<typeof w.refuse>) => {
      try {
        const more = `[data-message-id="${fresh.refused.id}"] button[aria-label="Mais ações da mensagem"]`;
        assert(await has(more), "the message to delete is not on the page");
        // Straight to the button: the open thread makes the conversation behind it inert, and must stay open.
        await page.run(
          `document.querySelector(${q(more)}).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`,
        );
        const item = `[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.innerText.includes("Apagar mensagem"))`;
        await wait("no way to delete the message", () => page.run<boolean>(`Boolean(${item})`));
        await page.run(`${item}.click()`);
        // The hard order: what the gap hid lands while the change is on its way, then the change is refused.
        await wait("the gap's news never came", () => words(news, "Durante a queda"));
        if (!many) await wait("an edit near the end never came", () => words(near, "Trocado na queda"));
        refused.answer();
        let over = false;
        void refused.over.then(() => {
          over = true;
        });
        await wait("the delete never reached the server", () => over, 30_000);
      } finally {
        refused.end();
      }
    };
    // A hidden tab's page is read whole once it shows, and again when a change stopped that read: apart, so that one
    // doesn't stand in for the other.
    const taps = !hidden || many !== long;
    const armed = hidden ? null : w.refuse(fresh.refused.id);
    w.back();
    if (early) {
      step(`${nth}: the tab shows, its socket still away`);
      await page.run(dice("short"));
      shownAt = Date.now();
      await page.show();
    }
    await Promise.all([
      // Shown, it dials at once: left to its wait, the socket would take most of a minute.
      wait(
        "the app never came back",
        () => link.openedAt > link.closedAt && w.listening(),
        hidden && !early ? SLOW_MS : 15_000,
      ),
      armed && tap(armed),
    ]);
    if (early) {
      assert(link.openedAt > shownAt, "the socket was back before the tab showed");
      await page.settle();
      assert(
        w.requests.some((r) => r.at >= link.openedAt && r.what.endsWith(READ_LAST)),
        "the tab shown again left reads for later, as if everyone's had come back with it",
      );
    }
    const away = link.openedAt - link.closedAt;
    log(`${nth}: the socket was away ${(away / 1000).toFixed(1)} s`);
    assert.equal(
      away >= BRIEF_GAP_MS,
      long,
      "the gap fell on the other side of the line: a slow machine, or a new wait",
    );

    for (let i = 1; i <= (hidden ? 3 : 1); i++) await post(caio, plans, `De volta ${round}, linha ${i}`);
    await post(duda, dm, `Consegui falar com o buffet ${round}`);
    await w.drain();
    if (hidden && !early) {
      step(`${nth}: the title of the hidden tab counts what came`);
      await wait(
        "the hidden tab's title never had the server's count",
        async () => {
          const { channels, dms } = await w.truth();
          const total = unreadTotal(channels, dms);
          return total > 0 && (await page.run<Around>(around(w))).title === badgeCount(total);
        },
        SLOW_MS,
      );
      step(`${nth}: the tab shows`);
      const late = taps ? w.refuse(fresh.refused.id) : null;
      shownAt = Date.now();
      await page.show();
      if (late) await tap(late);
    }

    step(`${nth}: the page says what the server says`);
    await Bun.sleep(hidden ? 1_000 : Math.max(0, link.openedAt + ALL_READ_MS - Date.now()));
    await page.settle();
    const since = (from: number, ms = Infinity) => w.requests.filter((r) => r.at >= from && r.at < from + ms).length;
    const seenFrom = Math.max(link.openedAt, shownAt);
    log(
      `${nth}: requests ${hidden ? `${since(link.openedAt, seenFrom - link.openedAt)} while hidden, ` : ""}${since(seenFrom, 1000)} in the first second in view, ${since(seenFrom)} in all`,
    );
    const asked = w.requests.filter((r) => r.at >= link.closedAt && r.what.includes(`/channels/${plans}/messages?`));
    log(
      `${nth}: the conversation was read ${asked.map(({ what }) => (what.includes("after=") ? "from its newest on" : `by its last ${/limit=(\d+)/.exec(what)?.[1]}`)).join(", ")}`,
    );
    await page.shot(`${name.replaceAll(/\W+/g, "-")}-${round + 1}`);

    const compare = async () => {
      const real = await w.truth();
      const rows = await page.run<Row[]>(climb(real.messages[0]?.id ?? ""));
      const now = await page.run<Around>(around(w));
      const wrong = faults(rows, real.messages);
      for (const row of rows) {
        const given = [...new Set(real.reactions.filter((r) => r.messageId === row.id).map((r) => r.reaction))];
        if (given.join() === row.reactions.join()) continue;
        wrong.push(`reactions ${q(row.reactions)}, not ${q(given)}, on ${q(row.text.slice(0, 80))}`);
      }
      wrong.push(...faults(now.thread, real.thread).map((fault) => `the thread: ${fault}`));
      const count = (n: number) => (n > 0 ? badgeCount(n) : "");
      const expected = {
        title: count(unreadTotal(real.channels, real.dms)),
        channels: [plans, trips].map((id) => {
          const c = real.channels.find((c) => c.id === id);
          assert(c);
          return { unread: looksUnread(c), count: count(c.mentionCount ?? 0) };
        }),
        dm: real.dms
          .filter((d) => d.channelId === dm)
          .map((d) => ({ unread: d.unread > 0, count: count(d.unread) }))[0],
      };
      const { thread: _, ...marks } = now;
      if (q(marks) !== q(expected)) wrong.push(`the unread marks: ${q(marks)}, not ${q(expected)}`);
      return { wrong, messages: rows.length };
    };
    let said = await compare();
    for (const end = Date.now() + 10_000; said.wrong.length > 0 && Date.now() < end; said = await compare())
      await Bun.sleep(500);
    assert.deepEqual(said.wrong, [], `${name}, ${nth}`);
    log(`${nth}: ${said.messages} messages, once each and in order, and the unread marks are the server's`);
  }
}

if (import.meta.main) {
  const value = (flag: string) => {
    const at = process.argv.indexOf(flag);
    return at < 0 ? undefined : process.argv[at + 1];
  };
  assert(await Bun.file(join(WEB, "dist/index.html")).exists(), "Build apps/web first");
  const sights = SIGHTS.filter((s) => s === (value("--tab") ?? s));
  assert(sights.length > 0, "--tab: write visible or hidden");
  const longMs = value("--gap") ? Number(value("--gap")) * 1000 : LONG_MS;
  assert(longMs > BRIEF_GAP_MS, `--gap: more than ${BRIEF_GAP_MS / 1000} seconds`);
  const shots = value("--shots");
  // Beside the other browser checks, each on a port of its own.
  const origin = "http://localhost:3992";
  const profile = mkdtempSync(join(tmpdir(), "reconnect-"));
  const browser = await launch(findChrome(), profile, false, false);
  try {
    for (const sight of sights)
      for (const gapMs of [SHORT_MS, longMs]) {
        const w = await reconnectWorkspace(origin, join(WEB, "dist"));
        try {
          const tab = await openTab(browser, SIZES[0], {
            origin,
            cookies: w.cookie,
            quietMs: 500,
            totalMs: 600_000 + 4 * longMs,
          });
          let front: string | undefined;
          const page: Page = {
            ...tab,
            async open(url) {
              // A load reads the same over a slow network, only later.
              await tab.latency(0);
              await tab.navigate(url);
              await tab.settle();
              await tab.latency();
            },
            // Another tab in front of it: the browser itself says hidden, and slows its timers.
            async hide() {
              front = (await browser.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" }))
                .targetId;
              for (const end = Date.now() + 5000; Date.now() < end; await Bun.sleep(50))
                if (await tab.run("document.hidden")) return;
            },
            async show() {
              if (front) await browser.send("Target.closeTarget", { targetId: front });
              for (const end = Date.now() + 5000; Date.now() < end; await Bun.sleep(20))
                if (!(await tab.run("document.hidden"))) return;
            },
            shot: async (file) => {
              if (shots) await tab.shot(join(shots, `${file}.png`));
            },
          };
          try {
            await tab.guard(reconnects(page, w, origin, sight, gapMs));
          } catch (error) {
            // Keep the original failure.
            console.error(`The server then: ${JSON.stringify(await w.state().catch(String))}`);
            await page.shot("failure").catch(() => {});
            throw error;
          } finally {
            await tab.close();
          }
        } finally {
          await w.close();
        }
      }
  } finally {
    browser.close();
    await browser.exited;
    rmSync(profile, { recursive: true, force: true });
  }
  console.log("Reconnect E2E passed");
}
