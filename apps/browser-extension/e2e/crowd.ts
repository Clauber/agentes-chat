import assert from "node:assert/strict";
import { resolve } from "node:path";
import type { ModelRequest } from "../../../packages/providers/src";
import type { FakeReply } from "../../../packages/providers/src/fake";
import { pause, picture, record, until } from "./panel";
import { type Mate, tabIn, team, told } from "./team";

/**
 * One request from the panel to six agents, all at work in the same tab: the extension, its side panel, the server and
 * every agent's run are real. Only what each model answers is written here, after `THINK_MS`.
 */
const THINK_MS = Number(process.env.THINK_MS ?? 700);
type Step = Record<string, unknown>;
const crew: (Mate & { steps: Step[]; says: string })[] = [
  {
    name: "Theo",
    role: "Cadastro",
    color: "amber",
    steps: [
      { action: "fill", on: "Nome do produto", text: "Vaso Orla de cerâmica" },
      { action: "fill", on: "Marca", text: "Aurora" },
      { action: "select", on: "Categoria", text: "Casa" },
    ],
    says: "Nome, marca e categoria prontos.",
  },
  {
    name: "Bia",
    role: "Preços",
    color: "teal",
    accessory: "headphones",
    steps: [
      { action: "fill", on: "Preço de venda", text: "189,90" },
      { action: "fill", on: "Custo", text: "74,00" },
      { action: "click", on: "Calcular margem" },
    ],
    says: "R$ 189,90, com margem de **61%**.",
  },
  {
    name: "Nina",
    role: "Textos",
    color: "violet",
    accessory: "bow",
    steps: [
      { action: "fill", on: "Texto da descrição", text: "Feito à mão, com esmalte azul e base sem brilho." },
      {
        action: "fill",
        on: "Resumo para o Google",
        text: "Vaso de cerâmica feito à mão, com frete para todo o Brasil.",
      },
    ],
    says: "Descrição e resumo do Google escritos.",
  },
  {
    name: "Otto",
    role: "Estoque",
    color: "sky",
    accessory: "cap",
    steps: [
      { action: "fill", on: "Código", text: "VAS-014" },
      { action: "fill", on: "Quantidade", text: "24" },
      { action: "select", on: "Depósito", text: "Recife" },
    ],
    says: "24 unidades em Recife, código VAS-014.",
  },
  {
    name: "Rui",
    role: "Variações",
    color: "rose",
    steps: ["Azul", "Areia", "Grafite"].flatMap((text) => [
      { action: "fill", on: "Nova cor", text },
      { action: "click", on: "Adicionar cor" },
      { action: "wait", text },
    ]),
    says: "Três cores: azul, areia e grafite.",
  },
  {
    name: "Tina",
    role: "Entrega",
    color: "green",
    accessory: "hat",
    steps: [
      { action: "fill", on: "Peso em gramas", text: "850" },
      { action: "fill", on: "Prazo em dias", text: "4" },
      { action: "click", on: "Consultar frete" },
      { action: "wait", text: "R$ 18,90" },
    ],
    says: "Frete a partir de R$ 18,90, em 4 dias.",
  },
];
const turns = new Map<string, number>();
const seen: string[] = [];
const PUBLISH = "Pode publicar";
function reply(agent: (typeof crew)[number], req: ModelRequest): FakeReply {
  if (JSON.stringify(req.messages).includes(PUBLISH)) {
    const done = told(req).includes("tool_result") || turns.has("published");
    if (done) return { chunks: ["", "Publicado. O vaso já está na loja."], hold: Bun.sleep(THINK_MS / 2) };
    turns.set("published", 1);
    return {
      chunks: [""],
      hold: Bun.sleep(THINK_MS),
      toolUses: [
        {
          name: "personal_browser",
          input: {
            tab: tabIn(told(req)),
            steps: [{ action: "click", on: "Publicar por R$ 4,90", risk: "payment" }],
            why: "É a taxa da vitrine. O cadastro está completo.",
          },
        },
      ],
    };
  }
  const turn = turns.get(agent.name) ?? 0;
  turns.set(agent.name, turn + 1);
  if (turn) {
    const result = told(req);
    if (/"isError":true/.test(result)) console.log(agent.name, result.slice(0, 600));
    return { chunks: ["", agent.says], hold: Bun.sleep(THINK_MS / 2) };
  }
  seen.push(told(req));
  const share = tabIn(told(req));
  return {
    chunks: [""],
    hold: Bun.sleep(THINK_MS + 120 * crew.indexOf(agent)),
    toolUses: [{ name: "personal_browser", input: { tab: share, steps: agent.steps } }],
  };
}

const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response(Bun.file(resolve(import.meta.dir, "product.html"))),
});
const url = `http://localhost:${site.port}/produto`;
const { agentIds, beside, close } = await team(crew, reply);
let cut = async () => {};
try {
  const { page, panel } = await beside(url);
  await panel.evaluate(`void chrome.storage.local.set({ picked: ${JSON.stringify(agentIds)} })`);
  await picture("10-abrir");
  cut = record();
  await pause(1200);
  await panel.click("Escolher agente");
  await picture("11-escolher");
  await pause(500);
  await panel.choose("Todos juntos");
  await pause(400);
  await picture("12-todos");
  await panel.enter("textarea", "Cadastrem este produto e deixem pronto para publicar");
  await picture("13-pedido");
  await pause(500);
  const from = performance.now();
  await panel.press("Enter");
  const value = (name: string) => page.evaluate<string>(`document.querySelector('[name=${name}]').value`);
  for (const [i, ms] of (process.env.EXTENSION_FILM ? [] : [600, 500, 500, 600]).entries()) {
    await Bun.sleep(ms);
    await picture(`14-trabalhando-${i}`, 0);
  }
  await until(async () => (await panel.text()).includes("Frete a partir de R$ 18,90, em"), "Tina's answer", 60_000);
  for (const { says } of crew) await panel.has(says.replaceAll("*", ""));
  console.log(
    `SIX AGENTS ANSWERED ONE REQUEST: ${Math.round(performance.now() - from)} ms (each model: ${THINK_MS * 1.5} ms)`,
  );
  assert.equal(await value("title"), "Vaso Orla de cerâmica");
  assert.equal(await value("margin"), "61%");
  assert.equal(await value("stock"), "24");
  assert.match(seen[0] ?? "", /this same request/);
  await picture("15-pronto");
  await pause(2200);

  // What only the person decides: a card in the conversation, and the step goes on from there.
  await panel.click("Escolher agente");
  await pause(400);
  await panel.choose("Bia");
  await pause(500);
  await panel.enter("textarea", PUBLISH);
  await pause(400);
  await panel.press("Enter");
  await panel.has("Confirmar “Publicar por R$ 4,90”?");
  await picture("16-decidir");
  assert.equal(await page.evaluate("document.querySelector('#saved').textContent"), "");
  await pause(1500);
  await panel.click("Aprovar");
  await panel.has("Publicado. O vaso já está na loja.");
  assert.equal(await page.evaluate("document.querySelector('#saved').textContent"), "Produto publicado.");
  await picture("17-publicado");
  await pause(2200);
} catch (error) {
  await picture("99-falhou", 0);
  throw error;
} finally {
  await cut();
  await close();
  await site.stop(true);
}
process.exit(0);
