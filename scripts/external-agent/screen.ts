import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome, launch } from "../geometry/check";
import { openTab, SIZES } from "../geometry/shifts";
import { until } from "./world";

/** The built app in a real Chrome, used with a mouse and a keyboard, and filmed. */
export async function openScreen(origin: string, cookies: string) {
  const profile = mkdtempSync(join(tmpdir(), "external-agent-chrome-"));
  const browser = await launch(findChrome(), profile);
  const tab = await openTab(browser, SIZES[0], { origin, cookies });
  // A second line to the same tab, for the mouse and the film.
  const { targetInfos } = await browser.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>(
    "Target.getTargets",
  );
  const pages = targetInfos.filter((i) => i.type === "page");
  let sessionId = "";
  for (const { targetId } of pages) {
    const line = await browser.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    const { result } = await browser.send<{ result: { value: boolean } }>(
      "Runtime.evaluate",
      { expression: "Boolean(window.__mine)", returnByValue: true },
      line.sessionId,
    );
    await tab.run("window.__mine = true");
    const again = await browser.send<{ result: { value: boolean } }>(
      "Runtime.evaluate",
      { expression: "Boolean(window.__mine)", returnByValue: true },
      line.sessionId,
    );
    if (!result.value && again.result.value) sessionId = line.sessionId;
    await tab.run("delete window.__mine");
  }
  if (!sessionId) throw new Error("the app's tab wasn't found");
  const s = <T>(method: string, params: object = {}) => browser.send<T>(method, params, sessionId);
  await s("Page.enable");

  const frames: { at: number; jpeg: Buffer }[] = [];
  browser.on("Page.screencastFrame", (p, from) => {
    if (from !== sessionId) return;
    frames.push({ at: Date.now(), jpeg: Buffer.from(String(p.data), "base64") });
    void s("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
  });

  /** The middle of what `find` gives (an expression for an element), once it is on screen and holds still. */
  const spot = (what: string, find: string) =>
    until(
      what,
      () =>
        tab.run<{ x: number; y: number } | null>(`(async () => {
          const at = () => { const r = (${find})?.getBoundingClientRect(); return r && r.width && r.height ? r : null; };
          const a = at(); if (!a) return null;
          await new Promise((ok) => setTimeout(ok, 120));
          const b = at(); if (!b || Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 1) return null;
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        })()`),
      20_000,
    );
  const click = async (what: string, find: string) => {
    const { x, y } = await spot(what, find);
    await s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await Bun.sleep(250);
    const button = { x, y, button: "left", clickCount: 1 };
    await s("Input.dispatchMouseEvent", { type: "mousePressed", ...button });
    await s("Input.dispatchMouseEvent", { type: "mouseReleased", ...button });
  };
  /** Typed key by key, as a person would. */
  const type = async (text: string) => {
    for (const char of text) {
      await tab.insertText(char);
      await Bun.sleep(25);
    }
  };
  return {
    tab,
    click,
    type,
    enter: () => tab.press("Enter"),
    film: () => s("Page.startScreencast", { format: "jpeg", quality: 80, maxWidth: 1440, maxHeight: 900 }),
    /** Writes what was filmed since `film`, at its real pace. False where no ffmpeg was given. */
    async cut(file: string, ffmpeg: string | undefined) {
      await s("Page.stopScreencast");
      const first = frames[0];
      if (!ffmpeg || !first) return false;
      const fps = 8;
      const encoder = Bun.spawn(
        [
          ffmpeg,
          "-y",
          "-loglevel",
          "error",
          "-f",
          "image2pipe",
          "-c:v",
          "mjpeg",
          "-framerate",
          String(fps),
          "-i",
          "pipe:0",
          "-c:v",
          "libvpx-vp9",
          "-b:v",
          "2M",
          "-crf",
          "12",
          "-deadline",
          "realtime",
          "-cpu-used",
          "8",
          "-pix_fmt",
          "yuv420p",
          file,
        ],
        { stdin: "pipe", stdout: "ignore", stderr: "inherit" },
      );
      let i = 0;
      for (let at = first.at; at <= Date.now(); at += 1000 / fps) {
        while (frames[i + 1] && (frames[i + 1] as { at: number }).at <= at) i++;
        encoder.stdin.write((frames[i] as { jpeg: Buffer }).jpeg);
        if (i % 20 === 0) await encoder.stdin.flush();
      }
      await encoder.stdin.end();
      return (await encoder.exited) === 0;
    },
    async close() {
      await tab.close();
      browser.close();
      await browser.exited;
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
