import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import { height, width } from "./launch";

const display = (...args: string[]) => execFileSync("xdotool", args, { encoding: "utf8" }).trim();
const shots = process.env.EXTENSION_SHOTS;
/** The agents' button in the corner of a page they are on. The selection's bar is another root. */
export const CHIP = 'html > div[style*="bottom"]';

export async function picture(name: string, delay = 620) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  if (delay) await Bun.sleep(delay);
  display("mousemove", "1", String(height - 20));
  execFileSync("scrot", ["-o", join(shots, `${name}.png`)]);
}

/** `EXTENSION_FILM`: a video of the display, at the pace of a person who types and reads (`ffmpeg` on the PATH). */
const film = process.env.EXTENSION_FILM;
export const pause = (ms: number) => (film ? Bun.sleep(ms) : undefined);
export function record() {
  if (!film) return async () => {};
  const size = `${width}x${height}`;
  const input = ["-f", "x11grab", "-framerate", "30", "-video_size", size, "-i", process.env.DISPLAY ?? ":0"];
  const output = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", film];
  const run = Bun.spawn(["ffmpeg", "-y", "-v", "error", ...input, ...output], { stdin: "pipe" });
  return async () => {
    run.stdin.write("q");
    run.stdin.end();
    await run.exited;
  };
}
/** Where the side panel's page begins in the window, and the tab's. */
const PANEL = { x: width - 370, y: 126 };
const TAB = { x: 0, y: 87 };
let mouse = { x: 900, y: 760 };
export async function glide(to: { x: number; y: number }, panel = true) {
  if (!film) return;
  const from = mouse;
  const frame = panel ? PANEL : TAB;
  mouse = { x: Math.round(to.x + frame.x), y: Math.round(to.y + frame.y) };
  for (let i = 1; i <= 18; i++) {
    const at = 1 - (1 - i / 18) ** 3;
    const [x, y] = [from.x + (mouse.x - from.x) * at, from.y + (mouse.y - from.y) * at];
    display("mousemove", String(Math.round(x)), String(Math.round(y)));
    await Bun.sleep(14);
  }
  await Bun.sleep(140);
}

/** Over the page with the button held. On film the display's own pointer does it: moving, it would undo a drag of the driver's. */
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await glide(from, false);
  if (film) {
    display("mousedown", "1");
    await glide(to, false);
    display("mouseup", "1");
    return;
  }
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

export async function until<T>(check: () => Promise<T>, label: string, timeout = 12_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await Bun.sleep(90);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** Run under an isolated Xvfb display. Only native Chrome UI (action shortcut, host permission) needs X11. */
export function toolbar() {
  const win = display("search", "--onlyvisible", "--class", "[Cc]hrom|[Bb]rave|[Ee]dge").split("\n").at(-1);
  if (!win) throw new Error("No Chromium window");
  display("windowfocus", win);
  display("key", "--clearmodifiers", "ctrl+shift+y");
}

export async function allowHost() {
  // Chrome focuses Deny when a site grant is requested. Only the loopback fixtures ask in this test.
  await Bun.sleep(1300);
  display("key", "--clearmodifiers", "Tab", "Return");
}

/**
 * Playwright exposes the website but does not list a native side panel as a Page. Attach to that Chromium target.
 * `open` is what opens it: the toolbar, or a button on a page of the app.
 */
export async function sidePanel(ctx: BrowserContext, page: Page, open: () => unknown = toolbar) {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 6000 }));
  const url = new URL("panel.html", sw.url()).href;
  const c = await ctx.newCDPSession(page);
  await open();
  const panel = await until(
    async () => (await c.send("Target.getTargets")).targetInfos.find((t) => t.url === url),
    "extension side panel",
  );
  const { sessionId } = await c.send("Target.attachToTarget", { targetId: panel.targetId, flatten: false });
  let sequence = 0;
  function send(method: string, params: object) {
    const id = ++sequence;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        c.off("Target.receivedMessageFromTarget", check);
        reject(new Error(method));
      }, 4000);
      function check(event: { sessionId: string; message: string }) {
        if (event.sessionId !== sessionId) return;
        const reply = JSON.parse(event.message);
        if (reply.id !== id) return;
        c.off("Target.receivedMessageFromTarget", check);
        clearTimeout(timer);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      }
      c.on("Target.receivedMessageFromTarget", check);
      void c
        .send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) })
        .catch(reject);
    });
  }
  function panelValue<T>(result: Record<string, unknown>) {
    if (result.exceptionDetails)
      throw new Error(`Could not read the panel ${JSON.stringify(result.exceptionDetails).slice(0, 240)}`);
    return (result.result as { value: T }).value;
  }
  const evaluate = async <T>(expression: string) =>
    panelValue<T>(await send("Runtime.evaluate", { expression, returnByValue: true }));
  const text = () => evaluate<string>("document.body?.innerText??''");
  const has = (part: string) => until(async () => (await text()).includes(part), part);
  await has("Conecte este navegador");

  // Bind the function to the panel document and send labels and selectors as CDP values.
  const doc = await send("Runtime.evaluate", { expression: "document" });
  const { objectId } = doc.result as { objectId?: string };
  if (!objectId) throw new Error("No panel document");
  const onDocument = async <T>(functionDeclaration: string, argument: string) =>
    panelValue<T>(
      await send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration,
        arguments: [{ value: argument }],
        returnByValue: true,
      }),
    );
  const place = (name: string) =>
    onDocument<{ x: number; y: number } | null>(
      `function (name) {
        const button = [...this.querySelectorAll("button, summary, [role^=menuitem], [role=option]")].find(b =>
          !b.disabled && (b.innerText.trim() === name || b.getAttribute("aria-label")?.split(" · ")[0] === name)
        );
        if (!button) return null;
        button.scrollIntoView({ block: "nearest" });
        const r = button.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }`,
      name,
    );
  const click = async (name: string, timeout?: number) => {
    let was: Awaited<ReturnType<typeof place>> = null;
    // A menu still on its way in has its items elsewhere a moment later.
    const pos = await until(
      async () => {
        const now = await place(name);
        const still = now && was && now.x === was.x && now.y === was.y;
        was = now;
        return still ? now : null;
      },
      name,
      timeout,
    );
    await glide(pos);
    for (const type of ["mousePressed", "mouseReleased"])
      await send("Input.dispatchMouseEvent", { type, ...pos, button: "left", clickCount: 1 });
  };
  const enter = async (selector: string, value: string) => {
    await until(
      () =>
        onDocument<boolean>(
          `function (selector) {
            const field = this.querySelector(selector);
            if (!field) return false;
            field.focus();
            return this.activeElement === field;
          }`,
          selector,
        ),
      selector,
    );
    for (const text of film ? value : [value]) {
      await send("Input.insertText", { text });
      await pause(28);
    }
  };
  const press = async (key: "Enter" | "Escape") => {
    const code = key === "Enter" ? 13 : 27;
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {
        type,
        key,
        code: key,
        windowsVirtualKeyCode: code,
        ...(type === "keyDown" && key === "Enter" ? { text: "\r" } : {}),
      });
  };
  return { text, has, click, choose: click, enter, press, sw, evaluate };
}
