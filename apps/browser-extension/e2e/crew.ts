import assert from "node:assert/strict";
import { liveInput } from "../../../packages/engine/src/tools/live";
import { browserFixture } from "../../server/test/browser-fixture";
import { launch } from "./launch";

export type Said = { ms: number; told: number; content: string; isError?: boolean };

/**
 * Agents at work in the same tab, in a real browser with the real extension and server. Only the models are missing:
 * what each of them writes is given to `ask`. The first agent is Dev, `others` come after it.
 */
export async function crewOn(url: string, others: string[], options: Parameters<typeof browserFixture>[1] = {}) {
  const port = Number(process.env.EXTENSION_TEST_PORT ?? 49784);
  const origin = `http://127.0.0.1:${port}`;
  const fixture = await browserFixture(others, { ...options, env: { PUBLIC_URL: origin, ...options.env } });
  const { t, api, owner, agentIds, paired, working, speakFrom } = fixture;
  const server = Bun.serve({ port, hostname: "127.0.0.1", idleTimeout: 120, fetch: (r) => t.app.fetch(r) });
  const ctx = await launch();
  const close = async () => {
    await ctx.close();
    await server.stop(true);
    await t.close();
  };
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto(url);
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    const popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${new URL(sw.url()).host}/panel.html`);
    const tell = <T>(message: object) => popup.evaluate<T>(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
    /** One request to all of them, as the panel sends it. What they were asked before is over by then. */
    const request = () => {
      const id = crypto.randomUUID();
      return Promise.all(agentIds.map((agent, i) => working(agent, { team: agentIds, clientId: `${id}:${i}` })));
    };
    let agents = await request();
    const again = async () => {
      agents = await request();
    };
    // This browser in place of the fixture's own.
    const { code } = (await (await owner(`${api}/devices/browsers`, { json: { agentIds } })).json()) as {
      code: string;
    };
    await owner(`${api}/devices/browsers/${paired.id}`, { method: "DELETE" });
    assert((await tell<{ ok: boolean }>({ type: "pair", pairing: `${origin} ${code}`, name: "Work" })).ok, "pair");
    for (let i = 0; i < 40; i++) {
      const { value } = await tell<{ value?: { online?: boolean } }>({ type: "view" });
      if (value?.online) break;
      await Bun.sleep(100);
    }
    const credential = "chrome.storage.local.get('credential').then(({ credential }) => credential.token)";
    speakFrom(await popup.evaluate<string>(credential));
    const tabId = await popup.evaluate<number>(
      `chrome.tabs.query({url:${JSON.stringify(`${url}*`)}}).then(([t])=>t.id)`,
    );
    // Sharing takes the tab in front.
    await page.bringToFront();
    const sharing = performance.now();
    const shared = await tell<{ ok: boolean; issue?: string; value: { seen?: Record<string, string> } }>({
      type: "share",
      agentIds,
      tabId,
      origin: new URL(url).origin,
      look: agentIds,
    });
    assert(shared.ok, `share: ${shared.issue}`);
    console.log(`shared with all, each with the page in hand: ${Math.round(performance.now() - sharing)} ms`);
    const [dev] = agents;
    const tool = dev && (await t.engine.tools.granted(dev.ctx)).find(({ name }) => name === "personal_browser");
    /** `pace`: the script comes a line at a time, that many ms apart, as a model writes it. */
    const ask = async (i: number, script: string, pace = 0): Promise<Said> => {
      const from = performance.now();
      const agent = agents[i];
      if (!agent) throw new Error(`no agent ${i}`);
      const lines = script.split("\n");
      const live = liveInput({ do: `${lines[0]}\n` });
      const call = { toolUseId: crypto.randomUUID(), name: "personal_browser", input: live.input };
      const asked = pace ? t.engine.tools.invoke({ ...agent.ctx, live }, call) : agent.invoke({ do: script });
      for (let at = 2; pace && at <= lines.length; at++) {
        await Bun.sleep(pace);
        live.write({ do: `${lines.slice(0, at).join("\n")}\n` }, at < lines.length);
      }
      if (pace && lines.length < 2) live.write(live.input, false);
      const result = await asked;
      if (result.type !== "result") throw new Error(`agent ${i}: ${result.type}`);
      const told = Math.round(performance.now() - from);
      // Answered before its steps were done, it hears of what came to nothing as its turn ends.
      const { content, isError } = result.output;
      const left = content.includes("Still being done") ? await tool?.left?.(agent.ctx, "") : "";
      return {
        ms: Math.round(performance.now() - from),
        told,
        content: `${content}${left ? `\n${left}` : ""}`,
        isError: isError || !!left,
      };
    };
    return { page, popup, tell, tabId, agentIds, seen: shared.value.seen ?? {}, ask, again, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export const show = (name: string, { ms, told, content, isError }: Said) =>
  console.log(`${name}: ${ms} ms, told at ${told}${isError ? " FAILED" : ""}\n${content.slice(0, 1400)}\n`);
