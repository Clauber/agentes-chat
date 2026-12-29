import assert from "node:assert/strict";
import { resolve } from "node:path";
import { crewOn, show } from "./crew";

/**
 * Six agents fill one page in the same tab at the same time, in a real browser with the real extension and server. Only
 * the models are missing: each agent's plan is written here. Prints how long everything took.
 */
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response(Bun.file(resolve(import.meta.dir, "product.html"))),
});
const url = `http://localhost:${site.port}/produto`;
const voices = ["Baixo", "Melodia"].map(
  (name) =>
    `<div><b>${name}</b><label>Timbre <select><option>Piano</option><option>Sino</option></select></label></div>`,
);
const editor = `<main><p id="now"></p><label>Nome <input id="name"></label>${[1, 2, 3, 4]
  .map((n) => `<button class="clip" data-n="${n}">Cena ${n}</button>`)
  .join("")}<div>${Array.from(
  { length: 32 },
  (_, i) => `<button class="step" aria-pressed="false" aria-label="Bumbo, passo ${i + 1}"></button>`,
).join("")}</div>${voices.join("")}<button id="open">Abrir menu</button></main>`;
const editorScript = `
let picked;
for (const clip of document.querySelectorAll(".clip")) clip.ondblclick = () => {
  setTimeout(() => { picked = clip; document.querySelector("#now").textContent = "Editando cena " + clip.dataset.n;
    document.querySelector("#name").value = clip.dataset.name ?? ""; }, 60);
};
document.querySelector("#name").oninput = (e) => { if (picked) picked.dataset.name = e.target.value; };
for (const step of document.querySelectorAll(".step")) step.onclick = () =>
  step.setAttribute("aria-pressed", String(step.getAttribute("aria-pressed") !== "true"));
const main = document.querySelector("main");
document.querySelector("#open").onclick = () => {
  main.setAttribute("aria-hidden", "true");
  document.body.insertAdjacentHTML("beforeend", '<div role="menu"><button role="menuitem">Copiar</button></div>');
};
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.querySelector("[role=menu]")?.remove();
  main.removeAttribute("aria-hidden");
});`;
const { page, popup, tell, tabId, agentIds, seen, ask, close } = await crewOn(
  url,
  ["Mel", "Nina", "Otto", "Rui", "Tina"],
  {
    // The judge, for a control named in words the page doesn't use.
    judge: (kind, id, state) => {
      if (kind !== "screen_target" || state.target !== "Show the menu") return undefined;
      const { elements } = state.screen as { elements: string };
      return id === "which" ? /(e\d+): .*Abrir menu/.exec(elements)?.[1] : id === "present" ? 1 : 0;
    },
  },
);
try {
  // Each has it as it reads it itself: who else is here, and handles of its own.
  for (const [i, id] of agentIds.entries()) {
    const page = seen[id] ?? "";
    assert(
      /Also working in this tab: (\S+ ?){5}\n/.test(page) && /e\d+ text "Nome do produto"/.test(page),
      `${i}: ${page}`,
    );
  }
  await tell({ type: "begin", agentId: agentIds[0], tabId, words: "o nome e a marca", at: "Nome do produto" });
  const plans = [
    "set Nome do produto = Vaso Orla de cerâmica\nset Marca = Aurora\nset Categoria = Casa",
    "set Preço de venda = 189,90\nset Custo = 74,00\nclick Calcular margem",
    "set Texto da descrição = Feito à mão, com esmalte azul e base sem brilho.\nset Resumo para o Google = Vaso de cerâmica feito à mão.",
    "set Código = VAS-014\nset Quantidade = 24\nset Depósito = Recife",
    ["Azul", "Areia", "Grafite"].map((c) => `set Nova cor = ${c}\nclick Adicionar cor\nwait ${c}`).join("\n"),
    "set Peso em gramas = 850\nset Prazo em dias = 4\nclick Consultar frete\nwait R$ 18,90",
  ];
  const first = await ask(0, "read");
  show("read", first);
  assert(!first.isError);
  const known = /(e\d+) text "Nome do produto"/.exec(seen[agentIds[0] ?? ""] ?? "")?.[1];
  assert(known && first.content.includes(`${known} text "Nome do produto"`), "the handles it was given are its own");
  const from = performance.now();
  const all = await Promise.all(plans.map((script, i) => ask(i, script, 120)));
  const total = Math.round(performance.now() - from);
  for (const [i, said] of all.entries()) show(`agent ${i}`, said);
  console.log(`SIX AGENTS, ${plans.join("\n").split("\n").length} STEPS IN ONE TAB: ${total} ms`);
  assert(all.every((r) => !r.isError));
  const values = await page.evaluate<Record<string, string>>(
    `Object.fromEntries([...document.querySelectorAll("input,select,textarea")].map(e=>[e.name,e.value]).concat([["text",document.querySelector(".editor").innerText],["variants",[...document.querySelectorAll("li")].map(l=>l.textContent).join()],["freight",document.querySelector("#freight").textContent]]))`,
  );
  console.log(values);
  assert.deepEqual(values, {
    title: "Vaso Orla de cerâmica",
    brand: "Aurora",
    category: "Casa",
    price: "189,90",
    cost: "74,00",
    margin: "61%",
    seo: "Vaso de cerâmica feito à mão.",
    sku: "VAS-014",
    stock: "24",
    place: "Recife",
    variant: "",
    weight: "850",
    days: "4",
    text: "Feito à mão, com esmalte azul e base sem brilho.",
    variants: "Azul,Areia,Grafite",
    freight: "Frete a partir de R$ 18,90",
  });
  const order = await page.evaluate<[number, string][]>("window.edits");
  console.log("edits interleaved:", order.map(([, name]) => name).join(" "));
  show("what another agent hears", await ask(0, "read"));
  show("one click", await ask(1, "click Publicar por R$ 4,90"));
  await page.evaluate(
    `document.querySelector("main").insertAdjacentHTML("afterend","<table>"+Array.from({length:3000},(_,i)=>"<tr><td>Pedido "+i+"</td><td><a href='#"+i+"'>Cliente "+i+"</a></td><td><button>Ver "+i+"</button></td></tr>").join("")+"</table>")`,
  );
  const heavy = await ask(1, "read");
  console.log(`read of a page with 9,000 more cells: ${heavy.ms} ms, ${heavy.content.length} characters`);
  const deep = await ask(1, "click Ver 2100");
  show("a click by name far down it", deep);
  // An editor: one selection for everybody, a grid of steps, two controls of one name and a menu over the page.
  await page.evaluate(`document.body.innerHTML = ${JSON.stringify(editor)}`);
  await page.addScriptTag({ content: editorScript });
  const grid = await ask(2, "read");
  assert(grid.content.includes('32 button in a row, "Bumbo, passo 1" to "Bumbo, passo 32"'), grid.content);
  // One field for all four: each selects its own clip, whose name comes a moment later and with no mark of it.
  const clips = ["Praia", "Ondas", "Farol", "Dunas"];
  const rename = (n: number, name: string) => `double Cena ${n}\nwait Editando cena ${n}\nset Nome = ${name}`;
  const renamed = await Promise.all(clips.map((clip, i) => ask(i, rename(i + 1, clip))));
  for (const [i, said] of renamed.entries()) assert(!said.isError, `clip ${i}: ${said.content}`);
  const names = () => page.evaluate("[...document.querySelectorAll('.clip')].map((c) => c.dataset.name).join()");
  assert.equal(await names(), clips.join());
  console.log(`FOUR AGENTS, ONE SELECTION: ${Math.max(...renamed.map((r) => r.ms))} ms`);
  const unsaid = await ask(3, "set Timbre = Sino");
  assert(grid.content.includes('select "Timbre" by "'), grid.content);
  assert(unsaid.isError && unsaid.content.includes("Melodia"), unsaid.content);
  const chosen = await ask(3, "set Timbre @ Melodia = Sino");
  assert(!chosen.isError, chosen.content);
  assert.equal(
    await page.evaluate("[...document.querySelectorAll('select')].map((s) => s.value).join()"),
    "Piano,Sino",
  );
  const part = await ask(3, "read Timbre @ Baixo");
  assert(part.content.includes("Around “Timbre”"), part.content);
  // Words that told one from the other hold for the lines after them, and not for the next call.
  const sounds = () => page.evaluate("[...document.querySelectorAll('select')].map((s) => s.value).join()");
  const kept = await ask(
    3,
    "set Timbre @ Melodia = Piano\nset Timbre = Sino\nset Timbre @ Baixo = Sino\nset Timbre = Piano",
  );
  assert(!kept.isError && (await sounds()) === "Piano,Sino", kept.content);
  assert((await ask(3, "set Timbre = Piano")).isError);
  // Words said at a place reach the others with it. One of a row that isn't there holds nobody up.
  const partly = await ask(0, "click Bumbo, passo {31-34}\nsay Mel, entra aqui @ Timbre @ Melodia");
  assert(!partly.isError && partly.content.includes("nothing was done there: “Bumbo, passo {33,34}”"), partly.content);
  assert(partly.ms < 2_500, `it waited ${partly.ms} ms for what isn't there`);
  const heard = await ask(1, "read");
  assert(heard.content.includes("says “Mel, entra aqui” at “Timbre”"), heard.content);
  await ask(0, "click Bumbo, passo {31,32}");
  // The words of a control's name on both sides of the @ are still that control's.
  const pressed = () => page.evaluate("document.querySelectorAll('[aria-pressed=true]').length");
  assert(!(await ask(0, "click {10,11} @ Bumbo, passo")).isError && (await pressed()) === 2);
  assert(!(await ask(0, "click {10,11} @ Bumbo")).isError && (await pressed()) === 0);
  // All of them wait for each other at once, more of them than the connections a browser opens to a server.
  const waits = await Promise.all(agentIds.map((_, i) => ask(i, `click Bumbo, passo ${20 + i}\nwait team`)));
  for (const each of waits) assert(each.content.includes("Everyone's piece is in."), each.content);
  console.log(`six wait for each other: ${Math.max(...waits.map((each) => each.ms))} ms`);
  assert(waits.every((each) => each.ms < 4_000));
  // Whoever waits is seen to wait, and nobody leaves the page for another one's picture of it.
  const cursors = (that: string) =>
    popup.evaluate<number>(
      `chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () =>
        [...globalThis.agentesTab.shadow.querySelectorAll(".brw-cur-layer")].filter((l) => l.checkVisibility({ visibilityProperty: true }) && l.querySelector(${JSON.stringify(that)})).length
      }).then(([{ result }]) => result)`,
    );
  const early = [1, 2, 3, 4, 5].map((i) => ask(i, "wait team"));
  await Bun.sleep(700);
  assert.equal(await cursors(".is-spin > svg"), 5);
  await Promise.all([...early, ask(0, "wait team")]);
  const picture = await ask(0, "screenshot");
  assert(!picture.isError, picture.content);
  assert.equal(await cursors(".brw-cur:not(.is-idle)"), 6);
  assert.equal(await cursors(".is-spin > svg"), 0);
  await ask(0, "click Bumbo, passo {20-25}");
  // While its agent reads, its cursor goes about the place of its own piece.
  await tell({ type: "begin", agentId: agentIds[1], tabId, at: "Bumbo, passo 1" });
  await ask(1, "read");
  await Bun.sleep(1_500);
  const under = await popup.evaluate<string>(
    `chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => {
      const { e, f } = new DOMMatrix(getComputedStyle(globalThis.agentesTab.shadow.querySelectorAll(".brw-cur")[1]).transform);
      return document.elementFromPoint(e, f).ariaLabel;
    } }).then(([{ result }]) => result)`,
  );
  assert.match(String(under), /^Bumbo, passo ([2-9]|10)$/);
  // Two of them turn the same step on: it is on. Whoever saw it on turns it off.
  const twice = await Promise.all([0, 1].map((i) => ask(i, "click Bumbo, passo 13")));
  assert.equal(await pressed(), 1);
  const [on] = twice.filter((said) => said.content.includes("“Bumbo, passo 13” is on already: "));
  assert(on, twice.map((said) => said.content).join());
  await ask(1, "click Bumbo, passo 13");
  assert.equal(await pressed(), 0);
  // A menu that is a plain box and closes with any click outside it is waited for once that was seen, and opened again.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<div id="add"><button aria-expanded="false">Adicionar som</button><div hidden><button>Palma</button><button>Agogô</button></div><p></p></div><div id="notes"><div><button aria-expanded="true">Notas</button></div><div><label>Oitava <select><option>4</option><option>5</option></select></label></div></div>');
     const [opener, box, said] = document.querySelector("#add").children;
     const show = (on) => { opener.ariaExpanded = String(on); box.hidden = !on };
     opener.onclick = () => show(box.hidden);
     for (const sound of box.children) sound.onclick = () => { said.textContent += sound.textContent + " "; show(false) };
     document.addEventListener("click", (e) => { if (!opener.parentElement.contains(e.target)) show(false) });
     const notes = document.querySelector("#notes button"); notes.onclick = () => { const on = notes.ariaExpanded !== "true"; notes.ariaExpanded = String(on); notes.parentElement.nextElementSibling.hidden = !on }`,
  );
  const [added, busy] = await Promise.all([
    ask(0, "click Adicionar som\nclick Palma\nclick Adicionar som\nclick Agogô", 150),
    ask(1, "click Bumbo, passo {17-24}\nclick Bumbo, passo {17-24}", 20),
  ]);
  assert(!added.isError && !busy.isError, `${added.content}\n${busy.content}`);
  assert.equal(await page.evaluate("document.querySelector('#add p').textContent"), "Palma Agogô ");
  // Open from the start, and clicked for what it holds: it is open at the end, for the line that needs it.
  const held = await ask(2, "click Notas\nset Oitava = 5", 150);
  assert(!held.isError, held.content);
  const octave = "[...document.querySelectorAll('#notes select')].map((s) => s.checkVisibility() + s.value).join()";
  assert.equal(await page.evaluate(octave), "true5");
  await ask(2, "click Notas");
  assert.equal(await page.evaluate(octave), "false5");
  // One that only opened the part its piece goes in is told what is in there, and waits for nobody.
  const peek = await ask(2, "click Notas\nwait team");
  assert(peek.content.includes("“Notas” is open now") && peek.content.includes('select "Oitava"'), peek.content);
  // So is one that only added what its piece goes in.
  await page.evaluate(
    `document.querySelector("#notes").insertAdjacentHTML("beforeend", '<button>Shaker</button><p></p>');
     document.querySelector("#notes > button").onclick = () => { document.querySelector("#notes > p").innerHTML =
       [1, 2, 3, 4].map((n) => '<button aria-pressed="false">Shaker, passo ' + n + "</button>").join("") }`,
  );
  const more = await ask(2, "click Shaker\nwait team");
  assert(more.content.includes("“Shaker” brought up something new") && more.content.includes("passo 4"), more.content);
  assert(more.ms < 1_500, `it waited ${more.ms} ms with its piece still to do`);
  // Right after a menu opened, a name is of something in it, and not of what holds the word elsewhere.
  await page.evaluate(
    `document.querySelector("#notes").insertAdjacentHTML("beforeend", '<button onclick="this.textContent += 1">Ouvir Caxixi</button>')`,
  );
  const elsewhere = await ask(0, "click Adicionar som\nclick Caxixi");
  assert(elsewhere.isError && elsewhere.content.includes('button "Palma"'), elsewhere.content);
  assert(!elsewhere.content.includes("Caxixi1"), elsewhere.content);
  await page.evaluate("for (const id of ['add', 'notes']) document.getElementById(id).remove()");
  // What a closed part keeps ready is told before anybody opens it, and named there it is opened first. What only holds
  // that name isn't it.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<div id="kit"><button aria-expanded="false" aria-controls="sounds">Adicionar faixa</button><button>Adicionar padrão</button><div id="sounds" hidden><button>Shaker</button><button hidden>Órgão</button></div><div><p><b>Grave</b> <button>Silenciar</button></p><p><b>Agudo</b> <button>Silenciar</button></p></div><button>Grave elétrico</button><button>Ouvir Shaker</button><i></i></div>');
     const kit = document.querySelector("#kit"); const rows = kit.querySelector("div:nth-of-type(2)");
     kit.firstChild.onclick = () => { kit.children[2].hidden = !kit.children[2].hidden };
     kit.children[2].onclick = (e) => { kit.lastChild.textContent += e.target.textContent + " " };
     kit.children[1].onclick = () => { rows.innerHTML += "" };
     rows.onclick = (e) => { kit.lastChild.textContent += e.target.parentElement.textContent + " " }`,
  );
  const ready = await ask(2, "read");
  assert(ready.content.includes('button "Adicionar faixa" opens: button "Shaker"\n'), ready.content);
  const shaken = await ask(2, "click Shaker");
  assert(!shaken.isError, shaken.content);
  // What it really showed says more than what the page keeps in there while it is closed.
  await page.evaluate(
    "{ const sounds = document.querySelector('#sounds'); sounds.hidden = true; sounds.previousElementSibling.previousElementSibling.ariaExpanded = 'false'; sounds.insertAdjacentHTML('beforeend', '<button>Antigo</button>') }",
  );
  const mapped = await ask(3, "read");
  assert(mapped.content.includes('opens: button "Shaker"\n'), mapped.content);
  // Two of one name, drawn again: each handle is still the one it was. A name reads what is called just that.
  const [, treble] = [...ready.content.matchAll(/(e\d+) button "Silenciar"/g)].map(([, ref]) => ref);
  const muted = await ask(2, `click Adicionar padrão\nclick ${treble}`);
  assert(!muted.isError, muted.content);
  assert.equal(await page.evaluate("document.querySelector('#kit i').textContent"), "Shaker Agudo Silenciar ");
  const low = await ask(2, "read Grave");
  assert(low.content.includes('button "Silenciar"'), low.content);
  await page.evaluate("document.querySelector('#kit').remove()");
  // Every click here draws all of it again, with one more of a name that was alone.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<div id="band"></div>'); window.scales = { bass: "Menor", melody: "Menor" };
     const open = { bass: false, melody: true }; const band = document.querySelector("#band");
     const draw = () => { band.innerHTML = Object.keys(open).map((voice) => '<div data-voice="' + voice + '"><b>' + (voice === "bass" ? "Baixo" : "Melodia") +
       '</b><button aria-expanded="' + open[voice] + '">Notas</button>' + (open[voice] ? '<label>Escala <select><option>Menor</option><option' +
       (scales[voice] === "Maior" ? " selected" : "") + '>Maior</option></select></label>' : "") + "</div>").join("") };
     band.onclick = (e) => { if (e.target.textContent !== "Notas") return; const { voice } = e.target.parentElement.dataset; open[voice] = !open[voice]; draw() };
     band.onchange = (e) => { scales[e.target.closest("[data-voice]").dataset.voice] = e.target.value; draw() }; draw()`,
  );
  const scale = /(e\d+) select "Escala"/.exec((await ask(4, "read")).content)?.[1];
  assert(scale);
  const scales = () => page.evaluate("JSON.stringify(window.scales)");
  // It is at work on the bass: the scale it names is the one there. The handle is still the melody's.
  const bass = await ask(5, "click Notas @ Baixo\nset Escala = Maior");
  assert(!bass.isError, bass.content);
  assert.equal(await scales(), '{"bass":"Maior","melody":"Menor"}');
  const tune = await ask(4, `set ${scale} = Maior`);
  assert(!tune.isError, tune.content);
  assert.equal(await scales(), '{"bass":"Maior","melody":"Maior"}');
  // What the melody's held says nothing of the bass's.
  const lower = await ask(5, "set Escala @ Baixo = Menor");
  assert(!lower.isError, lower.content);
  assert.equal(await scales(), '{"bass":"Menor","melody":"Maior"}');
  // What a request says of the page is set by all of them as they open it: one hand for each, and whoever reads the page
  // reads it with all of them done.
  await page.evaluate(
    `document.querySelector("#band").innerHTML = '<label>Tônica <select><option>A</option><option>C</option></select></label><label>Modo <select><option>Menor</option><option>Maior</option></select></label><button aria-expanded="false">Notas</button><button aria-expanded="false" aria-haspopup="menu">Mais</button>';
     window.set = []; document.querySelector("#band").onchange = (e) => window.set.push(e.target.value)`,
  );
  const wishes = ["set Tônica = C", "set Modo = Maior"];
  const opened = await Promise.all(
    [0, 1, 2, 3].map((i) => ask(i, [...wishes.slice(i % 2), ...wishes.slice(0, i % 2), "read"].join("\n"))),
  );
  for (const { content, isError } of opened)
    assert(
      !isError && /"Tônica" = "C"[\s\S]*"Modo" = "Maior"[\s\S]*"Notas" collapsed\n\S+ button "Mais"\n/.test(content),
      content,
    );
  assert.equal(await page.evaluate("[...window.set].sort().join()"), "C,Maior");
  console.log(`four open it with the same two settings: ${Math.max(...opened.map(({ ms }) => ms))} ms`);
  // One key for the whole page, in each voice's settings: whoever comes second finds it as they want it.
  await page.evaluate(
    `document.querySelector("#band").innerHTML = '<p>Baixo <b>A</b><select aria-label="Tom"><option>A</option><option>C</option><option>D</option></select></p>'.repeat(2).replace("Baixo", "Melodia");
     document.querySelector("#band").onchange = (e) => { for (const one of document.querySelectorAll("#band select")) { one.value = e.target.value; one.previousSibling.textContent = one.value } }`,
  );
  const tones = await ask(3, "read");
  assert(tones.content.includes('select "Tom" by "Baixo A"'), tones.content);
  assert(!(await ask(1, "set Tom @ Melodia = C")).isError);
  // The words it was told have changed on the page with what its colleague did: they still say which one.
  const key = await ask(3, "set Tom @ Baixo A = C\nwait team");
  assert(!key.isError, key.content);
  assert((await ask(3, "read")) && !(await ask(1, "set Tom @ Melodia = D")).isError);
  const moved = await ask(3, "set Tom @ Baixo = A");
  assert(moved.content.includes("somebody else"), moved.content);
  // Reading one part gives the rows it holds, hundreds of keys or not.
  await page.evaluate(
    `document.querySelector("#band").innerHTML = '<p>Teclado <button>Notas</button></p>' + ["C4", "B3", "A3", "G3"].map((note) => '<div>' +
     Array.from({ length: 32 }, (_, i) => '<button aria-label="' + note + ', passo ' + (i + 1) + '"></button>').join("") + '</div>').join("")`,
  );
  const board = await ask(3, "read Notas");
  assert(board.content.includes('32 button in a row, "G3, passo 1" to "G3, passo 32"'), board.content);
  // Of several of one name, the one in the panel that a button opened is told by that button, or by its last words.
  await page.evaluate(
    `{ const band = document.querySelector("#band"); band.onchange = null;
     const sounds = '<label>Timbre <select><option>Piano</option><option>808</option></select></label>';
     const more = "<button>De um arquivo</button><button>Gravar</button><p>Volume 100% Afinação 0 Duração 100% Silenciar Solo</p>";
     band.innerHTML = ["Bumbo", "Caixa"].map((name, i) => '<p>' + name + ' <button aria-label="Ajustes: ' + name + '">…</button></p><div>' +
       sounds + more + "<p>Atalho: " + "QW"[i] + "</p></div>").join("") + "<p>Baixo</p><div>" + sounds + "</div>" }`,
  );
  const sound = () => page.evaluate("[...document.querySelectorAll('#band select')].map((s) => s.value).join()");
  const drums = await ask(3, "set Timbre @ Ajustes: Bumbo = 808");
  assert(!drums.isError, drums.content);
  assert.equal(await sound(), "808,Piano,Piano");
  const snare = await ask(3, "set Timbre @ Atalho: W = 808");
  assert(!snare.isError, snare.content);
  assert.equal(await sound(), "808,808,Piano");
  // A few buttons of which one is on, in a group the page names: a setting, however many go to set it at once.
  await page.evaluate(
    `{ const band = document.querySelector("#band"); window.pressed = 0;
     band.innerHTML = '<span>Som</span><div role="group" aria-label="Som">' + ["Acústico", "808", "909"].map((kit, i) =>
       '<button aria-pressed="' + !i + '">' + kit + "</button>").join("") + "</div>";
     band.onclick = ({ target }) => setTimeout(() => { window.pressed++;
       for (const kit of band.querySelectorAll("button")) kit.ariaPressed = String(kit === target) }, 60) }`,
  );
  const kit = async () =>
    `${await page.evaluate("document.querySelector('#band [aria-pressed=true]').textContent")} ${await page.evaluate("window.pressed")}`;
  const kits = await ask(3, "read Som");
  if (!process.env.LATER)
    assert(kits.content.includes('button "Acústico" pressed, one of "Som": Acústico | 808 | 909\n'), kits.content);
  const turned = await Promise.all([0, 1, 2, 4].map((i) => ask(i, "set 808 @ Som = on")));
  assert(!turned.some((said) => said.isError), turned.map((said) => said.content).join());
  assert.equal(await kit(), "808 1");
  for (const once of [1, 2]) assert(!(await ask(once, "set Som = 909")).isError);
  assert.equal(await kit(), "909 2");
  await page.evaluate("document.querySelector('#band').remove()");
  // What somebody else selected meanwhile is never written over: what this agent selected comes back first, or it hears.
  await ask(0, "double Cena 1\nwait Editando cena 1\nread");
  await ask(1, "double Cena 3");
  const late = await ask(0, "set Nome = Enseada");
  assert(late.isError ? late.content.includes("again") : (await names()) === "Enseada,Ondas,Farol,Dunas", late.content);
  if (late.isError) assert(!(await ask(0, rename(1, "Enseada"))).isError);
  assert.equal(await names(), "Enseada,Ondas,Farol,Dunas");
  // A menu one of them left open is closed for the next one's turn, and Escape alone closes it too.
  assert(!(await ask(0, "click Abrir menu")).isError);
  const past = await ask(1, "click Bumbo, passo 5");
  assert(!past.isError, past.content);
  await ask(0, "click Abrir menu");
  const closed = await ask(0, "press Escape\nclick Bumbo, passo 9");
  assert(!closed.isError, closed.content);
  const steps = await ask(2, "read");
  assert(steps.content.includes("pressed: 5, 9"), steps.content);
  // A page that never stands still, as one that plays: what a click did is read as soon as the page has answered it.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<p class="time"></p><button onclick="setTimeout(() => { this.textContent += 1 }, 120)">Tocar</button>');
     setInterval(() => { document.querySelector(".time").textContent = Math.round(performance.now()) }, 60)`,
  );
  await Bun.sleep(2_400);
  const played = await ask(2, "click Tocar\nread");
  assert(!played.isError && played.content.includes('button "Tocar1"'), played.content);
  console.log(`a click read on a page that plays: ${played.ms} ms`);
  assert(played.ms < 1_000);
  const meant = await ask(0, "click Show the menu\nclick Copiar");
  assert(!meant.isError && meant.content.includes("“Show the menu” is"), meant.content);
  console.log(`a control found by meaning: ${meant.ms} ms`);
  await ask(0, "press Escape");
  // Two of them go to open the same menu: it stays open for both. Whoever saw it open closes it with its click.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<nav aria-busy="true"></nav><button aria-expanded="false">Nova faixa</button><p hidden>Pandeiro</p>');
     const more = document.querySelector("[aria-expanded]");
     more.onclick = () => { const open = more.ariaExpanded !== "true"; more.ariaExpanded = String(open); more.nextElementSibling.hidden = !open }`,
  );
  const menu = () => page.evaluate<string>("document.querySelector('[aria-expanded]').ariaExpanded");
  const both = await Promise.all([0, 1].map((i) => ask(i, "click Nova faixa")));
  assert.equal(await menu(), "true");
  assert(
    both.some((said) => said.content.includes("open already")),
    both.map((said) => said.content).join(),
  );
  // Clicked again to use what it holds: it isn't closed first.
  await page.evaluate(
    "{ const m = document.querySelector('[aria-expanded]'); m.setAttribute('aria-controls', 'more'); m.nextElementSibling.outerHTML = '<p id=\"more\"><button onclick=\"this.textContent += 1\">Pandeiro</button></p>' }",
  );
  const picked = await ask(0, "click Nova faixa\nclick Pandeiro");
  assert(!picked.isError && (await menu()) === "true", picked.content);
  assert(picked.content.includes("open already"), picked.content);
  await ask(0, "click Nova faixa");
  assert.equal(await menu(), "false");
  // It goes on with what it saw in a menu somebody closed, by name or by a handle whose control was drawn again.
  const again = await ask(0, "click Pandeiro1");
  assert(!again.isError && (await menu()) === "true", again.content);
  const list = await ask(0, "read");
  const ref = /(e\d+) button "Pandeiro/.exec(list.content)?.[1];
  assert(ref, list.content);
  await page.evaluate("{ const p = document.querySelector('#more'); p.innerHTML = String(p.innerHTML) }");
  const redrawn = await ask(0, `click ${ref}`);
  assert(!redrawn.isError, redrawn.content);
  // It opens late, on a page that others are changing meanwhile: the answer still has what came out of that click.
  await ask(0, "click Nova faixa");
  await page.evaluate(
    "{ const m = document.querySelector('[aria-expanded]'); const turn = m.onclick; m.onclick = () => setTimeout(() => turn.call(m), 400) }",
  );
  await ask(1, "click Bumbo, passo 30");
  const slow = await ask(0, "click Nova faixa");
  assert(/e\d+ button "Pandeiro/.test(slow.content), slow.content);
  await ask(1, "click Bumbo, passo 30");
  // A list whose items each fill one panel: whoever selected an item writes in its panel, whatever the others select.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<section><button class="layer" aria-pressed="false">Camada céu</button><button class="layer" aria-pressed="false">Camada mar</button><h3>Painel · <b>nada</b></h3><div id="panel"></div></section>');
     const texts = {}; window.texts = texts; const layers = [...document.querySelectorAll(".layer")];
     for (const layer of layers) layer.onclick = () => { const on = layer.ariaPressed !== "true";
       for (const other of layers) other.ariaPressed = String(other === layer && on);
       const key = layer.textContent; document.querySelector("h3 b").textContent = on ? key : "nada";
       document.querySelector("#panel").innerHTML = on ? '<label>Legenda <input></label><button>Limpar legenda</button>' : "";
       const field = document.querySelector("#panel input"); if (!field) return;
       field.value = texts[key] ?? ""; field.oninput = () => { texts[key] = field.value };
       document.querySelector("#panel button").onclick = () => { texts[key] = field.value = "" } }`,
  );
  const sky = await ask(0, "click Camada céu\nread");
  await ask(1, "click Camada mar\nread");
  const field = /(e\d+) text "Legenda"/.exec(sky.content)?.[1];
  assert(field, sky.content);
  const wrote = await Promise.all([ask(0, `set ${field} = Azul claro`), ask(1, "set Legenda = Verde")]);
  assert(!wrote.some((said) => said.isError), wrote.map((said) => said.content).join());
  const texts = () => page.evaluate("JSON.stringify(window.texts)");
  assert.deepEqual(JSON.parse(String(await texts())), { "Camada céu": "Azul claro", "Camada mar": "Verde" });
  // Its own next choice is its own: the first item doesn't come back.
  await ask(0, "click Camada céu");
  const next = await ask(0, "click Camada mar\nset Legenda = Verde escuro");
  assert(!next.isError, next.content);
  assert.deepEqual(JSON.parse(String(await texts())), { "Camada céu": "Azul claro", "Camada mar": "Verde escuro" });
  // Both at work for long in that one panel, each on its own item: nothing of one lands in the other's.
  const many = (key: string) =>
    [`click Camada ${key}`, ...[1, 2, 3, 4].map((n) => `set Legenda = ${key} ${n}`)].join("\n");
  const long = await Promise.all([ask(0, many("céu"), 100), ask(1, many("mar"), 100)]);
  assert(!long.some((said) => said.isError), long.map((said) => said.content).join());
  assert.deepEqual(JSON.parse(String(await texts())), { "Camada céu": "céu 4", "Camada mar": "mar 4" });
  console.log(`TWO AGENTS, ONE PANEL, FIVE STEPS EACH: ${Math.max(...long.map((r) => r.ms))} ms`);
  const heading = await ask(0, "read Painel ·");
  assert(!heading.isError && heading.content.includes("Around “Painel ·”"), heading.content);
  // A choice the page draws itself takes one step, as the browser's own does.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<button role="combobox" aria-label="Entrada" aria-expanded="false">Nenhuma</button>');
     const box = document.querySelector("[role=combobox]"); box.onclick = () => { box.ariaExpanded = "true"; setTimeout(() => {
       document.body.insertAdjacentHTML("beforeend", '<div role="listbox"><div role="option">Surgir</div><div role="option">Surgir de baixo</div></div>');
       for (const o of document.querySelectorAll("[role=option]")) o.onclick = () => { box.textContent = o.textContent; box.ariaExpanded = "false"; document.querySelector("[role=listbox]").remove() } }, 80) }`,
  );
  const drawn = await ask(1, "set Entrada = Surgir");
  assert(!drawn.isError, drawn.content);
  assert.equal(await page.evaluate("document.querySelector('[role=combobox]').textContent"), "Surgir");
  // A name that isn't there keeps nobody waiting, on a page that always says it is loading something too.
  const missing = await ask(1, "click Reco-reco");
  assert(missing.isError && missing.ms < 3_500, `${missing.ms} ms`);
  const row = await ask(2, "click Bumbo, passo {20-23}");
  assert(!row.isError && row.told < row.ms, `told at ${row.told} of ${row.ms} ms: ${row.content}`);
  const lit =
    "[...document.querySelectorAll('.step[aria-pressed=true]')].map((s) => s.ariaLabel.split(' ').at(-1)).join()";
  assert.equal(await page.evaluate(lit), "5,9,20,21,22,23");
  // On a cell that a long note covers, the first click only cuts the note short. Another never takes one.
  await page.evaluate(
    `document.body.insertAdjacentHTML("beforeend", '<label><input type="checkbox" checked> Avisar</label><div id="roll"></div>');
     const roll = document.querySelector("#roll"); let long = true;
     for (let n = 1; n < 9; n++) { const cell = document.createElement("button"); roll.append(cell);
       cell.ariaLabel = "Nota, tempo " + n; cell.ariaPressed = "false";
       cell.onclick = () => { if (n === 3 && long) long = false; else if (n !== 6) cell.ariaPressed = String(cell.ariaPressed !== "true") } }`,
  );
  const covered = await ask(3, "click Nota, tempo {1-8}\nset Avisar = off");
  const notes = "[...document.querySelectorAll('#roll [aria-pressed=true]')].map((s) => s.ariaLabel.at(-1)).join()";
  assert.equal(await page.evaluate(notes), "1,2,3,4,5,7,8");
  assert.equal(await page.evaluate("document.querySelector('[type=checkbox]').checked"), false);
  assert(!covered.isError && covered.content.includes("“Nota, tempo 6” twice, and it stays off"), covered.content);
  console.log("AN EDITOR WITH ONE SELECTION: ok");
  const leave = await ask(0, `go ${new URL(url).origin}/outro`);
  assert(leave.isError && leave.content.includes("is working in this tab"), leave.content);
  show("open another", await ask(0, `open ${new URL(url).origin}/outro\nset Marca = Outra`));
} finally {
  await close();
  await site.stop(true);
}
process.exit(0);
