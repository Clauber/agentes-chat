import { expect, test } from "bun:test";
import { answers, DEV, el, live, MEL, pass, setupLive, timed } from "./live";

setupLive();

/** On an ordinary page nobody is told no, and nobody waits for what isn't to come. */
const names = ["Ana", "Bia", "Caio", "Duda", "Enzo", "Fabi"];
const all = (at: ParentNode, what: string) => [...at.querySelectorAll<HTMLElement>(what)];
const button = (at: ParentNode, name: string) => {
  const found = all(at, "button").find((one) => one.textContent === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
type Page = Awaited<ReturnType<typeof live>>;
/** What each agent writes, all at once, and how long the last of them takes. */
async function runs(page: Page, ...scripts: string[]) {
  const by = [DEV, MEL];
  const { ms, result } = await timed(() => Promise.all(scripts.map((script, i) => page.run(script, { by: by[i] }))));
  await pass(3_000);
  expect(result.flatMap(({ ok, text }) => (ok ? [] : text))).toEqual([]);
  return ms;
}

/** Buttons of which one is on, and what that one shows, this much later. */
function chips(at: HTMLElement, kinds: string[], ms: number) {
  at.innerHTML = `${kinds.map((kind) => `<button aria-pressed="false">${kind}</button>`).join("")}<p></p>`;
  for (const one of all(at, "button")) {
    answers(one, () => {
      for (const other of all(at, "button")) other.setAttribute("aria-pressed", String(other === one));
    });
    const show = () => {
      for (const list of all(at, "p")) list.textContent = `${one.textContent} 1`;
    };
    answers(one, show, ms);
  }
}

test("a search isn't of the list that was filtered last", async () => {
  const page = await live(`<div id="chips"></div><div><h2>Open tickets</h2><input aria-label="Search"></div>`);
  chips(el("chips"), ["Open", "Closed", "All"], 700);
  for (const one of all(el("chips"), "button"))
    answers(one, () => all(document, "h2")[0]?.replaceChildren(`${one.textContent} tickets`), 700);
  expect(await runs(page, "click Closed / set Search = tea / click All / set Search = milk")).toBeLessThan(1_000);
});

test("two agents each filter a list of their own", async () => {
  const page = await live(`<div id="tickets"></div><div id="calls"></div>`, [DEV, MEL]);
  chips(el("tickets"), ["Open", "Closed"], 700);
  chips(el("calls"), ["Today", "Week"], 700);
  const ms = await runs(page, "click Closed / click Open / click Closed", "click Week / click Today / click Week");
  expect([el("tickets"), el("calls")].map((at) => at.querySelector("p")?.textContent)).toEqual(["Closed 1", "Week 1"]);
  expect(ms).toBeLessThan(1_150);
});

for (const ms of [250, 700])
  test(`two agents each write in a tab of their own, shown ${ms} ms later`, async () => {
    const fields: Record<string, string> = { General: "Name", Billing: "Card", Team: "Email" };
    const tabs = Object.keys(fields).map(
      (tab) => `<button role="tab" aria-selected="${tab === "General"}">${tab}</button>`,
    );
    const page = await live(`<div role="tablist">${tabs.join("")}</div><div id="panel"></div>`, [DEV, MEL]);
    const wrote: Record<string, string> = {};
    for (const tab of all(document, "button")) {
      const show = () => {
        const field = fields[tab.textContent] ?? "";
        el("panel").innerHTML = `<input aria-label="${field}">`;
        const [input] = all(el("panel"), "input") as HTMLInputElement[];
        input?.addEventListener("input", () => {
          wrote[field] = input.value;
        });
      };
      answers(tab, () => {
        for (const other of all(document, "button")) other.setAttribute("aria-selected", String(other === tab));
      });
      answers(tab, show, ms);
    }
    await runs(page, "click Billing / set Card = 1", "click Team / set Email = 2");
    expect(wrote).toEqual({ Card: "1", Email: "2" });
  });

test("two agents each open and fill parts that fold", async () => {
  const parts = names.map(
    (name) =>
      `<div class="fold"><button aria-expanded="false">${name}</button><div hidden><input aria-label="${name} note"></div></div>`,
  );
  const page = await live(parts.join(""), [DEV, MEL]);
  for (const one of all(document, "button"))
    answers(one, () => {
      const isOpen = one.nextElementSibling?.toggleAttribute("hidden") === false;
      one.setAttribute("aria-expanded", String(isOpen));
    });
  const notes = (those: string[]) => those.map((name) => `click ${name} / set ${name} note = ${name}`).join(" / ");
  expect(await runs(page, notes(names.slice(0, 3)), notes(names.slice(3)))).toBeLessThan(700);
  expect(all(document, "input").map((field) => (field as HTMLInputElement).value)).toEqual(names);
});

for (const [ms, most] of [
  [0, 650],
  [60, 800],
  [250, 1_000],
] as const)
  test(`two agents each delete rows ${ms} ms later, and the page says which one went last`, async () => {
    const page = await live(`<p><button>Sort</button> <span id="said"></span></p><ul id="people"></ul>`, [DEV, MEL]);
    for (const name of names) {
      const row = el("people").appendChild(document.createElement("li"));
      row.innerHTML = `<span>${name}</span> <button>Delete</button>`;
      const goes = () => {
        row.remove();
        el("said").innerHTML = `Deleted <b>${name}</b> <button>Undo</button>`;
      };
      answers(button(row, "Delete"), goes, ms);
    }
    const deletes = "click Delete @ Ana / click Delete @ Bia / click Sort";
    expect(await runs(page, deletes, "click Delete @ Duda / click Delete @ Enzo")).toBeLessThan(most);
    expect(el("people").textContent).toBe("Caio DeleteFabi Delete");
  });

test("a button named twice in a row is clicked twice, though nothing came of it", async () => {
  const page = await live(`<button>Sort</button>`);
  let sorted = 0;
  answers(button(document, "Sort"), () => sorted++);
  expect(await runs(page, "click Sort / click Sort")).toBeLessThan(450);
  expect(sorted).toBe(2);
});

test("whoever is signed in is taken for one of the list only once", async () => {
  const page = await live(
    `<div><div id="people"></div><div id="form"><b>Fabi</b> <input> <button>Send</button></div></div>`,
  );
  const [field, sent] = [el("form").querySelector("input") as HTMLInputElement, [] as string[]];
  let on = "";
  for (const name of names) {
    const row = el("people").appendChild(document.createElement("div"));
    row.innerHTML = `<button>${name}</button>`;
    answers(button(row, name), () => {
      on = name;
    });
  }
  field.setAttribute("aria-label", "Message");
  answers(button(el("form"), "Send"), () => {
    sent.push(`${on} ${field.value}`);
    field.value = "";
  });
  const says = (name: string) => `click ${name} / set Message = hi / click Send`;
  expect(await runs(page, ["Ana", "Bia", "Caio"].map(says).join(" / "))).toBeLessThan(3_500);
  expect(sent).toEqual(["Ana hi", "Bia hi", "Caio hi"]);
});

test("a form that never says whose it is is filled at once, if the page did something or shows that one already", async () => {
  const fields = ["Phone", "Notes", "Email"];
  const inputs = fields.map((name) => `<input aria-label="${name}">`).join("");
  const page = await live(`<div><div id="people"></div><div id="form">${inputs}</div></div>`);
  const those = all(el("form"), "input") as HTMLInputElement[];
  const wrote: string[] = [];
  let on = "";
  for (const [i, name] of names.entries()) {
    const row = el("people").appendChild(document.createElement("div"));
    row.innerHTML = `<button>${name}</button>`;
    answers(button(row, name), () => {
      // Only the phones are others: nobody has notes or an address yet.
      if (on !== name) for (const [at, field] of those.entries()) field.value = at ? "" : `${i}0`;
      on = name;
    });
  }
  for (const field of those) field.oninput = () => wrote.push(`${on} ${field.value}`);
  const says = "click Ana / set Phone = 1 / click Bia / set Notes = 2 / click Bia / set Email = 3";
  expect(await runs(page, says)).toBeLessThan(1_100);
  expect(wrote).toEqual(["Ana 1", "Bia 2", "Bia 3"]);
});

test("agents that each put a thing of one list in the cart wait for nobody", async () => {
  const names = ["Backpack", "Lamp", "Shirt", "Jacket", "Mug"];
  const by = names.map((name) => ({ id: `agent-${name}`, name: `For ${name}` }));
  const item = (name: string) =>
    `<div class="item"><a href="/${name}">${name}</a><p><button class="add" id="add-${name}">Add to cart</button></p></div>`;
  const page = await live(`<a id="cart" role="button">Cart</a><div id="all">${names.map(item).join("")}</div>`, by);
  const clicks: number[] = [];
  for (const one of el("all").querySelectorAll<HTMLElement>("button"))
    answers(one, () => {
      clicks.push(performance.now());
      one.outerHTML = one.outerHTML.replace("Add to cart", "Remove").replace("add-", "remove-");
      el("cart").textContent = `Cart ${clicks.length}`;
    });
  // Each is still at its steps while the others click.
  await Promise.all(names.map((name, i) => page.run(`click Add to cart @ ${name} / wait Thanks`, { by: by[i] })));
  expect(clicks.length).toBe(names.length);
  expect((clicks.at(-1) ?? 0) - (clicks[0] ?? 0)).toBeLessThan(500);
});
