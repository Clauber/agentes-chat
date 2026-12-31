/**
 * Whether the Linux app makes sound and plays clips on this system: it opens on a page served here, which has the app
 * play a sound (`this_mac` `sound`), then plays a clip and two voice messages itself. Each must be heard on the sound
 * server's own output, none may hold the page, and the page must load once: again means its process ended.
 *
 *   bun apps/desktop/scripts/linux-media.ts <app> <folder>
 *
 * It wants a sound server that answers, `parec`, `xvfb-run`, `dbus-run-session` and, unless the folder has the clips
 * already, `ffmpeg`. Run by the Desktop workflow.
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SAMPLE_RATE } from "../../../packages/ui/src/sfx/synth";

const [app, folder] = process.argv.slice(2);
if (!app || !folder) {
  console.error("usage: bun apps/desktop/scripts/linux-media.ts <app> <folder>");
  process.exit(2);
}

/** What people send: a video, a browser's voice message, a phone's. */
const CLIPS = {
  "clip.mp4": "-f lavfi -i testsrc=size=640x360:rate=30 -c:v libx264 -pix_fmt yuv420p -c:a aac",
  "voice.webm": "-c:a libopus",
  "voice.m4a": "-c:a aac",
};
/** A page held longer than this is the freeze a sound must never bring. */
const MOST_HELD_MS = 2500;
const TIMEOUT_MS = 150_000;

mkdirSync(folder, { recursive: true });
for (const [name, args] of Object.entries(CLIPS)) {
  const file = join(folder, name);
  if (existsSync(file)) continue;
  const made = Bun.spawnSync(
    ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440", ...args.split(" "), "-t", "2", file],
    { stderr: "inherit" },
  );
  if (!made.success) throw new Error(`ffmpeg couldn't make ${name}`);
}

/** Runs in the app's page. */
async function page(rate: number, clips: string[]) {
  let held = 0;
  let last = performance.now();
  setInterval(() => {
    held = Math.max(held, performance.now() - last);
    last = performance.now();
  }, 20);
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const appSound = async () => {
    const pcm = new Int16Array(rate / 2).map((_, i) => Math.sin((i * 2 * Math.PI * 880) / rate) * 9000);
    let bytes = "";
    for (const b of new Uint8Array(pcm.buffer)) bytes += String.fromCharCode(b);
    const tauri = (window as never as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: object) => Promise<void> } })
      .__TAURI_INTERNALS__;
    await tauri.invoke("this_mac", { request: { kind: "sound", samples: btoa(bytes) } });
    await wait(1500);
  };
  const plays = (src: string) => () =>
    new Promise<void>((done, failed) => {
      const media = document.createElement(src.endsWith(".mp4") ? "video" : "audio");
      media.onended = () => done();
      media.onerror = () => failed(new Error(`error ${media.error?.code}: ${media.error?.message}`));
      setTimeout(() => failed(new Error(`stuck at ${media.currentTime} s`)), 20_000);
      media.src = src;
      document.body.append(media);
      media.play().catch(failed);
    });
  const steps: [string, () => Promise<void>][] = [
    ["the app's sound", appSound],
    ...clips.map((clip): [string, () => Promise<void>] => [clip, plays(`/${clip}`)]),
    ["the app's sound, after them", appSound],
  ];
  await wait(1000);
  for (const [name, run] of steps) {
    held = 0;
    last = performance.now();
    const error = await run().then(
      () => null,
      (e) => String(e),
    );
    await fetch("/step", { method: "POST", body: JSON.stringify({ name, error, heldMs: Math.round(held) }) });
  }
  await fetch("/done", { method: "POST" });
}
const script = new Bun.Transpiler({ loader: "ts" }).transformSync(
  `(${page.toString()})(${SAMPLE_RATE}, ${JSON.stringify(Object.keys(CLIPS))})`,
);

let loudest = 0;
const recorder = Bun.spawn(["parec", "-d", "@DEFAULT_MONITOR@", "--format=s16le", "--rate=44100", "--channels=1"], {
  stderr: "inherit",
});
void (async () => {
  let odd: number | null = null;
  for await (const chunk of recorder.stdout) {
    for (const byte of chunk) {
      if (odd === null) odd = byte;
      else {
        loudest = Math.max(loudest, Math.abs(((byte << 24) >> 16) | odd));
        odd = null;
      }
    }
  }
})();

const problems: string[] = [];
let loads = 0;
let finish = (_: string) => {};
const finished = new Promise<string>((done) => {
  finish = done;
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/step") {
      const { name, error, heldMs } = (await request.json()) as { name: string; error: string | null; heldMs: number };
      await Bun.sleep(700);
      console.log(`${name}: ${error ?? "played"}, loudest ${loudest}, the page held ${heldMs} ms`);
      if (error) problems.push(`${name}: ${error}`);
      if (loudest < 100) problems.push(`${name} wasn't heard`);
      if (heldMs > MOST_HELD_MS) problems.push(`${name} held the page for ${heldMs} ms`);
      loudest = 0;
      return new Response();
    }
    if (pathname === "/done") {
      finish("done");
      return new Response();
    }
    const clip = pathname.slice(1);
    if (clip in CLIPS) return new Response(Bun.file(join(folder, clip)));
    if (pathname !== "/") return new Response(null, { status: 404 });
    if (++loads > 1) finish("the page's process ended: the app loaded the page again");
    return new Response(`<!doctype html><title>media</title><body><script>${script}</script>`, {
      headers: { "content-type": "text/html" },
    });
  },
});

const home = mkdtempSync(join(tmpdir(), "linux-media-"));
const config = join(home, ".config/chat.agentes.desktop");
mkdirSync(config, { recursive: true });
writeFileSync(
  join(config, "servers.json"),
  JSON.stringify({ current: server.url.origin, servers: [server.url.origin] }),
);
const opened = Bun.spawn(["xvfb-run", "-a", "-s", "-screen 0 1440x900x24", "dbus-run-session", "--", resolve(app)], {
  env: {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_CACHE_HOME: join(home, ".cache"),
  },
  stdout: "inherit",
  stderr: "inherit",
});
const how = await Promise.race([
  finished,
  opened.exited.then((code) => `the app ended (${code})`),
  Bun.sleep(TIMEOUT_MS).then(() => "the page never finished"),
]);
if (how !== "done") problems.push(how);
opened.kill();
recorder.kill();
for (const problem of problems) console.error(`::error::${problem}`);
process.exit(problems.length ? 1 : 0);
