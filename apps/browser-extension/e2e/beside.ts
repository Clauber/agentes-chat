import assert from "node:assert/strict";
import { resolve } from "node:path";
import { eq, schema } from "../../../packages/db/src";
import type { ModelRequest } from "../../../packages/providers/src";
import type { FakeReply } from "../../../packages/providers/src/fake";
import { browser, joinByInvitation, signUp } from "../../server/test/harness";
import { drag, glide, pause, picture, record, until } from "./panel";
import { type Mate, team, told } from "./team";

/**
 * What the panel does with the page in front of the person: what the team knows of it, words they select turned into a
 * reply in the page's own field, one thing pointed at, and other tabs in one question. Everything is real but what each
 * model answers.
 */
const THINK_MS = Number(process.env.THINK_MS ?? 700);
const crew: Mate[] = [
  { name: "Theo", role: "Comercial", color: "amber" },
  { name: "Nina", role: "Site", color: "violet", accessory: "bow" },
];
const LONG =
  "Oi, Clara! Está incluído, sim. A proposta cobre cardápio impresso, redes e aplicativos de entrega por 12 meses.\n\nPosso reservar o dia 7 para as fotos?";
const SHORT = "Oi, Clara! Está incluído, sim. Posso reservar o dia 7?";
const heard: string[] = [];
function reply(agent: Mate, req: ModelRequest): FakeReply {
  const last = told(req);
  heard.push(last);
  const says = last.includes("Mais curto")
    ? `\`\`\`text\n${SHORT}\n\`\`\``
    : last.includes("Escreva uma resposta")
      ? `Está na proposta, item 4\n\n\`\`\`text\n${LONG}\n\`\`\``
      : agent.name === "Nina"
        ? "O total não acompanha a duração: está fixo em **R$ 450,00**. O certo para 2 horas é R$ 900,00."
        : "A Clara perguntou do aplicativo, e isso já está no negócio. Só falta a data.";
  return { chunks: ["", says], hold: Bun.sleep(THINK_MS) };
}

/** A page that says it is one of the app's own, at an address that isn't the server's. */
const APP = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="agentes-chat" content="app">
  <title>Dispositivos · agentes.chat</title><nav><a href="#">Drive</a></nav><main><h1>Dispositivos</h1>
  <label for="help">Ajuda quando o outro estiver cheio</label>
  <button id="help" role="switch" aria-checked="true"></button><p data-private>Código 7KQ2-M9X1</p>
  <p id="why">Eles dividem o trabalho</p><input id="link" readonly data-private onfocus="this.select()"
  value="https://chat.example/invite/ONLYKEY"><button id="copy">Copiar</button></main></html>`;
const html = { headers: { "content-type": "text/html" } };
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: ({ url }) =>
    url.endsWith("/app") ? new Response(APP, html) : new Response(Bun.file(resolve(import.meta.dir, "day.html"))),
});
const at = (path: string) => `http://localhost:${site.port}${path}`;
const { t, origin, owner, api, orgId, agentIds, ctx, beside, close } = await team(crew, reply);
const DEAL = at("/negocios/padaria-modelo");
const json = async <T>(response: Response) => {
  assert(response.ok, await response.clone().text());
  return (await response.json()) as T;
};
const rui = browser(t, origin);
await signUp(rui, "rui@example.com");
await joinByInvitation(t, owner, orgId, "rui@example.com", { as: rui });
await t.db.update(schema.users).set({ name: "Rui" }).where(eq(schema.users.email, "rui@example.com"));
const [me] = await t.db.select().from(schema.users).where(eq(schema.users.email, "ada@example.com"));
assert(me);
const dueDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
const channel = await json<{ id: string }>(await owner(`${api}/channels`, { json: { name: "comercial" } }));
await rui(`${api}/channels/${channel.id}/join`, { json: {} });
const said = await json<{ id: string }>(
  await rui(`${api}/channels/${channel.id}/messages`, { json: { body: `Pediram para parcelar em 3 vezes: ${DEAL}` } }),
);
await json(
  await owner(`${api}/issues`, {
    json: { title: "Combinar a data das fotos da Padaria Modelo", dueDate, assignees: [{ type: "person", id: me.id }] },
  }),
);
await t.drain();

let cut = async () => {};
try {
  const { page, panel } = await beside(DEAL);
  /** Moves the pointer there as a hand does, where the film sees it, and presses. */
  const pressAt = async (x: number, y: number) => {
    await glide({ x, y }, false);
    await page.mouse.click(x, y);
  };
  const middle = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    assert(box, selector);
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  cut = record();
  // The browser gives an extension's pages a font of its own, and the panel reads in the app's.
  assert.match(await panel.evaluate<string>("getComputedStyle(document.body).fontFamily"), /^"Source Sans 3/);
  await panel.has("O time já sabe");
  await panel.has("Pediram para parcelar em 3 vezes");
  await panel.has("Combinar a data das fotos da Padaria Modelo");
  await picture("20-time-sabe");
  await pause(2200);

  // Selected words become a reply, in the page's own field, which only the person sends.
  const askForReply = async (shot?: string) => {
    await page.goto(at("/inbox/proposta-de-fotos"));
    await panel.has("Re: Proposta de fotos");
    await Bun.sleep(400);
    const doubt = await page.locator("#doubt").boundingBox();
    assert(doubt);
    await drag(page, { x: doubt.x + 1, y: doubt.y + 12 }, { x: doubt.x + 180, y: doubt.y + doubt.height - 10 });
    if (shot) await picture(shot);
    await pause(900);
    const end = await page.evaluate<{ x: number; y: number }>(
      "(()=>{const r=[...getSelection().getRangeAt(0).getClientRects()].at(-1);return {x:r.right,y:r.top+r.height/2}})()",
    );
    const [x, y] = [end.x + 90, end.y + 6];
    const over = `(()=>{const at=document.elementFromPoint(${x},${y});return at!==document.body&&at?.parentElement===document.documentElement})()`;
    await until(() => page.evaluate<boolean>(over), "the bar beside the words");
    await pressAt(x, y);
    await panel.has("Escreva uma resposta para isto");
  };
  const value = () => page.evaluate<string>("document.querySelector('textarea').value");
  await askForReply("21-selecionar");
  await pressAt(...(await middle("#answer")));
  await until(async () => (await value()) === LONG, "the reply in the field");
  await panel.has("Coloquei no campo. Você envia.");
  assert.match(heard.at(-1) ?? "", /the words selected there/);
  assert.match(heard.at(-1) ?? "", /ready to go/);
  await picture("22-no-campo");
  await pause(2000);
  await panel.click("Mais curto");
  await until(async () => (await value()) === SHORT, "the shorter reply in its place");
  await picture("23-mais-curto");
  await pause(1500);
  await panel.click("Desfazer");
  await until(async () => (await value()) === "", "an empty field again");
  await panel.click("Pôr no campo");
  await until(async () => (await value()) === SHORT, "the reply again");
  assert.equal(await page.evaluate("document.querySelector('#sent').textContent"), "");
  // Written before the field is opened, it goes in as the person opens it.
  await askForReply();
  await panel.has("Clique na página onde o texto entra.");
  await pressAt(...(await middle("#answer")));
  await until(async () => (await value()) === LONG, "the reply in the field opened after it");

  // One thing on the page, pointed at, for the agent that looks after the site.
  await panel.click("Escolher agente");
  await panel.choose("Nina");
  await page.goto(at("/agendar"));
  await panel.has("Agendar · Estúdio Aurora");
  await Bun.sleep(400);
  await panel.click("Adicionar");
  await picture("24-mais");
  await pause(700);
  await panel.choose("Apontar na página");
  await panel.has("Clique no que você quer me mostrar");
  const [x, y] = await middle(".total span:last-child");
  await glide({ x, y }, false);
  await page.mouse.move(x, y);
  await picture("25-apontar");
  await pressAt(x, y);
  await panel.has("O que eu faço aqui?");
  await panel.has("Captura com a marca");
  await panel.enter("textarea", "Escolhi 2 horas e o total continua o de 1");
  await picture("26-apontado");
  await pause(900);
  await panel.press("Enter");
  await panel.has("O total não acompanha a duração");
  assert.match(heard.at(-1) ?? "", /the element they pointed at \(Total\)/);
  assert.match(heard.at(-1) ?? "", /data-price/);
  await picture("27-corrigido");
  await pause(1500);

  // Another tab in the same question, which the agent never had, and which isn't in front.
  const other = await ctx.newPage();
  await other.goto(at("/inbox/proposta-de-fotos"));
  const second = await ctx.newPage();
  await second.goto(DEAL);
  await panel.has("Padaria Modelo · CRM");
  await panel.click("Escolher agente");
  await panel.choose("Theo");
  await panel.click("Adicionar");
  await panel.choose("Outras abas");
  await panel.choose("Re: Proposta de fotos");
  await picture("28-outras-abas");
  await panel.press("Escape");
  await panel.has("2 abas");
  await panel.enter("textarea", "O que falta para fechar?");
  await panel.press("Enter");
  await panel.has("Só falta a data.");
  assert.match(heard.at(-1) ?? "", /the 2 pages open in their browser, shared with you as tab [a-z0-9]+, [a-z0-9]+/);
  await picture("29-duas-abas");
  await pause(1500);

  // Beside the app itself the agent is told what is in sight, but for what is private, and gets no tab of it.
  await second.goto(at("/app"));
  await panel.has("Dispositivos · agentes.chat");
  await Bun.sleep(400);
  await panel.enter("textarea", "Essa chave está ligada?");
  await panel.press("Enter");
  await until(async () => heard.at(-1)?.includes("Essa chave está ligada?"), "the question about the app");
  assert.match(heard.at(-1) ?? "", /a page of agentes\.chat itself/);
  assert.match(heard.at(-1) ?? "", /switch \\"Ajuda quando o outro estiver cheio\\" checked/);
  assert.doesNotMatch(heard.at(-1) ?? "", /7KQ2|shared with you as tab/);
  await picture("30-no-app");
  // Words they select there go too, but not a private field's: it is left with them still selected, for a button.
  const ask = async (words: string) => {
    await panel.enter("textarea", words);
    await panel.press("Enter");
    await until(async () => heard.at(-1)?.includes(words), words);
    return heard.at(-1) ?? "";
  };
  await second.evaluate("getSelection().selectAllChildren(document.querySelector('#why'))");
  await panel.evaluate("dispatchEvent(new Event('focus'))");
  await panel.has("Eles dividem o trabalho");
  assert.match(await ask("Como assim?"), /the words selected there:\\nEles dividem o trabalho/);
  await second.click("#link");
  await second.click("#copy");
  assert.match(await second.evaluate<string>("String(getSelection())"), /ONLYKEY/);
  await panel.evaluate("dispatchEvent(new Event('focus'))");
  await panel.has("Dispositivos · agentes.chat");
  assert.doesNotMatch(await ask("Serve para quem?"), /ONLYKEY|the words selected there/);
  await second.goto(DEAL);

  // What they forward to it in the app is here too, and gone once they delete it there.
  const dm = await json<{ channelId: string }>(await owner(`${api}/dms`, { json: { agentId: agentIds[0] } }));
  const passed = await json<{ id: string }>(
    await owner(`${api}/channels/${dm.channelId}/messages`, { json: { body: "", forward: said.id } }),
  );
  await panel.has("Encaminhada de Rui");
  await picture("31-encaminhada");
  await owner(`${api}/messages/${passed.id}`, { method: "DELETE" });
  await until(async () => !(await panel.text()).includes("Encaminhada de Rui"), "the panel without it");

  // Nothing answers while an admin has every agent paused: the panel says why, until something does. One at work as the
  // pause comes would only go on later, with whatever is said to it meanwhile.
  const runs = () => t.db.select().from(schema.agentRuns);
  await until(async () => (await runs()).every(({ status }) => status === "done"), "every answer");
  const paused = "Theo não respondeu: um admin pausou todos os agentes";
  await json(await owner(`${api}/agents-pause`, { json: {} }));
  await panel.enter("textarea", "Reserva o dia 7?");
  await panel.press("Enter");
  await panel.has(paused);
  await picture("32-pausados");
  await json(await owner(`${api}/agents-pause`, { method: "DELETE" }));
  await panel.enter("textarea", "E agora, o que falta?");
  await panel.press("Enter");
  await until(async () => !(await panel.text()).includes(paused), "an answer in place of why there was none");
  console.log(`BESIDE THE PAGE: ok (${agentIds.length} agents)`);
} catch (error) {
  await picture("99-falhou", 0);
  throw error;
} finally {
  await cut();
  await close();
  await site.stop(true);
}
process.exit(0);
