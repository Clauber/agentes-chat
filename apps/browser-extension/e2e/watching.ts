import assert from "node:assert/strict";
import { resolve } from "node:path";
import type { ModelRequest } from "../../../packages/providers/src";
import type { FakeReply } from "../../../packages/providers/src/fake";
import { glide, pause, picture, record, until } from "./panel";
import { type Mate, team, told } from "./team";

/** A price the browser looks at by itself: nothing reaches the server or a model until it falls (ADR 0341 §6). */
type Watch = { was: string; when: object; last: { value: string }; next: number; misses: number; news?: object };
const crew: Mate[] = [{ name: "Bia", role: "Financeiro", color: "teal" }];
const heard: string[] = [];
function reply(_: Mate, req: ModelRequest): FakeReply {
  const last = told(req);
  heard.push(last);
  const says = last.includes("stopped watching")
    ? "Parei de vigiar a Caixa kraft M: o preço saiu da página."
    : "O preço caiu para **R$ 2,85** na Embala Modelo. Suas 200 caixas saem por R$ 618,00 com o frete. Coloco no carrinho?";
  return { chunks: ["", says], hold: Bun.sleep(700) };
}

const shop: { price: string | null; term: string } = { price: "3,10", term: "4 dias úteis" };
let looks = 0;
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    if (new URL(request.url).pathname !== "/price")
      return new Response(Bun.file(resolve(import.meta.dir, "shop.html")));
    looks++;
    return Response.json(shop);
  },
});
const PAGE = `http://localhost:${site.port}/caixa-kraft-m`;
const { ctx, beside, close } = await team(crew, reply);

let cut = async () => {};
try {
  const { page, panel } = await beside(PAGE);
  const [worker] = ctx.serviceWorkers();
  assert(worker);
  const watches = async () =>
    ((await worker.evaluate("chrome.storage.local.get('watches')")) as { watches?: Watch[] }).watches ?? [];
  /** The hour goes by: every watch is due, and the minute's alarm rings. */
  const later = async () => {
    const all = (await watches()).map((w) => ({ ...w, next: 0 }));
    await worker.evaluate(
      `chrome.storage.local.set(${JSON.stringify({ watches: all })}).then(() => chrome.alarms.create('reconnect', { when: Date.now(), periodInMinutes: 1 }))`,
    );
  };
  const middle = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    assert(box, selector);
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  const choose = async (selector: string) => {
    await panel.click("Adicionar");
    await panel.choose("Vigiar esta página");
    await panel.has("Clique no valor que você quer vigiar");
    const [x, y] = await middle(selector);
    await glide({ x, y }, false);
    await page.mouse.move(x, y);
    await page.mouse.click(x, y);
  };
  cut = record();
  await pause(1200);
  // One digit group of a price written in four pieces: the whole price is what is meant.
  await choose("#whole");
  await panel.has("Vigiar este preço");
  await picture("30-vigiar");
  await pause(2200);
  await panel.click("Começar a vigiar");
  await panel.has("Vigiando");
  await until(async () => (await watches()).length === 1, "the watch");
  const [watch] = await watches();
  assert.equal(watch?.was, "R$ 3,10");
  assert.deepEqual(watch?.when, { kind: "below", value: 2.9 });
  await picture("31-vigiando");
  await pause(1500);

  // A look that finds nothing new tells nobody.
  shop.price = "2,95";
  const before = looks;
  await later();
  await until(async () => (await watches())[0]?.last.value === "R$ 2,95", "a look");
  assert.equal(looks, before + 1);
  assert.equal(heard.length, 0);
  assert.equal(ctx.pages().length, 1, "its tab is closed");
  await until(async () => (await watches())[0]?.news === undefined, "no news");

  shop.price = "2,85";
  await later();
  await panel.has("Suas 200 caixas saem por R$ 618,00");
  assert.equal(heard.length, 1);
  assert.match(heard[0] ?? "", /now: R\$ 2,85/);
  assert.match(heard[0] ?? "", /fell to 2.9 or less/);
  assert.equal((await watches()).length, 0, "a price that fell is told once");
  await picture("32-caiu");
  await pause(2500);

  // Any other text: told when it changes, and it goes on.
  await choose("#term");
  await panel.has("Vigiar isto");
  await picture("33-texto");
  await panel.click("Começar a vigiar");
  await panel.has("Vigiando. Aviso quando");
  await picture("34-comecou");
  shop.price = null;
  await later();
  // A page that is slow, or down, isn't gone at once.
  for (const misses of [1, 2])
    await until(async () => (await watches())[0]?.misses === misses, "a look that doesn't find it", 40_000).then(later);
  await until(async () => !(await watches()).length, "the watch's end", 40_000);
  await panel.has("Parei de vigiar");
  await picture("35-saiu");
  console.log("WATCHING: ok");
} catch (error) {
  await picture("99-falhou", 0);
  throw error;
} finally {
  await cut();
  await close();
  await site.stop(true);
}
process.exit(0);
