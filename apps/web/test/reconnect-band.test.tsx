import { afterEach, expect, jest, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { type ConnectionStatus, RECONNECT_QUIET_MS, reconnectCause, useReconnectCause } from "@agenteschat/client";
import type { ptBR } from "@agenteschat/i18n";
import { loadStrings } from "@agenteschat/i18n/load";
import { LOCALE_CODES } from "@agenteschat/i18n/locale";
import { contrastRatio } from "@agenteschat/ui";
import { applyStyles, box, drawn, px, seen, styleOf } from "@agenteschat/ui/testing";
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { appCss } from "./app-css";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen } from "./render";

afterEach(() => {
  cleanup();
  jest.useRealTimers();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const band = () => document.querySelector(".reconnect-band");
/** `applyStyles` with the motion too, which happy-dom keeps none of: in custom properties, `--animation-name` the one
 *  that plays, which is what `leaveAnimated` asks the page. */
function applyMoving(css: string) {
  const unstyle = applyStyles(
    css
      .replaceAll("(prefers-reduced-motion: no-preference)", "(min-width: 1px)")
      .replace(/(?<![-\w])animation(-name)?:/g, "--animation$1:"),
  );
  const real = window.getComputedStyle;
  const read: typeof real = (el, pseudo) => {
    const style = real.call(window, el, pseudo);
    return new Proxy(style, {
      get(_, key) {
        const value =
          key === "animationName" ? style.getPropertyValue("--animation-name") : Reflect.get(style, key, style);
        return typeof value === "function" ? value.bind(style) : value;
      },
    });
  };
  window.getComputedStyle = globalThis.getComputedStyle = read;
  return () => {
    window.getComputedStyle = globalThis.getComputedStyle = real;
    unstyle();
  };
}
/** The app with its live connection down for two minutes. */
async function down(path: string) {
  const app = await renderApp(path, { api: createFakeApi(seedState()) });
  await act(async () => app.sockets.last().open());
  jest.useFakeTimers();
  await act(async () => app.sockets.last().drop());
  await wait(120_000);
  await act(async () => {});
  return app;
}

test("a dropped connection shows nothing for two minutes, then the band with its cause and one way out; it leaves on reconnect", async () => {
  const api = createFakeApi(seedState());
  const { sockets } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await act(async () => sockets.last().open());
  jest.useFakeTimers();
  await act(async () => sockets.last().drop());
  await wait(119_000);
  expect(band()).toBeNull();
  // The app's own screen stays: no offline page for a socket drop.
  expect(document.querySelector(".channel__messages")).not.toBeNull();
  await wait(1_000);
  await act(async () => {});
  expect(band()?.textContent).toContain("Reconectando… Servidor sem resposta");
  expect(screen().getByRole("button", { name: "Tentar agora" })).not.toBeNull();
  expect(band()?.querySelectorAll("button")).toHaveLength(1);

  // No internet on this device: said as such, read again while it shows.
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await wait(15_000);
  await act(async () => {});
  expect(band()?.textContent).toContain("Reconectando… Sem internet");

  // Back: gone by itself.
  await act(async () => sockets.last().open());
  expect(band()).toBeNull();
});

test.each([390, 1280])("%i wide: the page and every sheet start under it", async (width) => {
  const unstyle = applyStyles(await appCss("components/members/members.css"), { width });
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight") as PropertyDescriptor;
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { ...height, get: () => 60 });
  const sheet = document.createElement("aside");
  sheet.className = "members-sheet";
  document.body.append(sheet);
  const shellTop = () => px(styleOf(document.querySelector(".shell") as Element, "padding-top") || "0");
  const sheetTop = () => px(styleOf(sheet, "top"));
  try {
    const { sockets } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(seedState()) });
    await act(async () => sockets.last().open());
    const free = sheetTop();
    jest.useFakeTimers();
    await act(async () => sockets.last().drop());
    await wait(120_000);
    await act(async () => {});
    expect(shellTop()).toBe(60);
    expect(sheetTop()).toBe(60);

    // The desktop app's title bar has the room already.
    document.documentElement.dataset.desktop = "windows";
    expect(shellTop()).toBe(0);
    delete document.documentElement.dataset.desktop;

    await act(async () => sockets.last().open());
    expect(shellTop()).toBe(0);
    expect(sheetTop()).toBe(free);
  } finally {
    delete document.documentElement.dataset.desktop;
    sheet.remove();
    Object.defineProperty(HTMLElement.prototype, "clientHeight", height);
    unstyle();
  }
});

test.each([
  [1280, "light"],
  [1280, "dark"],
  [390, "light"],
  [390, "dark"],
])(
  "%i wide, %s: one soft amber strip from edge to edge, its words readable and as far from its top as from its foot",
  async (width, theme) => {
    const unstyle = applyStyles(await appCss(), { width });
    const { theme: before } = document.documentElement.dataset;
    try {
      // On every page alike: a conversation's ground is no exception.
      for (const path of [`/org/${ORG_ID}/c/${ENG_ID}`, `/org/${ORG_ID}/members`]) {
        await down(path);
        document.documentElement.dataset.theme = theme;
        const strip = band() as HTMLElement;
        const said = (property: string) => styleOf(strip, property);
        const token = (name: string) => styleOf(document.documentElement, name);
        expect(said("position")).toBe("fixed");
        expect(said("inset")).toBe("0 0 auto");
        expect(said("width")).toBe("");
        expect(said("background-color") || said("background")).toBe(token("--warn-soft"));
        expect(`${said("border-radius")}${said("box-shadow")}`.replace(/none|0px|0/g, "")).toBe("");
        expect(said("justify-content")).toBe("center");
        // A wide window's strip also holds a tablet's status bar, over its own room.
        const top = px(said("padding-top").replace(/env\([^)]*\)/, "0px"));
        expect(top).toBeGreaterThan(0);
        expect(px(said("padding-bottom"))).toBe(top);
        const out = strip.querySelector("button") as HTMLElement;
        for (const el of [strip, out])
          expect(contrastRatio(styleOf(el, "color"), token("--warn-soft"))).toBeGreaterThanOrEqual(4.5);
        cleanup();
        jest.useRealTimers();
      }
    } finally {
      document.documentElement.dataset.theme = before;
      unstyle();
    }
  },
);

test("a phone's notch stays out of the band's room, whose headers clear it by themselves; a tablet's status bar is in it", async () => {
  const css = await appCss();
  let unstyle = applyStyles(css, { width: 390 });
  try {
    await down(`/org/${ORG_ID}/c/${ENG_ID}`);
    // The room is the band's `clientHeight`, which holds its padding.
    const inset = () => styleOf(band() as Element, "padding-top").includes("safe-area-inset-top");
    expect(inset()).toBe(false);
    unstyle();
    unstyle = applyStyles(css, { width: 1024 });
    expect(inset()).toBe(true);
  } finally {
    unstyle();
  }
});

test.each(["mac", "windows", "linux"])(
  "the %s app: the whole title bar takes the colour, over everything, and is dragged and pressed as ever",
  async (platform) => {
    const w = window as { __agentesDesktop?: unknown; __TAURI_INTERNALS__?: unknown };
    w.__agentesDesktop = { version: "1.4.0", platform };
    w.__TAURI_INTERNALS__ = { invoke: async () => null };
    const root = document.documentElement;
    root.dataset.desktop = platform;
    const unstyle = applyMoving(await appCss("desktop.css"));
    try {
      const { sockets } = await down(`/org/${ORG_ID}/c/${ENG_ID}`);
      const bar = document.querySelector(".titlebar") as HTMLElement;
      // The colour lies over the bar's sky and under its buttons, as tall as the bar.
      const colour = drawn(bar, "after");
      const ground = () => styleOf(colour, "background-color") || styleOf(colour, "background");
      const amber = styleOf(root, "--warn-soft");
      expect(ground()).toBe(amber);
      expect(styleOf(colour, "z-index")).toBe("-1");
      expect(styleOf(colour, "height")).toBe(styleOf(root, "--titlebar-h"));
      // It comes with the words, by the same motion, never before them.
      expect(styleOf(colour, "--animation")).toContain("reconnect-band-in");
      expect(styleOf(colour, "--animation")).toBe(styleOf(band() as Element, "--animation"));
      expect(seen(bar.querySelector("button") as Element)).toBe(true);
      // Nothing that covers the window covers it, and all of it starts under the bar.
      expect(styleOf(bar, "z-index")).toBe(styleOf(band() as Element, "z-index"));
      expect(styleOf(root, "--window-top")).toBe(styleOf(root, "--titlebar-h"));
      // The words lie over what drags the window: a press goes through them, never through the way out.
      expect(styleOf(band() as Element, "pointer-events")).toBe("none");
      expect(styleOf(band()?.querySelector("button") as Element, "pointer-events")).toBe("auto");

      await act(async () => sockets.last().open());
      // And leaves with them.
      expect(ground()).toBe(amber);
      expect(styleOf(colour, "--animation-name")).toBe("reconnect-band-out");
      expect(styleOf(band() as Element, "--animation-name")).toBe("reconnect-band-out");
      await wait(400);
      expect(band()).toBeNull();
      expect(ground()).not.toBe(amber);
    } finally {
      delete w.__agentesDesktop;
      delete w.__TAURI_INTERNALS__;
      delete root.dataset.desktop;
      unstyle();
    }
  },
);

test("back online: the band slides out over the page taking its room back, out of reach, and is gone", async () => {
  const unstyle = applyMoving(await appCss());
  const root = document.documentElement;
  try {
    const { sockets } = await down(`/org/${ORG_ID}/c/${ENG_ID}`);
    await act(async () => sockets.last().open());
    expect(root.style.getPropertyValue("--reconnect-room")).toBe("");
    expect(band()?.hasAttribute("inert")).toBe(true);
    expect(styleOf(band() as Element, "--animation-name")).toBe("reconnect-band-out");
    await wait(400);
    expect(band()).toBeNull();
    expect(root.hasAttribute("data-reconnecting")).toBe(false);
  } finally {
    unstyle();
  }
});

/** What shows of the band, by its parts, in a window of `width`: 7px a character, a 24px icon, 12 before the link. */
async function shownAt(width: () => number) {
  const proto = HTMLElement.prototype;
  const rect = proto.getBoundingClientRect;
  const client = Object.getOwnPropertyDescriptor(proto, "clientWidth") as PropertyDescriptor;
  const Observer = globalThis.ResizeObserver;
  const told: (() => void)[] = [];
  const hidden = (el: Element) => el.closest(".ac-visually-hidden") !== null;
  const parts = () => {
    const [text, out] = [...(band()?.children ?? [])] as [Element, Element];
    const words = [...(text.lastElementChild?.children ?? [])].filter((el) => !hidden(el));
    return { icon: !hidden(text), words: words.map((el) => el.textContent).join(""), out: out.textContent ?? "" };
  };
  Object.defineProperty(proto, "clientWidth", {
    ...client,
    get(this: HTMLElement) {
      return this === band() ? width() : client.get?.call(this);
    },
  });
  proto.getBoundingClientRect = function (this: HTMLElement) {
    if (!this.closest(".reconnect-band")) return rect.call(this);
    const { icon, words, out } = parts();
    const text = icon ? 24 + words.length * 7 + 12 : 0;
    return this.matches(".reconnect-band__out") ? box(text, 0, out.length * 7, 18) : box(0, 0, text, 18);
  };
  globalThis.ResizeObserver = class extends Observer {
    constructor(private readonly seen: ResizeObserverCallback) {
      super(seen);
    }
    // The band's alone: the rest of the page would measure a page with no layout.
    override observe(el: Element) {
      if (el.matches(".reconnect-band")) told.push(() => this.seen([], this));
    }
  };
  await down(`/org/${ORG_ID}/c/${ENG_ID}`);
  return {
    parts,
    resized: () => act(async () => told.forEach((tell) => void tell())),
    undo: () => {
      proto.getBoundingClientRect = rect;
      Object.defineProperty(proto, "clientWidth", client);
      globalThis.ResizeObserver = Observer;
    },
  };
}

test("too narrow for its line: the why goes first, then the words, then the icon, never the way out; all still read aloud", async () => {
  let width = 1000;
  const shown = await shownAt(() => width);
  const at = async (to: number) => {
    width = to;
    await shown.resized();
    return shown.parts();
  };
  try {
    expect(shown.parts()).toEqual({ icon: true, words: "Reconectando… Servidor sem resposta", out: "Tentar agora" });
    expect(await at(300)).toEqual({ icon: true, words: "Reconectando…", out: "Tentar agora" });
    expect(await at(150)).toEqual({ icon: true, words: "", out: "Tentar agora" });
    expect(await at(80)).toEqual({ icon: false, words: "", out: "Tentar agora" });
    expect(band()?.textContent).toBe("Reconectando… Servidor sem respostaTentar agora");
    // Other words in the same window: fitted again. Then the room is back.
    expect((await at(300)).words).toBe("Reconectando…");
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    width = 325;
    await wait(15_000);
    await act(async () => {});
    expect(shown.parts().words).toBe("Reconectando… Sem internet");
    expect((await at(1000)).words).toBe("Reconectando… Sem internet");
  } finally {
    shown.undo();
  }
});

test.each([
  ["mac", false],
  ["windows", true],
])(
  "the %s app: one line, each end keeping only its own buttons' room; in a call's floating window the bar's buttons give theirs",
  async (platform, buttons) => {
    const root = document.documentElement;
    root.dataset.desktop = platform;
    root.toggleAttribute("data-window-buttons", buttons);
    const unstyle = applyStyles(await appCss("desktop.css"));
    const call = document.createElement("div");
    call.className = "call-mini--float";
    const bar = document.createElement("header");
    bar.className = "titlebar";
    bar.innerHTML = '<nav class="titlebar__nav"></nav>';
    try {
      await down(`/org/${ORG_ID}/c/${ENG_ID}`);
      const strip = band() as Element;
      document.body.append(bar);
      const end = (name: string) => px(styleOf(strip, name));
      const nav = 3 * 32 + 2 * 8;
      expect(styleOf(strip, "white-space")).toBe("nowrap");
      const start = end("--start");
      expect(start).toBeGreaterThan(nav);
      if (buttons) expect(end("--end")).toBeGreaterThan(3 * 46);
      else expect(end("--end")).toBeLessThan(nav);
      expect(seen(bar.firstElementChild as Element)).toBe(true);
      document.body.append(call);
      expect(seen(bar.firstElementChild as Element)).toBe(false);
      expect(end("--start")).toBeLessThanOrEqual(start - nav);
    } finally {
      call.remove();
      bar.remove();
      delete root.dataset.desktop;
      root.removeAttribute("data-window-buttons");
      unstyle();
    }
  },
);

test("its way out stays in reach over a thread, and pressing it over a dialog leaves the dialog open", async () => {
  await down(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`);
  expect(document.querySelector(".thread-panel")).not.toBeNull();
  expect(band()?.closest("[inert]")).toBeNull();
  cleanup();
  jest.useRealTimers();

  await down(`/org/${ORG_ID}/c/${ENG_ID}`);
  await act(async () => void fireEvent.click(screen().getByRole("button", { name: "Convidar pessoas" })));
  await wait(500);
  expect(document.querySelector(".ac-dialog")).not.toBeNull();
  const out = band()?.querySelector("button") as HTMLElement;
  await act(async () => {
    fireEvent.pointerDown(out, { button: 0 });
    fireEvent.click(out);
  });
  await wait(500);
  expect(document.querySelector('.ac-dialog[data-state="open"]')).not.toBeNull();
});

test("the system's status bar over an installed app takes the band's colour while it shows", async () => {
  const unstyle = applyStyles(await appCss());
  const metas = () => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  const before = metas().length;
  try {
    const { sockets } = await down(`/org/${ORG_ID}/c/${ENG_ID}`);
    expect(metas()).toHaveLength(before + 1);
    expect(metas()[0]?.content).toBe(styleOf(document.documentElement, "--warn-soft"));
    await act(async () => sockets.last().open());
    expect(metas()).toHaveLength(before);
  } finally {
    unstyle();
  }
});

// 360 wide holds about 45 characters of the words and their action, a Chinese, Japanese or Korean one counting as two.
/** Longer ones whose line was measured at 360 in a browser: 334 of its 336px. */
const MEASURED: Partial<Record<string, number>> = { "pt-BR": 47 };
test.each(LOCALE_CODES)("%s: the cause and its way out are one line on a phone", async (code) => {
  const { reconnect: said } = (await loadStrings[code]()) as typeof ptBR;
  const wide = /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g;
  for (const line of [said.device + said.retry, said.server + said.retry, said.signedOut + said.signIn])
    expect(line.length + (line.match(wide)?.length ?? 0)).toBeLessThanOrEqual(MEASURED[code] ?? 45);
  // What is going on, then why: where the line has no room, the why goes first (`fitWords`).
  for (const line of [said.device, said.server]) expect(line).toMatch(/^[^…]+… [^…]+$/);
});

test("signed out while it was down: the band says so and offers Entrar", async () => {
  const api = createFakeApi(seedState());
  const { sockets } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await act(async () => sockets.last().open());
  api.account.me = async () => null;
  jest.useFakeTimers();
  await act(async () => sockets.last().drop());
  await wait(120_000);
  await act(async () => {});
  expect(band()?.textContent).toContain("Sua sessão terminou");
  expect(screen().getByRole("button", { name: "Entrar" })).not.toBeNull();
});

// The rule itself, shared by the web and the phone (`apps/mobile/src/features/shared/ReconnectPill.tsx`).
test("the cause: no internet on the device first, then signed out (nobody is), else the server", async () => {
  const me = async () => ({ id: "u1" });
  expect(await reconnectCause(true, me)).toBe("device");
  expect(await reconnectCause(false, async () => null)).toBe("signedOut");
  expect(await reconnectCause(false, me)).toBe("server");
  expect(
    await reconnectCause(false, async () => {
      throw new TypeError("Network request failed");
    }),
  ).toBe("server");
});

test("nothing for the first two minutes of a drop, then the cause, read again while it shows; gone once open", async () => {
  jest.useFakeTimers();
  let cause: "device" | "server" | "signedOut" = "server";
  let asked = 0;
  const check = async () => {
    asked++;
    return cause;
  };
  const view = renderHook(({ status }: { status: ConnectionStatus }) => useReconnectCause(status, check), {
    initialProps: { status: "open" as ConnectionStatus },
  });
  view.rerender({ status: "reconnecting" });
  await wait(RECONNECT_QUIET_MS - 1);
  expect(view.result.current.cause).toBeNull();
  expect(asked).toBe(0);
  await wait(1);
  expect(view.result.current.cause).toBe("server");
  cause = "device";
  await wait(15_000);
  expect(view.result.current.cause).toBe("device");
  view.rerender({ status: "open" });
  expect(view.result.current.cause).toBeNull();
  // A new drop starts its two quiet minutes over.
  view.rerender({ status: "reconnecting" });
  await wait(60_000);
  expect(view.result.current.cause).toBeNull();
});
