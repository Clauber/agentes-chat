import { expect, test } from "bun:test";
import { answers, DEV, el, live, MEL, setupLive } from "./live";

setupLive();

const PEOPLE = ["ana@example.com", "bia@example.com", "caio@example.com"];
const INVITES = PEOPLE.map((email) => `set Email = ${email} / click Send invite / click Done`).join(" / ");
/** A form that sends an invitation at each click, and says so this much later. */
const form = (button = `<button id="send">Send invite</button>`) =>
  `<label>Email <input id="email"></label> ${button} <div id="said"></div>`;
function sends(ms: number, box = `role="dialog"`) {
  const sent: string[] = [];
  const says = () => {
    el("said").innerHTML = `<div ${box}><p>It is on its way.</p><button id="done">Done</button></div>`;
    answers(el("done"), () => el("said").replaceChildren());
  };
  answers(el("send"), () => sent.push(el<HTMLInputElement>("email").value));
  answers(el("send"), says, ms);
  return sent;
}

for (const ms of [40, 700, 1_500, 3_000])
  test(`what a button brings ${ms} ms later is waited for, and nothing is sent twice`, async () => {
    const page = await live(form());
    const sent = sends(ms);
    expect(await page.run(INVITES)).toMatchObject({ ok: true });
    expect(sent).toEqual(PEOPLE);
  });

test("a button that the site is known by is pressed once too", async () => {
  const page = await live(form(`<button id="send" aria-haspopup="dialog">Send invite</button>`));
  page.kept["map:http://localhost:3000"] = { 'button "Send invite"': { opens: ['button "Done"'], at: Date.now() } };
  const sent = sends(1_500);
  await page.run("read");
  expect(await page.run(INVITES)).toMatchObject({ ok: true });
  expect(sent).toEqual(PEOPLE);
});

for (const href of ["#", ""])
  test(`a link to “${href}” does something and shows nothing by itself`, async () => {
    const page = await live(form(`<a href="${href}" role="button" id="send">Send invite</a>`));
    const sent = sends(700, "");
    await page.run(INVITES);
    await page.run("click Done");
    expect(sent).toEqual(PEOPLE);
  });

test("what a person closed isn't had back by doing the thing once more", async () => {
  const page = await live(`<button id="send">Publish</button><div id="said"></div>`);
  let published = 0;
  answers(el("send"), () => {
    published++;
    el("said").innerHTML = `<div role="dialog"><p>It is live.</p><button>Close</button></div>`;
  });
  await page.run("click Publish");
  el("said").replaceChildren();
  const answer = await page.run("click Close");
  expect(answer.ok).toBe(false);
  expect(answer.text).toContain("it came with a click on “Publish”");
  expect(published).toBe(1);
});

test("what says that it was sent isn't had back by sending it again, once a colleague's click closed that", async () => {
  const page = await live(`<main id="main">${form()} <button>Filters</button></main>`, [DEV, MEL]);
  const sent = sends(40, `class="box"`);
  answers(el("main"), () => el("said").replaceChildren());
  for (let n = 1; n < 3; n++) {
    await page.run("click Send invite");
    await page.run("click Filters", { by: MEL });
    expect(el("said").children).toHaveLength(0);
    expect(await page.run("click Done")).toMatchObject({ ok: false });
    expect(sent).toHaveLength(n);
  }
});

test("a menu is opened once more for what it holds, and not closed while it still draws that", async () => {
  const page = await live(`<button id="more">More</button><div id="menu"></div>`);
  const item = (name: string) => `<button role="menuitem">${name}</button>`;
  const done: string[] = [];
  let late = 0;
  answers(el("menu"), () => {
    done.push(document.activeElement?.textContent ?? "");
    el("menu").replaceChildren();
  });
  answers(el("more"), () => {
    if (el("menu").firstElementChild) return el("menu").replaceChildren();
    el("menu").innerHTML = `<div role="menu">${item("Rename")}</div>`;
    setTimeout(() => el("menu").firstElementChild?.insertAdjacentHTML("beforeend", item("Duplicate")), late);
  });
  expect(await page.run("click More / click Duplicate / click Duplicate")).toMatchObject({ ok: true });
  late = 700;
  expect(await page.run("click More / click Duplicate")).toMatchObject({ ok: true });
  expect(done).toEqual(["Duplicate", "Duplicate", "Duplicate"]);
});
