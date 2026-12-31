import { expect, test } from "bun:test";
import { answers, el, live, setupLive, timed } from "./live";

setupLive();

/** What is clicked, by its id, as it is. */
function heard(...ids: string[]) {
  const clicks: string[] = [];
  for (const id of ids) answers(el(id), () => clicks.push(id));
  return clicks;
}

test("a button isn't taken for one whose name is in it: Unpublish isn't Publish, nor Following Follow", async () => {
  const page = await live(`<button id="off">Unpublish</button> <button id="ing">Following</button>
    <button id="des">Desativar conta</button> <button id="trial">Start free trial</button>
    <button id="all">Comments (3)</button>`);
  const clicks = heard("off", "ing", "des", "trial", "all");
  for (const name of ["Publish", "Follow", "Ativar", "Star"])
    expect((await page.run(`click ${name}`)).text).toContain(`“${name}”`);
  expect(clicks).toEqual([]);
  await page.run("click Comment");
  expect(clicks).toEqual(["all"]);
});

test("one called just that which is off for now is waited for, and another that holds its name isn't used for it", async () => {
  const page = await live(`<label>Name <input id="name"></label>
    <button id="publish" disabled>Publish</button> <button id="both">Publish and share</button>`);
  const clicks = heard("publish", "both");
  el("name").addEventListener("input", () => setTimeout(() => el("publish").removeAttribute("disabled"), 400));
  await page.run("set Name = Spring sale / click Publish");
  expect(clicks).toEqual(["publish"]);
});

test("what an agent's click is about to bring comes before one there that only holds its name", async () => {
  const page = await live(`<button id="draft">Save draft</button> <button id="edit">Edit</button>
    <button id="copy">Copy link</button> <div id="form"></div>`);
  const clicks = heard("draft");
  answers(
    el("edit"),
    () => {
      el("form").innerHTML = `<button id="save">Save</button>`;
      answers(el("save"), () => clicks.push("save"));
    },
    300,
  );
  // Nothing comes of this one: what holds the word is what is meant.
  await page.run("click Copy link / click Save");
  expect(clicks).toEqual(["draft"]);
  await page.run("click Edit / click Save");
  expect(clicks).toEqual(["draft", "save"]);
});

test("of a list that an agent opened, a name that two of them have is asked back, and none has it inside another", async () => {
  const page = await live(`<button id="who" role="combobox" aria-haspopup="listbox" aria-expanded="false"
    aria-label="Assignee">Nobody</button> <div id="list"></div>`);
  const picked: string[] = [];
  answers(el("who"), () => {
    el("who").setAttribute("aria-expanded", "true");
    const names = ["Mariana Costa", "Ana Souza", "Ana Lima"];
    el("list").innerHTML =
      `<div role="listbox">${names.map((name) => `<div role="option">${name}</div>`).join("")}</div>`;
    for (const one of document.querySelectorAll<HTMLElement>("[role=option]"))
      answers(one, () => {
        picked.push(one.textContent ?? "");
        el("list").innerHTML = "";
        el("who").setAttribute("aria-expanded", "false");
      });
  });
  expect((await page.run("set Assignee = Ana")).text).toContain("2 controls are named “Ana”");
  expect(picked).toEqual([]);
  await page.run("set Assignee = Ana Lima");
  expect(picked).toEqual(["Ana Lima"]);
});

test("what an agent waits for isn't there while the page says the opposite", async () => {
  const page = await live(`<p id="state">Unpublished</p>`);
  setTimeout(() => {
    el("state").textContent = "Published";
  }, 900);
  const { ms, result } = await timed(() => page.run("wait Published"));
  expect(result.ok).toBe(true);
  expect(ms).toBeGreaterThan(900);
});

test("a switch with no words of its own goes by the label the page puts beside it", async () => {
  const page = await live(`<label for="weekly">Weekly summary</label>
    <button id="weekly" role="switch" aria-checked="false"></button>
    <label for="daily">Daily summary</label> <button id="daily" role="switch" aria-checked="false"></button>`);
  for (const id of ["weekly", "daily"]) answers(el(id), () => el(id).setAttribute("aria-checked", "true"));
  const { text } = await page.run("set Weekly summary = on");
  expect(text).toContain(`switch "Weekly summary"`);
  expect(["weekly", "daily"].map((id) => el(id).getAttribute("aria-checked"))).toEqual(["true", "false"]);
});
