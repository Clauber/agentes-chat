import { afterEach, expect, jest, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { type ConnectionStatus, RECONNECT_QUIET_MS, reconnectCause, useReconnectCause } from "@agenteschat/client";
import type { ptBR } from "@agenteschat/i18n";
import { loadStrings } from "@agenteschat/i18n/load";
import { LOCALE_CODES } from "@agenteschat/i18n/locale";
import { applyStyles, px, styleOf } from "@agenteschat/ui/testing";
import { act, cleanup, renderHook } from "@testing-library/react";
import { appCss } from "./app-css";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen } from "./render";

afterEach(() => {
  cleanup();
  jest.useRealTimers();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const pill = () => document.querySelector(".reconnect-pill");

test("a dropped connection shows nothing for two minutes, then the pill with its cause and one way out; it leaves on reconnect", async () => {
  const api = createFakeApi(seedState());
  const { sockets } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await act(async () => sockets.last().open());
  jest.useFakeTimers();
  await act(async () => sockets.last().drop());
  await wait(119_000);
  expect(pill()).toBeNull();
  // The app's own screen stays: no offline page for a socket drop.
  expect(document.querySelector(".channel__messages")).not.toBeNull();
  await wait(1_000);
  await act(async () => {});
  expect(pill()?.textContent).toContain("Reconectando… Servidor sem resposta");
  expect(screen().getByRole("button", { name: "Tentar já" })).not.toBeNull();
  expect(pill()?.querySelectorAll("button")).toHaveLength(1);

  // No internet on this device: said as such, read again while it shows.
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await wait(15_000);
  await act(async () => {});
  expect(pill()?.textContent).toContain("Reconectando… Sem internet");

  // Back: gone by itself.
  await act(async () => sockets.last().open());
  expect(pill()).toBeNull();
});

test.each([390, 1280])(
  "%i wide: it is the page's top line, and the page and every sheet start under it",
  async (width) => {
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
  },
);

test("the action ends on its header's last icon, and a tablet's status bar counts in the line's room", async () => {
  const css = await appCss();
  let unstyle = applyStyles(css, { width: 390 });
  try {
    const { sockets } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(seedState()) });
    await act(async () => sockets.last().open());
    jest.useFakeTimers();
    await act(async () => sockets.last().drop());
    await wait(120_000);
    await act(async () => {});
    const chat = pill() as HTMLElement;
    // Out of the shell, as under the workspace's bar: happy-dom's `:has()` finds a conversation's header on every page.
    const line = document.body.appendChild(chat.cloneNode(true)) as HTMLElement;
    const side = (el: Element, end: "left" | "right") => px(styleOf(el, `padding-${end}`));
    expect(side(line, "left")).toBe(20);
    expect(side(line, "right")).toBe(20);
    expect(side(chat, "left")).toBe(20);
    expect(side(chat, "right")).toBe(14);
    // The room is the line's `clientHeight`, which holds its padding: a phone's headers clear the notch by themselves, a
    // wider window's page doesn't.
    const inset = () => styleOf(line, "padding-top").includes("safe-area-inset-top");
    expect(inset()).toBe(false);
    unstyle();
    unstyle = applyStyles(css, { width: 1024 });
    expect(inset()).toBe(true);
  } finally {
    document.querySelector("body > .reconnect-pill")?.remove();
    unstyle();
  }
});

// 360 wide holds about 45 characters of the words and their action, a Chinese, Japanese or Korean one counting as two.
test.each(LOCALE_CODES)("%s: the cause and its way out are one line on a phone", async (code) => {
  const { reconnect: said } = (await loadStrings[code]()) as typeof ptBR;
  const wide = /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g;
  for (const line of [said.device + said.retry, said.server + said.retry, said.signedOut + said.signIn])
    expect(line.length + (line.match(wide)?.length ?? 0)).toBeLessThanOrEqual(45);
});

test("signed out while it was down: the pill says so and offers Entrar", async () => {
  const api = createFakeApi(seedState());
  const { sockets } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await act(async () => sockets.last().open());
  api.account.me = async () => null;
  jest.useFakeTimers();
  await act(async () => sockets.last().drop());
  await wait(120_000);
  await act(async () => {});
  expect(pill()?.textContent).toContain("Sua sessão terminou");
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
