import { expect, test } from "bun:test";
import { answers, el, live, pass, setupLive } from "./live";

setupLive();

type Item = { name: string; more: string };
const invoice = (n: number): Item => ({ name: `Invoice ${n}`, more: `$${n}0` });
const invoices = (count: number) => Array.from({ length: count }, (_, i) => invoice(i + 1));

/** A list that keeps its rows and writes others in them once one comes or goes, as many a page does. */
function list(at: string, first: Item[], button = "<button>Delete</button>") {
  let items = first;
  const deleted: string[] = [];
  const draw = () => {
    const on = el(at);
    while (on.children.length > items.length) on.lastElementChild?.remove();
    for (const [i, { name, more }] of items.entries()) {
      let row = on.children[i];
      if (!row) {
        row = on.appendChild(document.createElement("li"));
        row.innerHTML = `<b></b> <span></span> ${button}`;
        row.querySelector("button")?.addEventListener("click", () => {
          deleted.push(items[i]?.name ?? "");
          items = items.toSpliced(i, 1);
          draw();
        });
      }
      for (const [tag, words] of [["b", name] as const, ["span", more] as const]) {
        const part = row.querySelector(tag);
        if (part && part.textContent !== words) part.textContent = words;
      }
    }
  };
  draw();
  return {
    deleted,
    now(next: (items: Item[]) => Item[]) {
      items = next(items);
      draw();
    },
  };
}
/** The handles a reading gives the controls of this name, in the order they stand. */
const handles = (text: string, name = "Delete") =>
  text.split("\n").flatMap((line) => (line.includes(`"${name}"`) ? [/^e\d+/.exec(line)?.[0] ?? ""] : []));

test("an approval is for the row that the person was asked about", async () => {
  const page = await live(`<ul id="list"></ul>`);
  const rows = list("list", invoices(4));
  const ask = "risk destruction Deletes it for good / click Delete @ Invoice 3";
  const asked = await page.run(ask);
  expect(asked.hold).toMatchObject({ risk: "destruction", target: "Delete", beside: "Invoice 3 $30" });

  rows.now((all) => all.slice(1));
  const answer = await page.run("", { goesOn: asked.hold?.id });
  expect(rows.deleted).toEqual([]);
  expect(answer.ok).toBe(false);
  expect(answer.text).toContain("Invoice 4 $40");

  const again = await page.run(ask);
  expect(again.hold?.beside).toBe("Invoice 3 $30");
  await page.run("", { goesOn: again.hold?.id });
  expect(rows.deleted).toEqual(["Invoice 3"]);
});

test("an approval asks again once its row says something else, and not for what changes in others", async () => {
  const page = await live(`<ul id="list"></ul>`);
  const rows = list("list", invoices(4));
  const ask = "risk destruction Deletes it for good / click Delete @ Invoice 3";
  const says = (name: string, more: string) =>
    rows.now((all) => all.map((one) => (one.name === name ? { name, more } : one)));

  const first = await page.run(ask);
  says("Invoice 3", "$3,000");
  await page.run("", { goesOn: first.hold?.id });
  expect(rows.deleted).toEqual([]);

  const second = await page.run(ask);
  says("Invoice 1", "$11");
  await page.run("", { goesOn: second.hold?.id });
  expect(rows.deleted).toEqual(["Invoice 3"]);
});

test("how long ago something was is no change of its row, and how long it is for is one", async () => {
  const removedAs = async (time: string, says: string) => {
    const page = await live(`<ul>
      <li>Chrome ${time} <button>Remove</button></li>
      <li>Safari ${time} <button id="safari">Remove</button></li></ul>`);
    let removed = 0;
    answers(el("safari"), () => removed++);
    const { hold } = await page.run("risk access Signs it out / click Remove @ Safari");
    for (const one of document.querySelectorAll("time,i")) one.textContent = says;
    await page.run("", { goesOn: hold?.id });
    return removed === 1;
  };
  expect(await removedAs(`<time datetime="2026-12-01T10:00">2 min ago</time>`, "5 min ago")).toBe(true);
  expect(await removedAs("<i>59 minutes ago</i>", "about an hour ago")).toBe(true);
  expect(await removedAs("<i>agora mesmo</i>", "há 3 minutos")).toBe(true);
  expect(await removedAs("<i>3 days</i>", "30 days")).toBe(false);
});

for (const [button, how] of [
  ["<button>Delete</button>", "in words"],
  [`<button aria-label="Delete"><svg></svg></button>`, "with an icon"],
] as const)
  test(`a record that is gone is never the one that stands in its row now: a button ${how}`, async () => {
    const page = await live(`<ul id="list"></ul>`);
    const rows = list("list", invoices(5), button);
    await page.run("read");
    await page.run("click Delete @ Invoice 1 / click Delete @ Invoice 2 / click Delete @ Invoice 2");
    expect(rows.deleted).toEqual(["Invoice 1", "Invoice 2"]);
    // Somebody else deletes the one it is to delete, and then all but one.
    rows.now((all) => all.filter(({ name }) => name !== "Invoice 3"));
    expect((await page.run("click Delete @ Invoice 3")).ok).toBe(false);
    rows.now((all) => all.slice(0, 1));
    expect((await page.run("click Delete @ Invoice 5")).ok).toBe(false);
    expect(rows.deleted).toHaveLength(2);
  });

test("the only button of its name is used where the words given for it are: in its row, over it or beside it", async () => {
  const page = await live(`<p role="status">Ana Souza was removed</p>
    <div><b>Bia Lima</b> <button id="remove">Remove</button></div>
    <section><h2>Pending invitations</h2><ul><li>caio@example.com <button id="again">Resend</button></li></ul></section>`);
  const clicks: string[] = [];
  for (const id of ["remove", "again"]) answers(el(id), () => clicks.push(id));
  for (const gone of ["Remove @ Ana Souza", "Resend @ dora@example.com"])
    expect((await page.run(`click ${gone}`)).ok).toBe(false);
  expect(clicks).toEqual([]);
  await page.run("click Remove @ Bia Lima / click Resend @ Pending invitations / click Resend @ caio@example.com");
  expect(clicks).toEqual(["remove", "again", "again"]);
});

test("a row that its agent opened to write in is still the one it named, though it doesn't say the name now", async () => {
  const page = await live(`<ul><li id="ana"><b>Ana Souza</b> <button id="edit">Edit</button></li>
    <li><b>Bia Lima</b> <button>Edit</button></li></ul>`);
  let saved = "";
  answers(el("edit"), () => {
    el("ana").innerHTML = `<label>Phone <input id="phone"></label> <button id="save">Save</button>`;
    answers(el("save"), () => {
      saved = el<HTMLInputElement>("phone").value;
    });
  });
  await page.run("click Edit @ Ana Souza / set Phone @ Ana Souza = 555 0100 / click Save @ Ana Souza");
  expect(saved).toBe("555 0100");
});

test("a long article is read a few times for all of its links, and not once for each", async () => {
  const more = (i: number) => `See <a href="/a${i}">term ${i}</a> and <a href="/b${i}">rule ${i}</a>.`;
  const page = await live(`<article>${Array.from({ length: 40 }, (_, i) => `<p>${more(i)}</p>`).join("")}</article>`);
  const walker = document.createTreeWalker.bind(document);
  let read = 0;
  document.createTreeWalker = (...how) => {
    const texts = walker(...how);
    const next = texts.nextNode.bind(texts);
    texts.nextNode = () => {
      read++;
      return next();
    };
    return texts;
  };
  try {
    await page.run("read");
  } finally {
    Reflect.deleteProperty(document, "createTreeWalker");
  }
  // It has 200 pieces of text.
  expect(read).toBeLessThan(2_000);
});

test("a person is told what a menu that came from a row is about, and what stands by a button alone", async () => {
  const page = await live(`
    <ul><li><b>Invoice 1</b> <button aria-haspopup="menu" id="one">More</button></li>
      <li><b>Invoice 2</b> <button aria-haspopup="menu" id="two">More</button></li></ul>
    <div role="menu" id="menu" hidden><button role="menuitem">Delete</button></div>
    <section><h2>Workspace</h2><p>All of it goes.</p><div><button>Close account</button></div></section>`);
  for (const id of ["one", "two"]) el(id).addEventListener("click", () => el("menu").removeAttribute("hidden"));
  const { hold } = await page.run("click More @ Invoice 2 / risk destruction Deletes it / click Delete");
  expect(hold?.target).toBe("Delete");
  expect(hold?.beside).toContain("Invoice 2");
  el("menu").hidden = true;
  const alone = await page.run("risk destruction Ends it / click Close account");
  expect(alone.hold?.beside).toBe("Workspace All of it goes.");
});

for (const [count, why] of [
  [4, "with few others of its name"],
  [9, "with many others of its name"],
] as const)
  test(`a handle is of the row it was read in, ${why}`, async () => {
    const page = await live(`<ul id="list"></ul>`);
    const rows = list("list", invoices(count));
    const [, , third] = handles((await page.run("read")).text);
    rows.now((all) => all.slice(1));
    const answer = await page.run(`click ${third}`);
    expect(rows.deleted).toEqual([]);
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("Invoice 4 $40");
    // Shown the page again, its agent knows what stands there now.
    const [, , now] = handles((await page.run("read")).text);
    await page.run(`click ${now}`);
    expect(rows.deleted).toEqual(["Invoice 4"]);
  });

test("a handle that says which one is meant, or where something goes, is of its row too", async () => {
  const page = await live(`<ul id="list"></ul><div id="card">Card</div>`);
  const rows = list("list", invoices(9));
  const [, , third] = handles((await page.run("read")).text);
  rows.now((all) => all.slice(1));
  for (const script of [`click Delete @ ${third}`, `drag Card to ${third}`]) {
    const answer = await page.run(script);
    expect(answer.text).toContain("Invoice 4 $40");
  }
  expect(rows.deleted).toEqual([]);
});

test("a handle stays good for a row in which a number or a state changed", async () => {
  const people = ["Ana Souza", "Bia Lima", "Caio Reis"].map((name, i) => ({ name, more: `${i + 2} messages` }));
  const page = await live(`<ul id="list"></ul>`);
  const rows = list("list", people);
  const [, second] = handles((await page.run("read")).text);
  rows.now((all) => all.map((one) => ({ ...one, more: one.name === "Bia Lima" ? "Offline" : "8 messages" })));
  const answer = await page.run(`click ${second}`);
  expect(answer.text).toContain("Clicked “Delete”");
  expect(rows.deleted).toEqual(["Bia Lima"]);
});

test("the next page of a list has other rows, though somebody is on both", async () => {
  const mail = (all: string[]) =>
    all.map((one) => ({ name: one.split(": ")[0] ?? "", more: one.split(": ")[1] ?? "" }));
  const page = await live(`<ul id="list"></ul>`);
  const rows = list("list", mail(["Ana: Contract", "Bia: Lunch", "Caio: Rent", "Davi: Trip"]));
  const [, second] = handles((await page.run("read")).text);
  rows.now(() => mail(["Edu: Bill", "Bia: Payroll", "Fay: Party", "Gil: Keys"]));
  await page.run(`click ${second}`);
  expect(rows.deleted).toEqual([]);
});

test("what an agent named is still what it uses, though the list moved while its cursor was on its way", async () => {
  const page = await live(`<ul id="list"></ul>`);
  const rows = list("list", invoices(4));
  const work = page.run("click Delete @ Invoice 3");
  await pass(30);
  rows.now((all) => all.slice(1));
  await work;
  expect(rows.deleted).toEqual(["Invoice 3"]);
});
