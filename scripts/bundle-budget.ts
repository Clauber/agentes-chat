/**
 * The web app's weight before its first screen, against a budget: CI fails when a change makes the first load heavier
 * than it allows (a page's code pulled into the start, a big library imported where a lazy one was). Sizes are gzip,
 * as a browser downloads them. `bun scripts/bundle-budget.ts [dist]`; raise a number here only on purpose.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** KiB, gzip. */
export const BUDGET = {
  /**
   * The entry and every chunk index.html preloads with it: what runs before anything shows (785: an agent's face no
   * longer imports the sky's module, which imports the face, so the bundler splits the sky's code into chunks of its
   * own; the same code in more files, ADR 0084 §26; 786: the English words of an agent's tool servers, ADR 0032; 788:
   * the kit's one dialog frame with its "Discard changes?" line, and the kit's words in the person's language; 790:
   * the English words of the voice setup's choices, rebuilt with one way per option; 794: with the web's own settings
   * row gone, Notifications no longer shares a chunk with the web push code the shell loads, so the bundler splits that
   * code, the outside chat app's row and its QR code into chunks of their own, some preloaded; 796: the card an agent's
   * question for the person's location or a choice shows in the chat; 797: the calls for a change to a skill, a wiki
   * folder's repository and who may use an app, and what each is refused for, on code that already filled 796; 798:
   * what Home shows and in what order, ADR 0135, a few lines on code that already filled 797; 799: Home's own name on
   * the card of a widget taken off it, ADR 0135, three lines on code that already filled 798; 801: the
   * English words of the tool servers a person's right hand uses, ADR 0137, over a KiB on code that already filled 799;
   * 802: the English words of a paid plan that outlives its workspace, ADR 0079, about fifteen lines on code that
   * already filled 801).
   */
  startJs: 802,
  /**
   * The stylesheets index.html loads (119: the widgets' six kinds and their agent's foot, ADR 0135; 120: the dark
   * fields' soft rim, its top highlight and short shadow, shared by every field, search, filter and the composer; 121:
   * the dark theme's three tones, ADR 0339: the grounds of the other two and what each adds to a fill that is a share
   * of the ink, a quarter of a KiB on styles that already filled 120, and a list of who has access told in sections, a
   * text with its changes marked in place, and a settings row whose control goes under its words from their edge; 122:
   * an offer taken keeps its card as one line, ADR 0061, about 200 bytes, and words 8 from the plate of the button
   * beside them, about ten short rules, on styles that already filled 121).
   */
  startCss: 122,
  /**
   * Any one script of the app, a page's or a library's (not the diagram frame's own files). The biggest is what the
   * app's pages share (238: the notifications of agents' own email, and its addresses shown with no unseen character,
   * ADR 0333; its pages load on their own; 239: a routine that waits for its agent's AI and not for the computer, a few
   * lines on code that already filled 238; 240: older messages read again after a lost connection, ADR 0268, and
   * "Continue all" saying how many went on, a few lines on code that already filled 239; 241: the way to Meta Ads' ad
   * accounts and Pages, ADR 0170, a few lines on code that already filled 240; their page loads on its own;
   * and a face before every name a line says does something; 242: how a colleague's folded result starts, about three
   * lines and never a link cut in two, ADR 0034, a few lines on code that already filled 241).
   */
  chunk: 242,
  /**
   * One language's words (loaded with the app, the person's language only; 365: the widgets' six kinds, ADR 0135; 366:
   * an AI account its provider put on hold, a state of its own, and product analytics' note and switch, ADR 0274; 367:
   * the numbers a person names to lead their right hand's weekly card, and the one question asking for them; 368: an
   * agent's week against its usual, its card row and its page's Desempenho, ADR 0177; 370: a code session's overview,
   * its conversations, phones and terminals' caps, and its milestones in the chat, ADR 0215 §15–§19; 375: plugins, their
   * store entries, each one's steps and Settings' group, ADR 0280; 376: paying for a workspace from an outside chat, its
   * plan page and plan-hold lines, ADR 0187 §11; 378: what a code session's agent runs, live, and its conversations'
   * names and closing, ADR 0215 §4 and §16; 380: the card and the receipt of each change the right hand makes in the
   * workspace as the person, about 80 of them, ADR 0137; 381: what "Nunca perguntar" still holds back in a run a
   * webhook or an app's message started, and that refusal's reason; 383: an agent with no internet, its line, receipt,
   * inbox item and the computer's way back to its usual connection, ADR 0237; 385: voice calls, their ring, small
   * window, recap and settings card, ADR 0298; 389: 32 more one-click MCP servers with their asks, and the sign-in
   * through the computer, ADR 0299). The 52 strings for widget looks and actions (ADR 0324) add 678 bytes to the
   * largest compressed dictionary, Russian, bringing it to 390 KiB; 391: a model that reads images on an endpoint,
   * and the tools left for search when an AI caps them, ADR 0146 and 0087, and five strings for allowing a switched-off
   * capability or browser from the chat in one click and an OS permission allowed on the computer, ADR 0303, and a
   * browser named for the computer it runs on, the list's "Other browsers" and each browser's count of agents; 392:
   * the line under a reply that went ahead without asking, its Undo and the way back to cards, ADR 0173 (391.5); 395:
   * an outside meeting's card with every way it can end, the page its guest films and the refusals to join one, ADR
   * 0298; 396: a GIF that is gone, stickers with no agents yet, an account sign-in's refusal that says why, and what an
   * agent does in that meeting and who was there, ADR 0298; 398: people brought into a direct call as its guests, what
   * marks them and what they are refused, and how fast an agent speaks in calls, ADR 0298, and a computer where agents
   * can't run anything, its line, its page's notice and what to do, ADR 0096; 400: the agents' own email, its page,
   * settings, notices and a domain's records with each way they can fail, ADR 0333; 401: what an app's connection, a
   * long read and a file say when they stop, four sentences on words that already filled 400; 402: a coding session in
   * the chat, its card, steps, files, review and merge, and naming one with #, ADR 0320; 403: the folders of an agent's
   * email, why one is in Spam and the way out, and where a domain's records go, ADR 0333; 410: the questions before a
   * run stops, who sees a new dashboard, and the choices the message box and the Vault gained, on words that already
   * filled 403; 412: the signature under an agent's emails, its kinds, backgrounds and what each is refused for, ADR
   * 0333, and choosing which steps of a call's recap become tasks, ADR 0298, on words that already filled 410; 413:
   * two-step sign-in, setting it up, its recovery codes and its way out, ADR 0352, on words that already filled 412;
   * 414: the wiki's folders, its one access, each folder's own Git repository and the page that holds, ADR 0023 and
   * 0319; 417: who sees and edits a skill, what its evaluation found and the way of a change to it, a sync's preview
   * and what it can't settle by itself, and who may use each app, ADR 0348, 0319 and 0350; 418: whose notifications a
   * person gets, by name, on words that already filled 417; 419: the phone's widget with the agents at work, on words
   * that already filled 418; 420: the tool servers a person's right hand uses, ADR 0137, on words that already
   * filled 419.
   */
  locale: 420,
} as const;

const kib = (bytes: number) => Math.round(bytes / 1024);
const gzip = (file: string) => Bun.gzipSync(readFileSync(file)).byteLength;

export function weigh(dist: string) {
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const scripts = [
    ...html.matchAll(/<(?:script[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="\/(assets\/[^"]+\.js)"/g),
  ];
  const styles = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/(assets\/[^"]+\.css)"/g)];
  const all = readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".js"));
  const sizes = new Map(all.map((f) => [f, gzip(join(dist, "assets", f))]));
  const locale = /^(en|pt-BR|es|fr|de|it|nl|ja|ko|zh-Hans|id|tr|pl|ru)-[\w-]+\.js$/;
  const biggest = (filter: (f: string) => boolean) =>
    [...sizes].filter(([f]) => filter(f)).reduce((a, b) => (b[1] > a[1] ? b : a), ["", 0] as [string, number]);
  return {
    startJs: kib(scripts.reduce((s, m) => s + (sizes.get((m[1] ?? "").slice(7)) ?? 0), 0)),
    startCss: kib(styles.reduce((s, m) => s + gzip(join(dist, m[1] ?? "")), 0)),
    // Mermaid's two files run only in the diagram's sandboxed frame (apps/web/src/lib/mermaid.ts).
    chunk: biggest((f) => !locale.test(f) && !/^mermaid(\.min|-frame)-/.test(f)),
    locale: biggest((f) => locale.test(f)),
  };
}

/**
 * The scripts that import each other in a ring: the first to run finds the others' values missing, and the page breaks.
 * Grouping modules by hand can make one (apps/web/vite-workspace-chunks.ts).
 */
export function rings(dist: string): string[] {
  const js = new Bun.Transpiler({ loader: "js" });
  const imports = new Map(
    readdirSync(join(dist, "assets"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => {
        const found = js.scanImports(readFileSync(join(dist, "assets", f), "utf8"));
        return [f, found.filter((i) => i.kind === "import-statement").map((i) => i.path.replace("./", ""))];
      }),
  );
  return [...imports.keys()].filter((file) => {
    const reached = new Set(imports.get(file));
    for (const f of reached) for (const dep of imports.get(f) ?? []) reached.add(dep);
    return reached.has(file);
  });
}

if (import.meta.main) {
  const dist = process.argv[2] ?? "apps/web/dist";
  const w = weigh(dist);
  const rows: [string, number, number, string][] = [
    ["start JS", w.startJs, BUDGET.startJs, ""],
    ["start CSS", w.startCss, BUDGET.startCss, ""],
    ["biggest chunk", kib(w.chunk[1]), BUDGET.chunk, w.chunk[0]],
    ["biggest locale", kib(w.locale[1]), BUDGET.locale, w.locale[0]],
  ];
  let over = false;
  for (const [name, size, budget, file] of rows) {
    const bad = size > budget;
    over ||= bad;
    console.log(`${bad ? "OVER" : "ok  "} ${name}: ${size} KiB gzip (budget ${budget})${file ? ` ${file}` : ""}`);
  }
  if (over) {
    console.error("The web app's first load is over its budget (scripts/bundle-budget.ts).");
    process.exit(1);
  }
  const ring = rings(dist);
  if (ring.length > 0) {
    console.error(`Scripts that import each other in a ring: ${ring.join(", ")}`);
    process.exit(1);
  }
}
