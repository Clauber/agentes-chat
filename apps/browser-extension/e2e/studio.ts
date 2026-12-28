import assert from "node:assert/strict";
import { resolve } from "node:path";
import { crewOn, type Said, show } from "./crew";

/**
 * Five agents finish a video in one editor at the same time: one timeline, one time cursor and one panel for them all,
 * in a real browser with the real extension and server. What each of them writes is here.
 */
const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () => new Response(Bun.file(resolve(import.meta.dir, "studio.html"))),
});
const url = `http://localhost:${site.port}/projeto`;
const { page, ask, close } = await crewOn(url, ["Mel", "Nina", "Otto", "Rui"]);
const crew = [0, 1, 2, 3, 4];
type Item = { name: string; from: number; to: number; fields: Record<string, string> };
type Studio = { items: Item[]; effects: Record<string, string>; time: number; caption?: string };
const studio = () => page.evaluate<Studio>("window.studio()");
const item = async (name: string) => (await studio()).items.find((one) => one.name === name);
try {
  // Taken by the hand: an edge that the page follows from its window, and a card the browser carries.
  const trim = await ask(0, "drag right edge of Selecionar trilha.mp3 to right edge of Selecionar farol.mp4");
  show("trim", trim);
  assert(!trim.isError, trim.content);
  assert.equal((await item("trilha.mp3"))?.to, 12);
  const effect = await ask(0, "drag Dissolver to Corte 2");
  show("effect", effect);
  assert(!effect.isError, effect.content);
  assert.deepEqual((await studio()).effects, { 2: "Dissolver" });
  const nowhere = await ask(0, "drag Dissolver to Selecionar trilha.mp3");
  show("nowhere", nowhere);
  assert(nowhere.isError && nowhere.content.includes("takes “Dissolver”"), nowhere.content);
  // What has no name is pointed at in a picture, whose pixels need not be the window's.
  const blind = await ask(1, "click 300,300");
  assert(blind.isError && blind.content.includes("screenshot"), blind.content);
  const seen = await ask(1, "screenshot");
  show("picture", seen);
  const [, width] = /(\d+) by \d+ pixels/.exec(seen.content) ?? [];
  const scale = Number(width) / (await page.evaluate<number>("innerWidth"));
  const [left, top] = await page.evaluate<[number, number]>(
    "(({ left, top }) => [left + 7.5 * 40, top + 9])(document.querySelector('#ruler').getBoundingClientRect())",
  );
  const [x, y] = [left, top].map((at) => Math.round(at * scale));
  const pointed = await ask(1, `click ${x},${y}`);
  show("point", pointed);
  assert(!pointed.isError && pointed.content.includes(`Clicked ${x},${y}.`), pointed.content);
  assert.equal((await studio()).time, 7.5);
  // One cursor for them all: what a colleague wrote in it is nobody's own text, to be asked about first.
  await Promise.all([ask(2, "read"), ask(3, "read")]);
  await ask(3, "set Cursor = 3\npress Enter");
  // Its panel is there with somebody else's item: to get to it what it added is selected, and nothing is added again.
  // A list that covers all of the page but a line the page has to say turned nothing off.
  const added = await ask(2, "set Cursor = 12\npress Enter\nclick Adicionar título\nset Fonte = Anton");
  show("added", added);
  assert(!added.isError, added.content);
  await ask(3, "click Selecionar trilha.mp3");
  const titled = await ask(2, "set Texto = Reserve pelo site");
  show("titled", titled);
  assert(!titled.isError, titled.content);
  assert.deepEqual(
    (await studio()).items.slice(5).map(({ from, fields }) => [from, fields]),
    [[12, { Texto: "Reserve pelo site", Fonte: "Anton" }]],
  );
  // Words of its text, marked from the first to the last as a hand does it. Two at once, and each cuts its own.
  const twice = await ask(2, 'select text "da praia" to "mesmo."');
  assert(twice.isError && twice.content.includes("2 places"), twice.content);
  const cuts = await Promise.all([
    ask(2, 'select text "Bom, enfim" to "praia mesmo"\nclick Excluir palavras marcadas'),
    ask(3, 'select text "E era isso" to "obrigado"\nclick Excluir palavras marcadas'),
  ]);
  for (const one of cuts) {
    show("words cut", one);
    assert(!one.isError, one.content);
  }
  assert.equal(
    await page.evaluate("window.speech()"),
    "Bom dia, pessoal. Hoje a gente vai falar da praia. A pousada fica a dez minutos daqui.",
  );
  // A sentence that begins so is meant, and not the note that has the same words in the middle of one.
  const begins = await ask(3, 'select text "A pousada fica a dez minutos"');
  assert(!begins.isError && begins.content.includes("6 words"), begins.content);
  // Where the page leaves it to the browser, the browser's own marking.
  const noted = await ask(2, 'select text "dez minutos do centro"');
  assert(!noted.isError && noted.content.includes("4 words"), noted.content);
  assert.equal(await page.evaluate("String(getSelection())"), "dez minutos do centro");

  // As a picture shows a long name.
  const cut = await ask(2, "click Selecionar título Reserve pelo s…");
  assert(!cut.isError && cut.content.includes("Reserve pelo site"), cut.content);
  // Two of one name: which of them it is, as they stand from the left. What it did before stays with the first.
  const second = "click Clipe\nclick Duplicar\nclick Selecionar título Reserve pelo site @ 2nd\nset Texto = Até já";
  const twin = await ask(2, second);
  show("twin", twin);
  assert(!twin.isError, twin.content);
  assert.deepEqual(
    (await studio()).items.slice(5).map(({ from, fields }) => [from, fields.Texto]),
    [
      [12, "Reserve pelo site"],
      [17, "Até já"],
    ],
  );
  const third = await ask(2, "click Selecionar título Reserve pelo site @ 3rd");
  assert(third.isError && third.content.includes("no 3rd"), third.content);
  // One more like many that stay as they were: only that one is new, and how many there are now is told with it.
  await ask(2, Array(6).fill("click Clipe\nclick Duplicar").join("\n"));
  const more = await ask(2, "click Clipe\nclick Duplicar");
  show("one more", more);
  assert(more.content.includes('button "Selecionar título Até já": 8 in all, 7 there before'), more.content);
  // What a button shows is told when its name says something else, and it is found by that.
  const captions = await ask(3, "read");
  assert(captions.content.includes('button "Editar legenda 1" showing "0:00 Bom dia, pessoal."'), captions.content);
  const shown = await ask(3, "click A pousada fica a dez minutos daqui");
  show("found by what it shows", shown);
  assert(!shown.isError, shown.content);
  assert.equal((await studio()).caption, "A pousada fica a dez minutos daqui.");
  // The cursor is set for the title. A colleague's click that moves it right after that takes nothing from it.
  await ask(2, "read");
  for (const at of [6, 9]) {
    // The second time it finds it as it is to be: another colleague had set the same.
    if (at === 9) await ask(1, "set Cursor = 9\npress Enter");
    const moved = await Promise.all([
      ask(2, `set Cursor = ${at}\npress Enter\nsay Otto: pode ir\nwait Otto\nclick Adicionar título`),
      ask(3, "wait Nina\nclick Editar legenda 2\nsay Nina: já fui"),
    ]);
    for (const one of moved) {
      show("moved by a click", one);
      assert(!one.isError, one.content);
    }
    assert.equal((await studio()).items.at(-1)?.from, at);
  }
  // A button is off while the cursor stands elsewhere: it is put back there first, and nothing is opened for it.
  const split = await Promise.all([
    ask(
      2,
      "click Selecionar trilha.mp3\nset Cursor = 6\npress Enter\nsay Otto: pode ir\nwait Otto\nclick Dividir no cursor",
    ),
    ask(3, "wait Nina\nset Cursor = 19\npress Enter\nsay Nina: já fui"),
  ]);
  for (const one of split) {
    show("off for now", one);
    assert(!one.isError, one.content);
  }
  assert.deepEqual(
    (await studio()).items.filter(({ name }) => name === "trilha.mp3").map(({ from, to }) => [from, to]),
    [
      [0, 6],
      [6, 12],
    ],
  );
  // Buttons that are drawn only under the pointer, one further down than the list shows, in a panel that a colleague
  // turned after this one read it.
  assert(captions.content.includes('button "Adicionar vinheta.mp3"'), captions.content);
  await ask(2, "click Efeitos");
  const jingle = await ask(3, "click Adicionar vinheta.mp3\nclick Adicionar aplausos.mp3");
  show("under the pointer", jingle);
  assert(!jingle.isError, jingle.content);
  assert.deepEqual([(await item("vinheta.mp3"))?.from, (await item("aplausos.mp3"))?.from], [17, 17]);
  // Two lists have a tab of one name. Whoever goes on in the panel leaves the library as a colleague turned it.
  await ask(2, 'click tab "Arquivos" @ Valores\nclick tab "Valores"');
  await ask(3, "click Selecionar praia.mp4");
  await ask(2, "click Efeitos");
  const beside = await ask(3, "set Temperatura = 10\npress Enter");
  show("two lists of tabs", beside);
  assert(!beside.isError, beside.content);
  assert.equal((await item("praia.mp4"))?.fields.Temperatura, "10");
  const tabOf = (list: string) =>
    page.evaluate<string>(`document.querySelector('${list} [aria-selected=true]').textContent`);
  assert.equal(await tabOf("#library"), "Efeitos");
  // The page keeps the library in it while something else is shown there. What it holds is got to by showing that, and
  // not by the tab of the other list, where a colleague is at work.
  await ask(3, "click Arquivos @ Efeitos\nclick Adicionar vinheta.mp3");
  await ask(2, "click Selecionar ondas.mp4\nclick Modelos");
  const kept = await Promise.all([ask(2, "set Temperatura = 12\npress Enter"), ask(3, "click Adicionar aplausos.mp3")]);
  for (const one of kept) {
    show("kept in the page", one);
    assert(!one.isError, one.content);
  }
  assert.deepEqual([await tabOf("#tabs"), await tabOf("#library")], ["Valores", "Arquivos"]);
  assert.equal((await studio()).items.at(-1)?.name, "aplausos.mp3");

  // One text for them all, at one moment: more at its end, or other words for some of its own. What the others wrote stays.
  const texts = "[document.querySelector('#script').innerText, document.querySelector('textarea').value]";
  await Promise.all([1, 2, 3].map((i) => ask(i, "read Roteiro")));
  const wrote = await Promise.all([
    ask(0, "add Observações = Falta o preço."),
    ask(1, 'add Roteiro = """Cena 2: as ondas.\nSom: só o mar."""'),
    ask(2, 'add Roteiro = """Cena 3: o farol.\nSom: a trilha entra."""'),
    ask(3, 'replace "de manhã" = ao amanhecer'),
  ]);
  for (const one of wrote) {
    show("one text", one);
    // Found by the words it shows while it is empty, with nobody asked which it is.
    assert(!one.isError && !one.content.includes("“Roteiro” is e"), one.content);
  }
  const [script = "", notes] = await page.evaluate<string[]>(texts);
  const scenes = ["Cena 2: as ondas.\nSom: só o mar.", "Cena 3: o farol.\nSom: a trilha entra."];
  if (script.indexOf("Cena 3") < script.indexOf("Cena 2")) scenes.reverse();
  assert.equal(script.trim(), ["Abertura: a praia ao amanhecer.", ...scenes].join("\n"));
  assert.equal(notes, "A trilha é da casa.\nFalta o preço.");
  // Written whole, it would lose what one of them put there since this one looked.
  await ask(2, 'replace "a trilha entra" = entra a trilha');
  const now = await page.evaluate<string[]>(texts);
  const whole = await ask(1, "set Roteiro = Só a praia");
  assert(whole.isError && whole.content.includes("replace"), whole.content);
  assert.deepEqual(await page.evaluate(texts), now);
  // It reads as it is written, line by line.
  const reads = await ask(0, "read Roteiro");
  assert(reads.content.includes(`holds:\n${now[0]?.trim()}`), reads.content);
  // Words of it are told with their lines, to the letter, and words that aren't there with what is.
  const [there, near] = [await ask(1, 'read "só o mar"'), await ask(1, 'replace "Som: só o vento" = Som: nada')];
  assert(there.content.includes("here:\n") && there.content.includes("\nSom: só o mar.\n"), there.content);
  assert(near.isError && near.content.includes("What is there is “Som: só o mar."), near.content);

  // What comes after a colleague's work is written at once and done in its order: the colour, the cut, then the title.
  // The cut moves the cursor too, which is no reason to stop for one who waited for it.
  await page.reload();
  await Promise.all([ask(1, "read"), ask(2, "read")]);
  await page.evaluate(
    "document.addEventListener('click', ({ target }) => (window.order ??= []).push(target.innerText), true)",
  );
  const ordered = await Promise.all([
    ask(
      1,
      'wait Nina\nselect text "Bom, enfim" to "praia mesmo"\nclick Excluir palavras marcadas\nsay Nina: já cortei',
    ),
    ask(
      2,
      "click Selecionar praia.mp4\nset Saturação = 130\npress Enter\nsay Mel: a cor já está\nwait Mel\nset Cursor = 3\npress Enter\nclick Adicionar título",
    ),
  ]);
  for (const one of ordered) {
    show("in order", one);
    assert(!one.isError, one.content);
  }
  const marks = ["praia.mp4", "Excluir palavras marcadas", "Adicionar título"];
  const order = await page.evaluate<string[]>("window.order");
  assert.deepEqual(
    order.filter((name) => marks.includes(name)),
    marks,
  );

  // The time cursor is for them all, also while somebody opens a menu that nobody knows anything of yet.
  const sets = [2, "set Cursor = 12\npress Enter"] as const;
  const opens = [3, "click Corte 1"] as const;
  for (const order of [
    [sets, opens],
    [opens, sets],
  ]) {
    await page.reload();
    await Promise.all([1, 2, 3].map((i) => ask(i, "read")));
    for (const [i, script] of order) await ask(i, script);
    const after = await ask(1, "set Cursor = 3\npress Enter\nclick Adicionar título");
    show("one cursor for all", after);
    assert(!after.isError, after.content);
    assert.equal((await studio()).items.at(-1)?.from, 3);
  }

  // A colour is the selected clip's. Whoever looked while another one was selected is told so, and writes over nobody's.
  await page.reload();
  await ask(3, "click Selecionar praia.mp4");
  await Promise.all([ask(1, "read"), ask(2, "read")]);
  await ask(2, "click Selecionar ondas.mp4\nset Saturação = 130\npress Enter");
  const over = await ask(1, "set Saturação = 90\npress Enter");
  assert(over.isError && over.content.includes("Nothing was written"), over.content);
  assert.equal((await item("ondas.mp4"))?.fields.Saturação, "130");

  // The whole video, all five at once, each at its own pace: what one of them selects is taken by the next one's click.
  await page.reload();
  await Promise.all(crew.map((i) => ask(i, "read")));
  const colours = (scene: string) =>
    `click Selecionar ${scene}.mp4\nset Saturação = 130\npress Enter\nset Temperatura = 25\npress Enter`;
  const works: Record<number, string[]> = {
    0: ["click Selecionar praia.mp4", ["praia", "ondas", "farol", "dunas"].map(colours).join("\n")],
    1: [
      "set Cursor = 0\npress Enter\nclick Adicionar título",
      "set Texto = Pousada Maré",
      "set Cursor = 3\npress Enter\nclick Selecionar título Pousada Maré\nclick Clipe\nclick Cortar o fim no cursor",
    ],
    2: [
      "set Cursor = 12\npress Enter\nclick Adicionar título",
      "set Texto = Reserve pelo site",
      "drag right edge of Selecionar título Reserve pelo site to right edge of Selecionar trilha.mp3",
    ],
    3: ["click Corte 1", "click Esmaecer\nclick Corte 2\nclick Esmaecer\nclick Corte 3\nclick Esmaecer"],
    4: ["click Selecionar trilha.mp3", "set Volume = -8\npress Enter\nset Entrada = 1\npress Enter"],
  };
  const from = performance.now();
  const said = await Promise.all(
    crew.map(async (i) => {
      const all: Said[] = [];
      for (const [nth, script] of (works[i] ?? []).entries()) {
        if (nth) await Bun.sleep(500 + 90 * i);
        all.push(await ask(i, script, 60));
      }
      return all;
    }),
  );
  console.log(`all five: ${Math.round(performance.now() - from)} ms`);
  for (const [i, all] of said.entries())
    for (const one of all) {
      show(`agent ${i}`, one);
      assert(!one.isError, one.content);
    }
  const { items, effects } = await studio();
  assert.deepEqual(
    items.slice(0, 4).map(({ fields }) => fields),
    Array(4).fill({ Saturação: "130", Temperatura: "25" }),
  );
  assert.deepEqual(items[4]?.fields, { Volume: "-8", Entrada: "1" });
  const titles = items.slice(5).sort((a, b) => a.from - b.from);
  assert.deepEqual(
    titles.map(({ from, to, fields }) => [fields.Texto, from, to]),
    [
      ["Pousada Maré", 0, 3],
      ["Reserve pelo site", 12, 16],
    ],
  );
  assert.deepEqual(effects, { 1: "Esmaecer", 2: "Esmaecer", 3: "Esmaecer" });
} finally {
  await close();
  await site.stop(true);
}
process.exit(0);
