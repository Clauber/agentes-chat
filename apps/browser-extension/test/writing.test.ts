import { expect, test } from "bun:test";
import { answers, DEV, el, live, MEL, pass, setupLive } from "./live";

setupLive();

test("words are replaced up to the end asked for, though the first of them hold that too", async () => {
  const page = await live(`<label>Offer <textarea id="offer">It costs R$ 10. We deliver. Call us.</textarea></label>`);
  const { ok } = await page.run('replace "It costs R$ 10. We" to "." = Free delivery.');
  expect(ok).toBe(true);
  expect(el<HTMLTextAreaElement>("offer").value).toBe("Free delivery. Call us.");
});

/** Longer than what is told of a field. */
const PLACE =
  "A calm place by the sea with two rooms, a kitchen and a view, near the market and the old town. Breakfast is served until ten.";

test("a field is written in for any change of its words, at the end of many or in a capital alone", async () => {
  const page = await live(`<label>Description <textarea id="text">${PLACE} From R$ 100.</textarea></label>
    <label>Name <input id="name" value="ana souza"></label>`);
  await page.run(`set Description = ${PLACE} From R$ 250. / set Name = Ana Souza`);
  expect(el<HTMLTextAreaElement>("text").value).toEndWith("From R$ 250.");
  expect(el<HTMLInputElement>("name").value).toBe("Ana Souza");
});

test("what a colleague wrote at the end of a long text isn't wiped by one that didn't read it", async () => {
  const page = await live(`<label>Notes <textarea id="notes">${PLACE}</textarea></label>`, [DEV, MEL]);
  await page.run("read", { by: DEV });
  await pass(1_000);
  await page.run("add Notes = The keys are at the desk.", { by: MEL });
  await pass(1_000);
  const { text } = await page.run("set Notes = Closed in May.", { by: DEV });
  expect(text).toContain("Mel");
  expect(el<HTMLTextAreaElement>("notes").value).toEndWith("The keys are at the desk.");
});

test("a switch is set by a word for on or for off, and by no other", async () => {
  const page = await live(`<label><input type="checkbox" id="alerts" checked> Email alerts</label>`);
  for (const word of ["checked", "enabled", "marcado"]) {
    await page.run(`set Email alerts = ${word}`);
    expect(el<HTMLInputElement>("alerts").checked).toBe(true);
  }
  expect((await page.run("set Email alerts = daily")).text).toContain("on or off");
  expect(el<HTMLInputElement>("alerts").checked).toBe(true);
  await page.run("set Email alerts = disabled");
  expect(el<HTMLInputElement>("alerts").checked).toBe(false);
});

test("what a field can't take leaves in it what it held, and the page hears of no change", async () => {
  const page = await live(`<label>Due <input type="date" id="due" value="2026-12-01"></label>
    <label>Colour <input type="color" id="colour" value="#1a2b3c"></label>
    <label>Volume <input type="range" id="volume" value="40"></label>`);
  let heard = 0;
  document.body.addEventListener("input", () => heard++);
  for (const [line, takes] of [
    ["Due = 31/12/2026", "2026-12-31"],
    ["Colour = red", "#1a2b3c"],
    ["Volume = 400", "0 to 100"],
  ] as const)
    expect((await page.run(`set ${line}`)).text).toContain(takes);
  expect(["due", "colour", "volume"].map((id) => el<HTMLInputElement>(id).value)).toEqual([
    ...["2026-12-01", "#1a2b3c", "40"],
  ]);
  expect(heard).toBe(0);
});

for (const ms of [0, 60])
  test(`a comment sent with Enter is there once, though a colleague sends one from the same box (${ms})`, async () => {
    const page = await live(
      `<ul id="said"></ul><textarea id="box" aria-label="Comment"></textarea><button id="close">Close card</button>`,
      [DEV, MEL],
    );
    const box = el<HTMLTextAreaElement>("box");
    box.onkeydown = (event) => {
      if (event.key !== "Enter") return;
      const { value } = box;
      const sends = () => {
        el("said").insertAdjacentHTML("beforeend", `<li>${value}</li>`);
        box.value = "";
      };
      if (ms) setTimeout(sends, ms);
      else sends();
    };
    await Promise.all([
      page.run("set Comment = Numbers checked. / press Enter / wait Copy is ready. / click Close card", { by: DEV }),
      pass(300).then(() => page.run("set Comment = Copy is ready. / press Enter", { by: MEL })),
    ]);
    await pass(1_000);
    expect(Array.from(el("said").children, (one) => one.textContent)).toEqual(["Numbers checked.", "Copy is ready."]);
  });

/** A video editor: a caption that is clicked moves its playhead this much later, and a clip goes in where that is. */
async function editor(seeks: number, writes = (time: string) => time) {
  const items = (names: string[], button: (name: string) => string) =>
    names.map((name) => `<li>${name} ${button(name)}</li>`).join("");
  const page = await live(
    `<main><section><label>Playhead <input id="at" value="0"></label></section>
     <ol>${items(["one", "two", "three"], (name) => `<button>Caption ${name}</button>`)}</ol>
     <ul>${items(["robot", "crows"], (name) => `<button aria-haspopup="menu" aria-label="Actions for ${name}">…</button>`)}</ul></main>`,
    [DEV, MEL],
  );
  const at = el<HTMLInputElement>("at");
  const clips: string[] = [];
  let times = 0;
  at.addEventListener("input", () => {
    times++;
    setTimeout(() => (at.value = writes(at.value)));
  });
  for (const one of document.querySelectorAll<HTMLElement>("ol button"))
    answers(one, () => setTimeout(() => (at.value = `at ${one.textContent}`), seeks));
  for (const one of document.querySelectorAll<HTMLElement>("ul button"))
    answers(one, () => {
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      menu.innerHTML = `<button role="menuitem">Add to timeline</button>`;
      menu.onkeydown = ({ key }) => key === "Escape" && menu.remove();
      answers(menu.firstElementChild as HTMLElement, () => {
        clips.push(`${one.getAttribute("aria-label")?.replace("Actions for ", "")} ${at.value}`);
        menu.remove();
      });
      document.body.append(menu);
    });
  return { page, clips, written: () => times };
}
const ADDS = ["robot = 5", "crows = 9"]
  .map((one) => one.split(" = "))
  .map(([name, time]) => `set Playhead = ${time} / click Actions @ ${name} / click Add to timeline`)
  .join(" / ");

for (const [seeks, after] of [
  [250, 0],
  [700, 300],
  [1_100, 0],
] as const)
  test(`a clip goes in where its agent put the playhead, though a caption moves that ${seeks} ms late`, async () => {
    const { page, clips } = await editor(seeks);
    await page.run("click Caption one", { by: MEL });
    const dev = page.run(ADDS, { by: DEV });
    await pass(after);
    const mel = page.run("click Caption two / click Caption three", { by: MEL });
    expect([(await dev).ok, (await mel).ok]).toEqual([true, true]);
    expect(clips).toEqual(["robot 5", "crows 9"]);
  });

test("a time the page writes its own way is written once", async () => {
  const { page, clips, written } = await editor(0, (time) => `00:0${time}`);
  await page.run("click Caption one", { by: MEL });
  expect((await page.run(ADDS, { by: DEV })).ok).toBe(true);
  expect([clips, written()]).toEqual([["robot 00:05", "crows 00:09"], 2]);
});
