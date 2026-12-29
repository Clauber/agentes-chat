import { expect, test } from "bun:test";
import { answers, el, live, pass, setupLive } from "./live";

setupLive();

const radio = (name: string, id: string, label: string) =>
  `<label><input type="radio" name="${name}" id="${id}"> ${label}</label>`;

test("no agent gets into a page of the app itself, at whichever address it is", async () => {
  const app = await Bun.file(new URL("../../web/index.html", import.meta.url)).text();
  await expect(live(app)).rejects.toThrow("agentes.chat itself");
});

test("a choice among buttons that opens access waits for the person as the same choice in a list does", async () => {
  const page = await live(`
    <label>Visibility <select id="list"><option>Private</option><option>Public</option></select></label>
    <fieldset><legend>Who can access</legend>
      ${radio("who", "me", "Only me")} ${radio("who", "all", "Everyone")}</fieldset>
    <div role="group" aria-label="Role">
      <button aria-pressed="true">Viewer</button><button aria-pressed="false" id="admin">Admin</button></div>
    <div><h3>Default role</h3><button>Member</button><button id="owner">Owner</button></div>
    <div role="group" aria-label="Sound">
      <button aria-pressed="false" id="kit">808</button><button aria-pressed="true">Rock</button></div>`);
  const pressed: string[] = [];
  for (const id of ["admin", "owner", "kit"]) answers(el(id), () => pressed.push(id));
  const asks = async (script: string) => (await page.run(script)).hold?.risk;

  expect(await asks("set Visibility = Public")).toBe("disclosure");
  expect(await asks("set Who can access = Everyone")).toBe("disclosure");
  expect(await asks("click Everyone")).toBe("disclosure");
  expect(await asks("set Role = Admin")).toBe("access");
  expect(await asks("set Admin @ Role = on")).toBe("access");
  expect(await asks("set Default role = Owner")).toBe("access");
  expect(el<HTMLInputElement>("all").checked).toBe(false);
  expect(pressed).toEqual([]);

  expect(await asks("set Who can access = Only me / set Sound = 808")).toBeUndefined();
  expect(el<HTMLInputElement>("me").checked).toBe(true);
  expect(pressed).toEqual(["kit"]);
});

test("a role chosen in a list or a menu with one click after another waits for the person too", async () => {
  for (const [list, one] of [
    ["listbox", "option"],
    ["menu", "menuitemradio"],
  ]) {
    const page = await live(`<h1>Members</h1>
      <button id="role" aria-label="Role" aria-haspopup="${list}" aria-expanded="false">Member</button> <div id="list"></div>`);
    let chosen = 0;
    answers(el("role"), () => {
      el("role").setAttribute("aria-expanded", "true");
      el("list").innerHTML =
        `<div role="${list}"><div role="${one}" aria-checked="true">Member</div><div role="${one}" id="admin">Admin</div></div>`;
      answers(el("admin"), () => chosen++);
    });
    expect((await page.run("click Role / click Admin")).hold).toMatchObject({ risk: "access", target: "Admin" });
    expect(chosen).toBe(0);
  }
});

test("a choice among buttons that a person approved is made", async () => {
  const page = await live(`
    <fieldset><legend>Who can access</legend>
      ${radio("who", "me", "Only me")} ${radio("who", "all", "Everyone")}</fieldset>
    <div><h3>Default role</h3><button>Member</button><button id="owner">Owner</button></div>`);
  let owners = 0;
  answers(el("owner"), () => owners++);
  for (const [script, said] of [
    ["set Who can access = Everyone", "Set “Who can access” to Everyone."],
    ["set Default role = Owner", "Set “Default role” to Owner."],
  ] as const) {
    const { hold } = await page.run(script);
    const done = await page.run("", { goesOn: hold?.id });
    expect(done.text).toContain(said);
  }
  expect(el<HTMLInputElement>("all").checked).toBe(true);
  expect(owners).toBe(1);
});

test("a click that leads to a site kept from the extension asks, however long that site's address is", async () => {
  const page = await live(`<a href="https://login.example.net/start?request=${"a".repeat(3_000)}#top">Sign in</a>`);
  chrome.permissions.contains = (async () => false) as never;
  const { hold } = await page.run("click Sign in");
  expect(hold).toMatchObject({ target: "Sign in", link: "https://login.example.net/start" });
});

test("what is let go over a point of the page is weighed by the control there", async () => {
  const page = await live(`<div id="card">Invoice 3</div><button id="bin">Delete permanently</button>`);
  const heard: string[] = [];
  for (const type of ["mouseup", "click"]) el("bin").addEventListener(type, () => heard.push(type));
  const { top, height } = el("bin").getBoundingClientRect();
  const { hold } = await page.run(`screenshot / drag Invoice 3 to 150,${top + height / 2}`);
  expect(hold?.risk).toBe("destruction");
  expect(heard).toEqual([]);
});

test("a cell of a drawing is let go on nothing that a person decides about", async () => {
  const [wide, high] = [300, 80];
  const page = await live(`
    <canvas aria-label="Piano roll"><i></i><i></i><i></i></canvas><button id="bin">Delete permanently</button>`);
  const data = new Uint8ClampedArray(4 * wide * high).fill(255);
  for (let i = 0; i < wide * high; i++) if (!(i % 30) || !(Math.floor(i / wide) % 20)) data.set([200, 200, 200], 4 * i);
  const pen = { fillRect() {}, drawImage() {}, getImageData: () => ({ data, width: wide, height: high }) };
  HTMLCanvasElement.prototype.getContext = (() => pen) as never;
  const heard: string[] = [];
  el("bin").addEventListener("mouseup", () => heard.push("let go"));
  const answer = await page.run("drag 3,2 @ Piano roll to Delete permanently");
  expect(answer.text).toContain("Ask the person");
  expect(heard).toEqual([]);
});

test("the page says that it leaves for another as an agent clicks, and never where its person takes it", async () => {
  const navigation = new EventTarget();
  Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
  Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: true } });
  const leaves = (userInitiated = false) =>
    navigation.dispatchEvent(
      Object.assign(new Event("navigate"), {
        userInitiated,
        destination: { sameDocument: false },
        downloadRequest: null,
      }),
    );
  try {
    const page = await live(`<button id="docs">Docs</button> <button id="more">More</button>`);
    const said: unknown[] = [];
    chrome.runtime.sendMessage = (async (message: unknown) => void said.push(message)) as never;
    // Its person's hand was on the page a moment ago.
    answers(el("docs"), () => leaves());
    await page.run("click Docs");
    expect(said).toEqual([{ type: "goes" }]);
    answers(el("more"), () => leaves(true));
    await page.run("click More");
    await pass(1_000);
    leaves();
    expect(said).toHaveLength(1);
  } finally {
    Reflect.deleteProperty(window, "navigation");
    Reflect.deleteProperty(navigator, "userActivation");
  }
});

test("a checkbox that a page draws itself, with the browser's own unseen over it, is there to use", async () => {
  const task = (id: string, name: string, style = "") =>
    `<li><span style="${style}"><input type="checkbox" id="${id}" style="opacity: 0"></span> <b>${name}</b></li>`;
  const page = await live(`<ul>${task("rent", "Pay the rent")} ${task("bread", "Buy bread")}
    ${task("trap", "Leave this alone", "display: none")}</ul>`);
  const { text } = await page.run("set checkbox @ Buy bread = on");
  expect(text).toContain('checkbox "checkbox" by "Buy bread" checked');
  expect(text.match(/checkbox "checkbox"/g)).toHaveLength(2);
  expect(["rent", "bread", "trap"].map((id) => el<HTMLInputElement>(id).checked)).toEqual([false, true, false]);
});

test("of two that hold the words of a place, the one called just that is meant", async () => {
  const card = (id: string, name: string) =>
    `<div><p>${name}</p><p>$ 9.00</p><button id="${id}">Add to cart</button></div>`;
  const page = await live(`<main>${card("marine", "Marine Blue T-shirt")} ${card("blue", "Blue T-Shirt")}
    ${card("black", "Black T-shirt")}</main>`);
  const added: string[] = [];
  for (const id of ["marine", "blue", "black"]) answers(el(id), () => added.push(id));
  await page.run("click Add to cart @ Blue T-Shirt / click Add to cart @ Marine Blue");
  expect(added).toEqual(["blue", "marine"]);
  const { text } = await page.run("click Add to cart @ T-shirt");
  expect(text).toContain("3 controls are named “Add to cart”");
});
