import { expect, test } from "bun:test";
import type { BrowserAnswer } from "@agenteschat/adapters/browser-device";
import { LISTED, look } from "../src/dom";
import { Whose } from "../src/whose";
import { answers, DEV, el, live, MEL, pass, setupLive } from "./live";

setupLive();

type Page = Awaited<ReturnType<typeof live>>;
const button = (at: HTMLElement, name: string) => {
  const found = [...at.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const phoneIn = (at: HTMLElement) => at.querySelector("input") as HTMLInputElement;
const both = (page: Page, dev: string, mel: string) =>
  Promise.all([page.run(dev, { by: DEV }), page.run(mel, { by: MEL })]);
/** What each has once all that was sent is in, and whether every agent was told that all went well. */
async function outcome(page: BrowserAnswer[], has: object): Promise<object> {
  await pass(3_000);
  return { ok: page.every(({ ok }) => ok), ...has };
}
const DEVS = { Ana: "111", Bia: "222", Caio: "333" };
const MELS = { Duda: "444", Enzo: "555", Fabi: "666" };
const ALL = { ...DEVS, ...MELS };

/** People whose row is edited where it stands: its fields come this long after “Edit”, and are saved as late. */
function rows(names: string[], { opens, saves, spins }: { opens: number; saves: number; spins?: boolean }) {
  const phones: Record<string, string> = Object.fromEntries(names.map((name) => [name, "10"]));
  const draw = (name: string) => {
    const row = el(name);
    row.innerHTML = `<b>${name}</b> <span>${phones[name]}</span> <button>Edit</button>`;
    const edit = button(row, "Edit");
    if (spins) answers(edit, () => edit.replaceWith("Loading"));
    answers(edit, () => fields(name), opens);
  };
  const fields = (name: string) => {
    const row = el(name);
    row.innerHTML = `<b>${name}</b> <input aria-label="Phone" value="${phones[name]}"> <button>Save</button>`;
    answers(button(row, "Save"), () => {
      const { value } = phoneIn(row);
      setTimeout(() => {
        phones[name] = value;
        draw(name);
      }, saves);
    });
  };
  for (const name of names) {
    el("people").insertAdjacentHTML("beforeend", `<li id="${name}"></li>`);
    draw(name);
  }
  return phones;
}
const edits = (all: object) =>
  Object.entries(all)
    .map(([name, phone]) => `click Edit @ ${name} / set Phone = ${phone} / click Save`)
    .join(" / ");

for (const [opens, saves, spins] of [
  [30, 100, false],
  [60, 200, true],
  [100, 300, false],
  [300, 300, true],
  [300, 800, false],
  [700, 1_500, true],
] as const)
  test(`each phone goes to its own row, opened in ${opens} ms and saved in ${saves}${spins ? ", with a spinner" : ""}`, async () => {
    const page = await live(`<ul id="people"></ul>`);
    const phones = rows(Object.keys(DEVS), { opens, saves, spins });
    expect(await outcome([await page.run(edits(DEVS))], phones)).toEqual({ ok: true, ...DEVS });
  });
for (const [opens, saves] of [
  [0, 0],
  [100, 300],
  [300, 800],
] as const)
  test(`two agents each edit their own rows, opened in ${opens} ms and saved in ${saves}`, async () => {
    const page = await live(`<ul id="people"></ul>`, [DEV, MEL]);
    const phones = rows(Object.keys(ALL), { opens, saves });
    expect(await outcome(await both(page, edits(DEVS), edits(MELS)), phones)).toEqual({ ok: true, ...ALL });
  });

/** The same from a page that draws all of them anew with each click, or the whole list. `one`: only one stays open. */
function redrawn(names: string[], { ms, list, one }: { ms: number; list?: boolean; one?: boolean }) {
  const phones: Record<string, string> = Object.fromEntries(names.map((name) => [name, "10"]));
  const open = new Map<string, string>();
  const row = (name: string) => {
    const [at, typed] = [document.createElement("li"), open.get(name)];
    const isOpen = typed !== undefined;
    at.innerHTML = `<b>${name}</b> ${isOpen ? `<input aria-label="Phone"> <button>Save</button>` : "<button>Edit</button>"}`;
    const does = () => {
      if (isOpen) phones[name] = open.get(name) ?? "";
      if (one) open.clear();
      if (isOpen) open.delete(name);
      else open.set(name, phones[name] ?? "");
      draw();
    };
    answers(button(at, isOpen ? "Save" : "Edit"), does, ms);
    if (!isOpen) return at;
    phoneIn(at).value = typed;
    phoneIn(at).oninput = () => open.set(name, phoneIn(at).value);
    return at;
  };
  const draw = () => {
    if (list) el("people").replaceWith(el("people").cloneNode());
    el("people").replaceChildren(...names.map(row));
  };
  draw();
  return phones;
}
for (const list of [false, true])
  for (const ms of [250, 700])
    test(`two agents each edit their own rows, ${list ? "in a list" : "all"} drawn anew ${ms} ms after each click`, async () => {
      const page = await live(`<div><ul id="people"></ul></div>`, [DEV, MEL]);
      const phones = redrawn(Object.keys(ALL), { ms, list });
      expect(await outcome(await both(page, edits(DEVS), edits(MELS)), phones)).toEqual({ ok: true, ...ALL });
    });
test("what one typed in a row is saved after all, once that is open again", async () => {
  const page = await live(`<div><ul id="people"></ul></div>`, [DEV, MEL]);
  const phones = redrawn(Object.keys(ALL), { ms: 60, one: true });
  await page.run("click Edit @ Ana / set Phone = 111", { by: DEV });
  await page.run("click Edit @ Duda / set Phone = 444 / click Save", { by: MEL });
  await page.run("click Edit @ Ana / click Save", { by: DEV });
  await pass(60);
  expect(phones).toMatchObject({ Ana: "111", Duda: "444" });
});

type Asks = { ms: number; spins?: boolean; inRow?: boolean };
/** People whose “Delete” asks first, this much later and with a button called the same: over the page, or in the row. */
function asking(names: string[], { ms, spins, inRow }: Asks) {
  const asked: string[] = [];
  for (const name of names) {
    const row = el("people").appendChild(document.createElement("li"));
    row.innerHTML = `<b>${name}</b> <button>Delete</button>`;
    const [own, spinner] = [button(row, "Delete"), document.createElement("i")];
    if (spins) answers(own, () => own.replaceWith(spinner));
    const ask = () => {
      asked.push(name);
      if (spins) spinner.replaceWith(own);
      const question = document.createElement("div");
      question.innerHTML = `<p>${inRow ? "Sure" : `Delete ${name}`}?</p><button>Delete</button> <button>Cancel</button>`;
      if (inRow) row.append(question);
      else el("ask").replaceChildren(question);
      answers(button(question, "Delete"), () => {
        row.remove();
        question.remove();
      });
    };
    answers(own, ask, ms);
  }
  return asked;
}
const deletes = (names: string[]) => names.map((name) => `click Delete @ ${name} / click Delete`).join(" / ");
const ASKS = `<ul id="people"></ul><div id="ask" role="dialog"></div>`;

for (const how of [
  { ms: 20 },
  { ms: 400 },
  { ms: 1_500 },
  { ms: 400, spins: true },
  { ms: 1_500, spins: true },
  { ms: 250, inRow: true },
] satisfies Asks[])
  test(`a row is deleted once its question has come: ${JSON.stringify(how)}`, async () => {
    const page = await live(ASKS);
    const asked = asking(["Ana", "Bia", "Caio", "Duda"], how);
    await page.run(deletes(["Ana", "Bia", "Caio"]));
    expect(el("people").textContent).toBe("Duda Delete");
    expect(asked).toEqual(["Ana", "Bia", "Caio"]);
  });
test("a button that brings nothing isn't clicked again for the question it may ask, until its agent looked", async () => {
  const page = await live(ASKS);
  const asked = asking(["Ana"], { ms: 60_000 });
  let clicks = 0;
  answers(button(el("people"), "Delete"), () => clicks++);
  const { ok, text } = await page.run("click Delete @ Ana / click Delete");
  expect({ ok, clicks, asked, says: text.includes("Nothing came of your click on “Delete”") }).toEqual({
    ...{ ok: false, clicks: 1, asked: [], says: true },
  });
  await page.run("read / click Delete");
  expect(clicks).toBe(2);
});
for (const [others, named] of [
  ["stay", false],
  ["stay", true],
  ["are drawn anew", false],
  ["come in a new list", false],
] as const)
  test(`a page that asks nothing deletes only the one named, and the others ${others}${named ? ", each button called after its row" : ""}`, async () => {
    const page = await live(`<main id="all"><ul id="people"></ul></main>`);
    const left = ["Ana", "Bia"];
    const draw = () => {
      if (others === "come in a new list") el("all").innerHTML = `<ul id="people"></ul>`;
      const row = (name: string) =>
        `<li><b>${name}</b> <button ${named ? `aria-label="Delete ${name}"` : ""}>Delete</button></li>`;
      el("people").innerHTML = left.map(row).join("");
      for (const one of el("people").querySelectorAll("li")) answers(button(one, "Delete"), () => goes(one), 60);
    };
    const goes = (row: HTMLElement) => {
      left.splice([...el("people").children].indexOf(row), 1);
      if (others === "stay") row.remove();
      else draw();
    };
    draw();
    const from = performance.now();
    const { ok } = await page.run(`click Delete ${named ? "Ana" : "@ Ana"} / click Delete`);
    const isAtOnce = performance.now() - from < 1_000;
    await pass(3_000);
    expect({ ok, left, isAtOnce }).toEqual({ ok: false, left: ["Bia"], isAtOnce: true });
    await page.run("click Delete @ Bia");
    await pass(3_000);
    expect(left).toEqual([]);
  });
for (const how of [
  { ms: 60 },
  { ms: 250 },
  { ms: 700 },
  { ms: 60, inRow: true },
  { ms: 250, inRow: true },
  { ms: 700, inRow: true },
] satisfies Asks[])
  test(`two agents each delete their own rows, that ask first: ${JSON.stringify(how)}`, async () => {
    const page = await live(ASKS, [DEV, MEL]);
    asking(["Ana", "Bia", "Caio", "Duda", "Enzo"], how);
    const done = await both(page, deletes(["Ana", "Bia"]), deletes(["Duda", "Enzo"]));
    expect(done.map(({ ok }) => ok)).toEqual([true, true]);
    expect(el("people").textContent).toBe("Caio Delete");
  });

type Person = { phone: string; plan: string; notes: string };
type How = {
  opens?: number;
  saves?: number;
  /** The one that is shown is marked in the list. */
  marks?: boolean;
  /** The same fields get what the next one has. */
  stays?: boolean;
  /** Whose it is stands in a title with more words, whose text changes in place, or in a field, or nowhere. */
  says?: "more" | "field" | "nothing";
  /** Shown before anybody clicks. */
  first?: string;
  /** What the page says over the form until that is there. */
  loads?: string;
};
/** Customers beside the one form that shows whichever was clicked last, this much later. */
function customers(names: string[], { opens, saves = 0, marks, stays, says, first, loads = "" }: How) {
  const all: Record<string, Person> = {};
  for (const name of names) all[name] = { phone: "10", plan: "Free", notes: `Ask ${name} again on Monday` };
  const show = (name: string) => {
    const [person, form] = [all[name] as Person, el("form")];
    el("top").replaceChildren();
    if (!stays || !form.firstChild)
      form.innerHTML = `${says === "field" || says === "nothing" ? "" : "<h2>-</h2>"}<input aria-label="Phone">
        <fieldset><legend>Plan</legend><button aria-pressed="false">Free</button>
        <button aria-pressed="false">Pro</button></fieldset>${says === "field" ? `<input aria-label="Name">` : ""}
        <textarea aria-label="Notes"></textarea> <button>Save</button>`;
    const [phone, notes] = [phoneIn(form), form.querySelector("textarea") as HTMLTextAreaElement];
    for (const title of form.querySelectorAll("h2"))
      if (says) (title.firstChild as Text).data = `Edit ${name}`;
      else title.textContent = name;
    for (const its of form.querySelectorAll<HTMLInputElement>("[aria-label=Name]")) its.value = name;
    [phone.value, notes.value] = [person.phone, says ? "" : person.notes];
    const plans = ["Free", "Pro"].map((plan) => button(form, plan));
    const mark = () => {
      for (const plan of plans) {
        const is = String(plan.textContent === person.plan);
        if (plan.getAttribute("aria-pressed") !== is) plan.setAttribute("aria-pressed", is);
      }
    };
    for (const plan of plans)
      plan.onclick = () => {
        person.plan = plan.textContent;
        mark();
      };
    mark();
    button(form, "Save").onclick = () => {
      const now = { phone: phone.value, notes: notes.value };
      const save = () => {
        Object.assign(person, now);
        el("said").textContent = `Saved ${name}`;
      };
      setTimeout(save, saves);
    };
  };
  for (const name of names) {
    const row = el("people").appendChild(document.createElement("div"));
    row.innerHTML = `<button${marks ? ' aria-pressed="false"' : ""}>${name}</button>`;
    const one = button(row, name);
    if (marks)
      answers(one, () => {
        for (const other of el("people").querySelectorAll("button"))
          other.setAttribute("aria-pressed", String(other === one));
      });
    answers(one, () => {
      el("top").innerHTML = loads;
      for (const bar of el("top").querySelectorAll(".bar"))
        setTimeout(() => bar.setAttribute("style", "width: 60%"), 20);
    });
    answers(one, () => show(name), opens);
  }
  if (first) show(first);
  return all;
}
const CUSTOMERS = `<div><div id="people"></div><div><div id="top"></div><div id="form"></div></div></div><p id="said"></p>`;
const phonesOf = (all: Record<string, Person>) =>
  Object.fromEntries(Object.entries(all).map(([name, { phone }]) => [name, phone]));
const fills = (all: object) =>
  Object.entries(all)
    .map(([name, phone]) => `click ${name} / set Phone = ${phone} / click Save`)
    .join(" / ");

for (const [form, how] of Object.entries({
  "one form": {},
  "one form, there from the start": { stays: true, first: "Fabi" },
  "one form with a title of more words, there from the start": { stays: true, first: "Fabi", says: "more" },
  "one form with the name in a field, there from the start": { stays: true, first: "Fabi", says: "field" },
  "one form without a name": { stays: true, says: "nothing" },
  "one form by a marked list": { marks: true },
  "one form without a name by a marked list": { marks: true, stays: true, says: "nothing" },
  "one form without a name, and a bar that fills": {
    ...{ stays: true, says: "nothing" },
    loads: `<div class="progress"><div class="bar"></div></div>`,
  },
  "one form without a name, and a word that it loads": { stays: true, says: "nothing", loads: "<p>Loading…</p>" },
} satisfies Record<string, How>))
  for (const [opens, saves] of [
    [0, 0],
    [60, 200],
    [250, 200],
    [700, 0],
  ] as const) {
    test(`one agent, ${form}: shown in ${opens} ms, saved in ${saves}`, async () => {
      const page = await live(CUSTOMERS);
      const all = customers(Object.keys(ALL), { ...how, opens, saves });
      const done = await page.run(fills(DEVS));
      expect(await outcome([done], phonesOf(all))).toMatchObject({ ok: true, ...DEVS, Duda: "10", Fabi: "10" });
    });
    test(`two agents, ${form}: shown in ${opens} ms, saved in ${saves}`, async () => {
      const page = await live(CUSTOMERS, [DEV, MEL]);
      const all = customers(Object.keys(ALL), { ...how, opens, saves });
      const done = await both(page, fills(DEVS), fills(MELS));
      expect(await outcome(done, phonesOf(all))).toEqual({ ok: true, ...ALL });
    });
  }

for (const opens of [0, 60, 250])
  test(`two agents on one form that says nothing, there from the start by a marked list: ${opens} ms`, async () => {
    const page = await live(CUSTOMERS, [DEV, MEL]);
    const all = customers(Object.keys(ALL), { opens, marks: true, stays: true, says: "nothing", first: "Fabi" });
    const done = await both(page, fills({ Ana: "111", Bia: "222" }), fills({ Duda: "444", Enzo: "555" }));
    const want = { ...ALL, Caio: "10", Fabi: "10" };
    expect(await outcome(done, phonesOf(all))).toEqual({ ok: true, ...want });
  });

for (const ms of [60, 250])
  test(`two agents each write on the cards they opened, which stay open: ${ms} ms`, async () => {
    const page = await live(`<ul id="people"></ul><div id="cards"></div>`, [DEV, MEL]);
    const phones: Record<string, string> = {};
    for (const name of Object.keys(ALL)) {
      const row = el("people").appendChild(document.createElement("li"));
      row.innerHTML = `<button>${name}</button>`;
      const open = () => {
        const card = el("cards").appendChild(document.createElement("div"));
        card.className = "card";
        card.innerHTML = `<b>${name}</b><input aria-label="Phone"><button>Save</button>`;
        answers(button(card, "Save"), () => {
          phones[name] = phoneIn(card).value;
        });
      };
      answers(button(row, name), open, ms);
    }
    expect(await outcome(await both(page, fills(DEVS), fills(MELS)), phones)).toEqual({ ok: true, ...ALL });
  });

for (const ms of [100, 250, 700])
  for (const own of [true, false])
    test(`two agents each write in parts of which one is open at a time, in ${own ? "their own fields" : "a field of one name"}: ${ms} ms`, async () => {
      const page = await live(`<ul id="people"></ul>`, [DEV, MEL]);
      const phones: Record<string, string> = {};
      const field = (name: string) => (own ? `${name} phone` : "Phone");
      for (const name of Object.keys(ALL)) {
        const row = el("people").appendChild(document.createElement("li"));
        row.innerHTML = `<button aria-expanded="false">${name}</button><p hidden><input aria-label="${field(name)}"></p>`;
        phoneIn(row).oninput = () => {
          phones[name] = phoneIn(row).value;
        };
        const open = () => {
          for (const other of el("people").children) {
            other.querySelector("button")?.setAttribute("aria-expanded", String(other === row));
            other.querySelector("p")?.toggleAttribute("hidden", other !== row);
          }
        };
        answers(button(row, name), open, ms);
      }
      const writes = (all: object) =>
        Object.entries(all)
          .map(([name, phone]) => `click ${name} / set ${field(name)} = ${phone}`)
          .join(" / ");
      expect(await outcome(await both(page, writes(DEVS), writes(MELS)), phones)).toEqual({ ok: true, ...ALL });
    });

test("an agent that was told and saw whom the page still shows can write there", async () => {
  const page = await live(CUSTOMERS);
  const all = customers(Object.keys(DEVS), { opens: 60 });
  // A click on this one does nothing.
  const ana = button(el("people"), "Ana");
  ana.replaceWith(ana.cloneNode(true));
  const { ok, text } = await page.run("click Caio / set Phone = 333 / click Bia / click Ana / set Phone = 111");
  expect({ ok, says: text.includes("your click on “Ana”"), at: phoneIn(el("form")).value }).toEqual({
    ...{ ok: false, says: true, at: "10" },
  });
  await page.run("read / set Phone = 222 / click Save");
  expect(phonesOf(all)).toEqual({ Ana: "10", Bia: "222", Caio: "10" });
});

test("two agents on one form that says nothing of whose it is mix nothing up, and one of them may be told", async () => {
  const page = await live(CUSTOMERS, [DEV, MEL]);
  const all = customers(Object.keys(ALL), { stays: true, says: "nothing", first: "Ana" });
  const done = await both(page, fills(DEVS), fills(MELS));
  const phones = Object.entries(phonesOf(all));
  expect(phones.filter(([name, phone]) => phone !== "10" && phone !== ALL[name as keyof typeof ALL])).toEqual([]);
  if (phones.some(([, phone]) => phone === "10")) expect(done.every(({ ok }) => ok)).toBe(false);
});

for (const ms of [60, 250, 700])
  test(`one field for each question in turn holds the answer to the one that is there: ${ms} ms`, async () => {
    const page = await live(`<div id="form"><input aria-label="Answer"> <button>Next</button></div>`);
    const [field, said] = [phoneIn(el("form")), [] as string[]];
    const next = () => {
      said.push(field.value);
      field.value = "";
    };
    answers(button(el("form"), "Next"), next, ms);
    await page.run("set Answer = a / click Next / set Answer = b / click Next / set Answer = c / click Next");
    await pass(ms);
    expect(said).toEqual(["a", "b", "c"]);
  });

test("a row that an agent opened is still its own after a colleague was at another one", async () => {
  const page = await live(`<ul id="people"></ul>`, [DEV, MEL]);
  const phones = rows(["Ana", "Duda"], { opens: 700, saves: 700 });
  await page.run("click Edit @ Ana", { by: DEV });
  await page.run("click Edit @ Duda / set Phone = 444 / click Save", { by: MEL });
  await page.run("set Phone = 111 / click Save", { by: DEV });
  await pass(700);
  expect(phones).toEqual({ Ana: "111", Duda: "444" });
});

test("the second of a name is the second on the page, whichever was clicked last", async () => {
  const page = await live(`<ul id="people"></ul>`);
  const phones = rows(Object.keys(DEVS), { opens: 0, saves: 0 });
  await page.run("click Edit @ Ana / click Edit @ Bia / click Edit @ Caio / set Phone @ 2nd = 222 / click Save @ Bia");
  expect(phones).toEqual({ Ana: "10", Bia: "222", Caio: "10" });
});

test("a setting that is a row of buttons is set for the one that was clicked", async () => {
  const page = await live(CUSTOMERS);
  const all = customers(Object.keys(DEVS), { opens: 250 });
  await page.run("click Ana / set Plan = Pro / click Bia / set Plan = Free / click Caio / set Plan = Pro");
  expect(Object.values(all).map(({ plan }) => plan)).toEqual(["Pro", "Free", "Pro"]);
});

test("words are replaced in the notes of the one that was clicked", async () => {
  const page = await live(CUSTOMERS);
  const all = customers(Object.keys(DEVS), { opens: 250 });
  await page.run(
    'click Ana / replace "Monday" @ Notes = Friday / click Save / click Bia / replace "Ask" = Call / click Save',
  );
  expect(Object.values(all).map(({ notes }) => notes)).toEqual([
    "Ask Ana again on Friday",
    "Call Bia again on Monday",
    "Ask Caio again on Monday",
  ]);
});

test("what is written isn't told as done while the page still shows another one", async () => {
  const page = await live(CUSTOMERS);
  const all = customers(Object.keys(DEVS), { opens: 700, first: "Caio" });
  const shown: (string | null)[] = [];
  const early = () => void shown.push(el("form").querySelector("h2")?.textContent ?? null);
  await page.run("click Ana / set Phone = 111 / set Notes = Hi / set Plan = Pro / click Save", { early });
  expect(shown.filter((name) => name !== "Ana")).toEqual([]);
  expect(all.Ana).toEqual({ phone: "111", notes: "Hi", plan: "Pro" });
});

for (const marks of [true, false])
  test(`what one typed and hadn't saved as another one was clicked is saved after all, ${marks ? "marked" : "unmarked"}`, async () => {
    const page = await live(CUSTOMERS, [DEV, MEL]);
    const all = customers(Object.keys(ALL), { opens: 60, marks });
    await page.run("click Ana / set Phone = 111", { by: DEV });
    await page.run("click Duda / set Phone = 444 / click Save", { by: MEL });
    const { ok, text } = await page.run("click Save", { by: DEV });
    if (!ok) {
      expect(text).toContain("Ana");
      await page.run("click Ana / click Save", { by: DEV });
    }
    expect(phonesOf(all)).toMatchObject({ Ana: "111", Duda: "444" });
  });

/** A board with one composer for all its lists: it goes to the list whose “Add a card” was clicked, and stays there. */
function board({ opens, adds }: { opens: number; adds: number }) {
  const lists: Record<string, string[]> = { "To do": [], Doing: [], Done: [] };
  const names = Object.keys(lists);
  const draw = (open?: string) => {
    for (const [i, name] of names.entries()) {
      const at = el(`list-${i}`);
      at.innerHTML = `<h2>${name}</h2>${lists[name]?.map((card) => `<p>${card}</p>`).join("")}${
        open === name
          ? `<textarea placeholder="Enter a title"></textarea><button>Add card</button><button>Cancel</button>`
          : "<button>Add a card</button>"
      }`;
      if (open !== name) {
        answers(button(at, "Add a card"), () => draw(name), opens);
        continue;
      }
      const field = at.querySelector("textarea") as HTMLTextAreaElement;
      const add = (title: string) => {
        lists[name]?.push(title);
        const card = document.createElement("p");
        card.textContent = title;
        field.before(card);
      };
      answers(button(at, "Cancel"), () => draw());
      answers(button(at, "Add card"), () => {
        const { value } = field;
        field.value = "";
        if (value) setTimeout(() => add(value), adds);
      });
    }
  };
  for (const i of names.keys())
    el("board").insertAdjacentHTML("beforeend", `<section class="list" id="list-${i}"></section>`);
  draw();
  return lists;
}
const cards = (list: string, names: string[]) =>
  `click Add a card @ ${list} / ${names.map((name) => `set Enter a title = ${name} / click Add card`).join(" / ")}`;
const [AS, BS] = [
  ["A1", "A2", "A3"],
  ["B1", "B2", "B3"],
];

for (const [opens, adds] of [
  [0, 0],
  [120, 200],
  [500, 200],
] as const) {
  test(`one agent, one composer for all lists: opened in ${opens} ms, added in ${adds}`, async () => {
    const page = await live(`<div id="board"></div>`);
    const lists = board({ opens, adds });
    const done = await page.run(`${cards("To do", AS)} / ${cards("Doing", BS)}`);
    expect(await outcome([done], lists)).toEqual({ ok: true, "To do": AS, Doing: BS, Done: [] });
  });
  test(`two agents, one composer for all lists: opened in ${opens} ms, added in ${adds}`, async () => {
    const page = await live(`<div id="board"></div>`, [DEV, MEL]);
    const lists = board({ opens, adds });
    const done = await both(page, cards("To do", AS), cards("Doing", BS));
    expect(await outcome(done, lists)).toEqual({ ok: true, "To do": AS, Doing: BS, Done: [] });
  });
}

test("on a page of more controls than are listed, a name that many have is asked about", async () => {
  const names = Array.from({ length: LISTED + 9 }, (_, i) => `Person ${i + 1}.`);
  const page = await live(`<ul id="people"></ul>`);
  // Where each stands makes no difference here, and to work that out for so many would take minutes.
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 300, 20);
  const phones = rows(names, { opens: 0, saves: 0 });
  await page.run(edits({ [names.at(-3) ?? ""]: "111" }));
  const { ok, text } = await page.run("click Edit");
  expect({ ok, says: text.includes(`${names.length} controls are named “Edit”`) }).toEqual({ ok: false, says: true });
  expect(Object.values(phones).filter((phone) => phone !== "10")).toEqual(["111"]);
  // 1,500 controls take the simulated page seconds on a busy machine.
}, 30_000);

test("on a page that is another one by now, nobody is held to what they clicked on the one before", async () => {
  const sheet = (names: string[]) => `<main>${names.map((name) => `<button>${name}</button>`).join("")}</main>`;
  const page = await live(`<div id="app">${sheet(["Orders", "Clients", "Freight"])}</div>`, [DEV, MEL]);
  await page.run("click Freight", { by: MEL });
  el("app").innerHTML = sheet(["Scene 1", "Scene 2", "Step 1", "Step 2"]);
  const clicked: string[] = [];
  for (const one of el("app").querySelectorAll("button")) one.onclick = () => clicked.push(one.textContent);
  await page.run("click Scene 1", { by: DEV });
  expect((await page.run("click Step 2", { by: MEL })).ok).toBe(true);
  expect(clicked).toEqual(["Scene 1", "Step 2"]);
});

/** Clips of which one is selected, drawn anew with each click, and beside them how that one is set. */
function clips(names: string[]) {
  const light: Record<string, string> = Object.fromEntries(names.map((name) => [name, "100"]));
  const draw = (on?: string) => {
    const button = (name: string) => `<button aria-pressed="${name === on}">Select ${name}</button>`;
    el("clips").innerHTML = names.map(button).join("");
    for (const [i, one] of [...el("clips").querySelectorAll("button")].entries()) one.onclick = () => draw(names[i]);
    el("panel").innerHTML = on ? `<label>Light <input value="${light[on]}"></label>` : "";
    const field = el("panel").querySelector("input");
    if (field && on) field.oninput = () => (light[on] = field.value);
  };
  draw();
  return light;
}
for (const [name, brings, is] of [
  [
    "a cut that only opens a menu",
    () => document.body.insertAdjacentHTML("beforeend", "<div>Fade or wipe</div>"),
    "its",
  ],
  ["another clip", () => selects("waves"), "other"],
] as const)
  test(`how a clip is set is ${is === "its" ? "still" : "no longer"} its agent's once a colleague clicked ${name}`, async () => {
    const clip = (one: string) => `<button id="${one}" aria-pressed="false">Select ${one}</button>`;
    document.body.innerHTML = `<main><div>${clip("dunes")}<button id="cut">Cut 1</button>${clip("waves")}</div><aside id="panel"></aside></main>`;
    const [whose, changes] = [new Whose(), new MutationObserver(() => {})];
    changes.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const clicks = (by: object, id: string, does: () => void) => {
      const page = look();
      const all = page.all().map((el) => [el, `${page.kind(el)} "${page.label(el)}"`] as const);
      const controls = new Map(all.map(([el, name]) => [el, { name, holds: page.holds(el) }]));
      whose.clicks(by, page, el(id), controls, new Set(all.map(([, name]) => name)));
      does();
      whose.changes(changes.takeRecords(), () => false);
    };
    clicks(DEV, "dunes", () => selects("dunes"));
    await pass(160);
    clicks(MEL, name === "another clip" ? "waves" : "cut", brings);
    await pass(80);
    const light = document.querySelector("input") as HTMLInputElement;
    expect(whose.of(DEV, look(), light, { wrote: () => undefined, used: () => false })).toBe(is);
  });
/** One clip is marked as selected, and the panel is drawn for that. */
function selects(name: string) {
  for (const one of document.querySelectorAll("[aria-pressed]")) one.setAttribute("aria-pressed", `${one.id === name}`);
  el("panel").innerHTML = `<label>Light <input value="100"></label>`;
}

test("an agent goes on to its next clip though a colleague selected one since, and the list is drawn anew each time", async () => {
  const page = await live(`<div id="clips"></div><aside id="panel"></aside>`, [DEV, MEL]);
  const light = clips(["beach", "waves", "dunes"]);
  await page.run("click Select beach / set Light = 10", { by: DEV });
  await page.run("click Select dunes / set Light = 30", { by: MEL });
  const { ok } = await page.run("click Select waves / set Light = 20", { by: DEV });
  expect<object>({ ok, ...light }).toEqual({ ok: true, beach: "10", waves: "20", dunes: "30" });
});

for (const ms of [0, 70, 400])
  test(`an agent goes on from its title once that is selected again, though a clip that has no words was: shown in ${ms} ms`, async () => {
    const page = await live(
      `<div><button id="title" aria-pressed="false">Select title</button><button id="clip" aria-pressed="false">Select clip</button></div>
       <aside id="panel"></aside><button id="trim">Trim</button>`,
      [DEV, MEL],
    );
    const of = { title: ["Words", "New title"], clip: ["Light", "100"] };
    let [on, trims] = ["", 0];
    const show = () => {
      const held = of[on as keyof typeof of];
      el("panel").innerHTML = `<label>${held[0]} <input value="${held[1]}"></label>`;
      const field = phoneIn(el("panel"));
      field.oninput = () => (held[1] = field.value);
    };
    for (const id of Object.keys(of))
      el(id).onclick = () => {
        on = id;
        for (const one of Object.keys(of)) el(one).setAttribute("aria-pressed", `${one === id}`);
        setTimeout(show, ms);
      };
    el("trim").onclick = () => trims++;
    await page.run("click Select title / set Words = By the sea", { by: DEV });
    await page.run("click Select clip / set Light = 130", { by: MEL });
    const { ok } = await page.run("click Select title / click Trim", { by: DEV });
    expect<object>({ ok, trims, ...of }).toEqual({
      ...{ ok: true, trims: 1 },
      ...{ title: ["Words", "By the sea"], clip: ["Light", "130"] },
    });
  });

test("two agents each set their own clips by turns, though the list is drawn anew with each click", async () => {
  const page = await live(`<div id="clips"></div><aside id="panel"></aside>`, [DEV, MEL]);
  const light = clips(["beach", "waves", "dunes", "coast"]);
  const sets = (all: object) =>
    Object.entries(all)
      .map(([name, to]) => `click Select ${name} / set Light = ${to}`)
      .join(" / ");
  const [devs, mels] = [
    { beach: "10", waves: "20" },
    { dunes: "30", coast: "40" },
  ];
  expect(await outcome(await both(page, sets(devs), sets(mels)), light)).toEqual({ ok: true, ...devs, ...mels });
});

test("a button that came to the page later is nobody's of a list, whoever clicked there last", async () => {
  const buttons = ["Scene 1", "Scene 2", "Scene 3"].map((name) => `<button>${name}</button>`);
  const page = await live(`<main>${buttons.join("")}</main>`, [DEV, MEL]);
  await page.run("click Scene 3", { by: MEL });
  await page.run("click Scene 1", { by: DEV });
  document.body.insertAdjacentHTML("beforeend", `<button id="more">New track</button>`);
  let clicks = 0;
  el("more").onclick = () => clicks++;
  expect((await page.run("click New track", { by: MEL })).ok).toBe(true);
  expect(clicks).toBe(1);
});

test("a click that moves the playhead takes no place from what a colleague selected", async () => {
  const page = await live(
    `<label>Playhead <input id="at" value="0"></label>
     <ol><li><button>Caption 1</button></li><li><button>Caption 2</button></li><li><button>Caption 3</button></li></ol>
     <div id="clips"></div><aside id="panel"></aside>`,
    [DEV, MEL],
  );
  clips(["beach", "waves", "dunes"]);
  const at = el<HTMLInputElement>("at");
  for (const [i, one] of [...document.querySelectorAll<HTMLElement>("ol button")].entries())
    answers(one, () => (at.value = `${i * 5}`));
  await page.run("click Select beach / set Playhead = 3 / click Select waves", { by: DEV });
  await page.run("click Caption 2", { by: MEL });
  await page.run("click Caption 3", { by: MEL });
  await page.run("click Select dunes", { by: DEV });
  expect((await page.run("set Playhead = 7", { by: MEL })).ok).toBe(true);
  expect(at.value).toBe("7");
});
