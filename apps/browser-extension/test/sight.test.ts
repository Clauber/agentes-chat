import { expect, test } from "bun:test";
import { firstSight, sight } from "../src/sight";
import { pass, setupLive } from "./live";

setupLive();

/** The app's Devices, with its menu before it. A row is 20 high and the window has room for 44 of them. */
const devices = (more = "") => `
  <nav><a href="/org/1/c/1">sales</a> <a href="/org/1/drive" aria-label="Drive"></a></nav>
  <main>
    <h1>Devices</h1>
    <p>Ana's laptop, connected</p>
    <label for="help">Help when the others are busy</label>
    <button role="switch" id="help" aria-checked="true"></button>
    <button role="switch" aria-checked="false" aria-label="Dev"></button>
    <label for="name">Name</label><input id="name" value="My browser">
    <button>Rename</button>
    <button disabled>Connect</button>
    ${more}
  </main>`;
/** Shows no more than this of an element, as a part that scrolls does. */
function showsOnly(id: string, height: number) {
  const el = document.getElementById(id) as HTMLElement;
  const whole = el.getBoundingClientRect();
  el.getBoundingClientRect = () => new DOMRect(whole.left, whole.top, whole.width, height);
}

test("a page of the app is told by its words, how things are set in it, and the menu, in that order", () => {
  document.body.innerHTML = devices();
  expect(sight(6_000)).toBe(
    [
      ...["Devices", "Ana's laptop, connected", "Help when the others are busy", "Name", "Rename", "Connect"],
      "How things are set there (a switch or a box that doesn't say checked is off):",
      ...['switch "Help when the others are busy" checked', 'switch "Dev"', 'text "Name" = "My browser"'],
      `button "Connect" (can't be used now)`,
      ...["The app's menu:", "sales", 'link "Drive"'],
    ].join("\n"),
  );
});

test("what is private, hidden or out of sight in a page of the app is never told", () => {
  document.body.innerHTML = devices(`
    <div data-private><p>Your code</p><pre>acbp_code</pre><input aria-label="Code" value="acbp_code"></div>
    <input type="password" aria-label="Password" value="open sesame">
    <p hidden>Not there yet</p>
    <div style="overflow: auto" id="list">${"<p>One more</p>".repeat(8)}<p>The last one</p></div>
    <p id="spoken">Press Space to pick it up</p>
    ${"<p>Row</p>".repeat(44)}<p>Far below</p>`);
  showsOnly("list", 60);
  showsOnly("spoken", 1);
  const told = sight(6_000);
  for (const words of [
    "acbp_code",
    "Your code",
    "open sesame",
    "Not there yet",
    "The last one",
    "Press Space",
    "Far below",
  ])
    expect(told).not.toContain(words);
  expect(told).toContain("One more");
});

test("a link of the menu whose name is folded away is still told by it", () => {
  document.body.innerHTML = devices().replace("sales", `<span id="folded">sales</span>`);
  showsOnly("folded", 0);
  expect(sight(6_000)).toContain(`The app's menu:\nlink "sales"`);
});

test("a dialog over a page of the app is told first, and what it covers not at all", () => {
  document.body.innerHTML = `<div aria-hidden="true">${devices()}</div>
    <div role="dialog" aria-label="Connect a device"><h2>Connect a device</h2><p>Choose what to connect</p></div>`;
  expect(sight(6_000)).toBe("Connect a device\nChoose what to connect");
});

test("a page of the app with more in sight than fits still says the thread beside it and how things are set", () => {
  const long = (words: string) => `<p>${`${words} `.repeat(400)}</p>`;
  document.body.innerHTML = `${devices(long("A long message."))}<aside>${long("An answer in the thread.")}</aside>`;
  const told = sight(2_000);
  expect(told.length).toBeLessThanOrEqual(2_000);
  const [main = "", beside = ""] = told.split("\nBeside that:\n");
  expect(main).toStartWith("Devices\nAna's laptop");
  expect(main.length).toBeGreaterThan(600);
  expect(beside).toStartWith("An answer in the thread.");
  expect(beside.length).toBeGreaterThan(600);
  for (const words of [`switch "Help when the others are busy" checked`, "The app's menu:\nsales"])
    expect(told).toContain(words);
});

test("a thread over the whole page of the app is what is in sight, and not beside anything", () => {
  document.body.innerHTML = `<div inert>${devices()}</div><aside><p>An answer in the thread</p></aside>`;
  expect(sight(6_000)).toBe("An answer in the thread");
});

test("a page of the app that is still drawing answers as soon as it is done, and one that never is in two seconds", async () => {
  const answered: string[] = [];
  const ask = () => void firstSight(6_000).then((words) => answered.push(words));
  ask();
  await pass(300);
  // Its frame is there, and what goes in it on its way.
  document.body.innerHTML = `<main><h1>Devices</h1><div role="status" aria-busy="true"></div></main>`;
  await pass(300);
  expect(answered).toEqual([]);
  // Another page of theirs, kept behind this one, may be loading for good.
  document.body.innerHTML = `${devices()}<main hidden aria-busy="true"></main>`;
  await pass(200);
  expect(answered).toEqual([sight(6_000)]);
  document.body.innerHTML = `<main aria-busy="true"><h1>Sales</h1></main>`;
  ask();
  await pass(2_400);
  expect(answered.at(-1)).toBe("Sales");
});
