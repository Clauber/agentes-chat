import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

const INDEX = readFileSync(join(import.meta.dir, "../index.html"), "utf8");

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** The theme and the dark one's tone that index.html puts on the page before anything shows, from what this browser kept. */
function firstPaint() {
  const doc = new DOMParser().parseFromString(INDEX, "text/html");
  const globals = {
    window: {},
    document: doc,
    location: { href: "https://app.agentes.chat/", reload: () => {} },
    navigator: { languages: ["pt-BR"], language: "pt-BR" },
    localStorage,
    sessionStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
  };
  for (const script of doc.querySelectorAll("script:not([src])"))
    new Function(...Object.keys(globals), script.textContent ?? "")(...Object.values(globals));
  return onPage(doc);
}
const onPage = ({ documentElement: { dataset } }: Document) => ({ theme: dataset.theme, tone: dataset.dark });

async function openAppearance() {
  await renderApp(`/org/${ORG_ID}/settings/appearance`, { api: createFakeApi(seedState()) });
  await settle(8);
}
const choices = (setting: string) =>
  within(screen().getByRole("radiogroup", { name: setting })).getAllByRole("radio") as HTMLButtonElement[];
const picked = (setting: string) =>
  choices(setting)
    .filter((c) => c.getAttribute("aria-checked") === "true")
    .map((c) => c.textContent);
const pick = async (setting: string, name: string) => {
  const choice = choices(setting).find((c) => c.textContent === name);
  if (!choice) throw new Error(`${setting} has no ${name}`);
  await act(async () => fireEvent.click(choice));
  await settle(2);
};

test("a tone picked for the dark theme shows at once and from the first paint of the next visit", async () => {
  await openAppearance();
  await pick("Tema", "Escuro");
  expect({ picked: picked("Cor do tema escuro"), now: onPage(document) }).toEqual({
    picked: ["Grafite escuro"],
    now: { theme: "dark", tone: undefined },
  });
  for (const [name, tone] of [
    ["Preto", "black"],
    ["Grafite", "graphite"],
    ["Grafite escuro", undefined],
  ] as const) {
    await pick("Cor do tema escuro", name);
    expect({ name, now: onPage(document), next: firstPaint() }).toEqual({
      name,
      now: { theme: "dark", tone },
      next: { theme: "dark", tone },
    });
    // The app opened again keeps it.
    cleanup();
    await openAppearance();
    expect({ picked: picked("Cor do tema escuro"), now: onPage(document) }).toEqual({
      picked: [name],
      now: { theme: "dark", tone },
    });
  }
});

test("in the light theme the tone picked stays in sight, and can't be changed", async () => {
  await openAppearance();
  await pick("Tema", "Escuro");
  await pick("Cor do tema escuro", "Preto");
  await pick("Tema", "Claro");
  expect(picked("Cor do tema escuro")).toEqual(["Preto"]);
  expect(choices("Cor do tema escuro").every((c) => c.disabled)).toBe(true);
  // The system's may turn dark at any time.
  await pick("Tema", "Do sistema");
  expect(choices("Cor do tema escuro").some((c) => c.disabled)).toBe(false);
});
