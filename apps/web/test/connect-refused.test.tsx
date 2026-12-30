import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { ConnectorDef, CustomConnectStart } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { setNavigateAway } from "@/lib/navigate";
import { rememberSignIn } from "@/lib/relay-retry";
import { openStore, pick, toastAction, toasts } from "./catalog";
import { CATALOG, createFakeApi, type FakeState, meWithRole, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/**
 * A service that lets in only apps it approved, and neither us nor an app on the person's computer: the dialog says
 * why and leads with the one way there is. No button there that can't work, and a way that failed says so.
 */

const META = "https://mcp.facebook.com/ads";
const OTHER = "https://mcp.warehouse-operations.example.com/mcp";
const COMPUTER = /pelo computador/;
const WHY = "só deixa entrar apps que aprovou, e o agentes.chat ainda não foi aprovado.";
const SAID = "invalid_client_metadata: Dynamic registration is not available for this client.";
const desktop = () => window as { __agentesDesktop?: unknown };

let left: string[] = [];
beforeEach(() => {
  left = [];
  setNavigateAway((url) => left.push(url));
});
afterEach(() => {
  cleanup();
  setNavigateAway(() => {});
  delete desktop().__agentesDesktop;
});

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const flow = () => screen().getAllByRole("dialog").at(-1) as HTMLElement;
const button = (name: string | RegExp) => within(flow()).getByRole("button", { name });
const noButton = (name: string | RegExp) => within(flow()).queryByRole("button", { name });
const press = async (name: string | RegExp) => {
  await click(button(name));
  await settle(3);
};
const calls = (state: FakeState, method: string) => state.calls.filter((c) => c.method === method);

const metaAds = (over: Partial<ConnectorDef> = {}): ConnectorDef => ({
  ...(CATALOG.connectors.find((d) => d.id === "linear") as ConnectorDef),
  id: "meta-ads",
  label: "Meta Ads",
  category: "marketing",
  description: "Meta (Facebook and Instagram) ad campaigns and results.",
  serverUrl: META,
  iconUrl: "/connectors/meta.svg",
  brandColor: "#0467DF",
  auth: ["oauth"],
  composioOffers: true,
  ...over,
});

const refused: CustomConnectStart = { status: "needs_key", reason: "not_approved", detail: SAID };

/** A self-hosted server that has Meta Ads by Meta's own server, which refuses us until the workspace has its app. */
async function world({ member = false, def = {} }: { member?: boolean; def?: Partial<ConnectorDef> } = {}) {
  const state = seedState({ connections: [] });
  if (member) meWithRole(state, []);
  const api = createFakeApi(state);
  api.connectors.catalog = async () => ({ ...CATALOG, connectors: [...CATALOG.connectors, metaAds(def)] });
  const asked: { viaComputer?: boolean }[] = [];
  const { connect, ownClient } = api.customConnectors;
  api.customConnectors.connect = async (orgId, input) => {
    if (input.apiKey) return connect(orgId, input);
    asked.push(input);
    const { client } = await ownClient(orgId, input.serverUrl);
    if (!client) return refused;
    const authorizeUrl = `https://auth.example.com/authorize?client_id=${client.clientId}&n=${asked.length}`;
    return { status: "oauth", authorizeUrl, ifRefused: "own_app" };
  };
  await renderApp(`/org/${ORG_ID}/settings/connectors`, { api });
  await settle(8);
  return { state, api, asked };
}
const connectMeta = async () => {
  await pick(await openStore(), "Meta Ads");
  await settle(6);
};
const byAddress = async (address: string) => {
  await click(within(await openStore()).getByRole("button", { name: "Conectar pelo endereço" }));
  await settle(2);
  await type(within(flow()).getByLabelText("Endereço do servidor MCP"), address);
  await press("Conectar");
};
const advanced = async () => {
  await click(within(flow()).getByText("Configurações avançadas"));
  await settle(2);
};
/** The open step's title, and the ticked ones. */
const steps = () => ({
  open: flow().querySelector(".dv-step:not([data-shut]) .dv-step__title")?.textContent,
  done: [...flow().querySelectorAll('.dv-step[data-state="done"] .dv-step__title')].map((x) => x.textContent),
});

describe("Meta Ads on a server of one's own", () => {
  test("who manages connectors gets the reason and three steps, never the computer, a key or the raw answer", async () => {
    const { asked, state } = await world();
    await connectMeta();
    expect(flow().textContent).toContain(`Meta Ads ${WHY} Crie um app seu lá, uma vez só para o workspace todo.`);
    expect(steps()).toEqual({ open: "Crie um app na Meta", done: [] });
    expect(within(flow()).getByRole("link", { name: "Abrir Meta for Developers" }).getAttribute("href")).toBe(
      "https://developers.facebook.com/apps",
    );
    expect(noButton(COMPUTER)).toBeNull();
    expect(flow().textContent).not.toContain("invalid_client_metadata");
    expect(noButton(/^Continuar no/)).toBeNull();

    await press("Pronto");
    expect(steps()).toEqual({ open: "Dê este endereço ao app", done: ["Crie um app na Meta (concluído)"] });
    expect(flow().textContent).toContain("https://chat.example.com/api/app/connectors/oauth/callback");
    // The focus follows the step: the button that opened it is gone.
    expect(document.activeElement?.textContent).toBe("Copiar");
    await press("Pronto");
    expect(steps().open).toBe("Cole o ID do app");
    const id = within(flow()).getByRole("textbox", { name: "Cole o ID do app" });
    expect(document.activeElement).toBe(id);
    // A finished step opens again from its title, and goes back to where the person was.
    await press("Dê este endereço ao app (concluído)");
    expect(steps().open).toBe("Dê este endereço ao app (concluído)");
    await press("Pronto");
    expect(steps().open).toBe("Cole o ID do app");

    await press("Continuar no Meta Ads");
    expect(flow().textContent).toContain("Cole o ID do app para continuar.");
    expect(calls(state, "customConnectors.setOwnClient")).toEqual([]);
    await type(within(flow()).getByRole("textbox", { name: "Cole o ID do app" }), " 1234567890 ");
    await press("Continuar no Meta Ads");
    await settle(4);
    expect(calls(state, "customConnectors.setOwnClient").map((c) => c.args[1])).toEqual([
      { serverUrl: META, clientId: "1234567890", clientSecret: undefined, scopes: "" },
    ]);
    expect(left).toEqual(["https://auth.example.com/authorize?client_id=1234567890&n=2"]);
    expect(asked.some((a) => a.viaComputer)).toBe(false);
  });

  test("while the workspace's app is read, or can't be, no button asks the service that just refused again", async () => {
    const { api, asked } = await world();
    let fail: (error: Error) => void = () => {};
    api.customConnectors.ownClient = () =>
      new Promise((_, reject) => {
        fail = reject;
      });
    api.customConnectors.connect = async (_orgId, input) => {
      asked.push(input);
      return refused;
    };
    await connectMeta();
    const foot = () => [...flow().querySelectorAll(".ac-dialog__foot button")].map((b) => b.textContent);
    expect(flow().textContent).toContain(WHY);
    expect(foot()).toEqual(["Cancelar"]);
    await act(async () => fail(new Error("unreachable")));
    await settle(3);
    expect(button("Tentar de novo")).toBeTruthy();
    expect(foot()).toEqual(["Cancelar"]);
    expect(asked).toHaveLength(1);
  });

  test("the advanced settings keep the rest: who it's for, the secret, the scopes, Composio, the server's words", async () => {
    const { state } = await world();
    await connectMeta();
    await advanced();
    // The steps stay where they were: nothing moves by opening these.
    expect(steps().open).toBe("Crie um app na Meta");
    expect(within(flow()).queryByRole("radiogroup", { name: "Como entrar" })).toBeNull();
    expect(within(flow()).queryByLabelText("Chave de API")).toBeNull();
    expect(noButton(COMPUTER)).toBeNull();
    expect(within(flow()).getByRole("radiogroup", { name: "Para quem" })).toBeTruthy();
    expect(flow().textContent).toContain("O Composio conecta Meta Ads sem criar app nenhum.");
    expect(flow().textContent).toContain(`O servidor respondeu: ${SAID}`);
    await type(within(flow()).getByLabelText("Chave secreta do cliente"), "fake-app-secret");
    await type(within(flow()).getByLabelText("Escopos"), "ads_read");
    // Someone who has the app already goes straight to its ID.
    await press("Cole o ID do app");
    await type(within(flow()).getByRole("textbox", { name: "Cole o ID do app" }), "1234567890");
    await press("Continuar no Meta Ads");
    expect(calls(state, "customConnectors.setOwnClient")[0]?.args[1]).toEqual({
      serverUrl: META,
      clientId: "1234567890",
      clientSecret: "[redacted]",
      scopes: "ads_read",
    });
  });

  test("a server with nothing to say of Composio (the Cloud, or one that has it) doesn't name it", async () => {
    await world({ def: { composioOffers: undefined } });
    await connectMeta();
    await advanced();
    expect(flow().textContent).not.toContain("Composio");
  });

  test("who doesn't manage connectors asks an admin for it, with nothing else to press", async () => {
    const { state } = await world({ member: true });
    await connectMeta();
    expect(flow().textContent).toContain(`Meta Ads ${WHY} Um admin pode conectar com um app do próprio workspace.`);
    expect(flow().querySelector(".dv-steps")).toBeNull();
    expect(flow().textContent).not.toMatch(/API|Composio|invalid_client_metadata|Configurações avançadas/);
    expect(noButton(COMPUTER)).toBeNull();
    await press("Pedir a um admin");
    expect(calls(state, "notifications.askAdmins").map((c) => c.args[1])).toEqual([
      { what: "connector", connector: "meta-ads" },
    ]);
    expect(toasts()).toEqual(["Pedido enviado a quem pode fazer isso."]);
  });

  test("in the desktop app the window stays: it says where the sign-in opened, what to check, and opens it again", async () => {
    desktop().__agentesDesktop = { version: "9.9.9" };
    await world();
    await connectMeta();
    await press("Cole o ID do app");
    await type(within(flow()).getByRole("textbox", { name: "Cole o ID do app" }), "1234567890");
    await press("Continuar no Meta Ads");
    await settle(4);
    expect(left).toHaveLength(1);
    expect(flow().textContent).toContain("Meta Ads abriu no seu navegador. Termine de entrar por lá.");
    expect(flow().textContent).toContain("Confira o endereço e o ID no seu app e abra de novo.");
    // A new sign-in, not the last one's page: that one may have been used or have expired.
    await press("Abrir de novo");
    expect(left).toHaveLength(2);
    expect(left[1]).not.toBe(left[0]);
    // The ID fixed, the main button saves it again.
    await type(within(flow()).getByRole("textbox", { name: "Cole o ID do app" }), "1234567891");
    expect(noButton("Abrir de novo")).toBeNull();
    await press("Continuar no Meta Ads");
    expect(left.at(-1)).toContain("client_id=1234567891");
  });

  test("in the desktop app, a secret typed after the first try goes with the next one", async () => {
    desktop().__agentesDesktop = { version: "9.9.9" };
    const { state } = await world();
    await byAddress(OTHER);
    await press("Cole o ID do cliente do app");
    await type(within(flow()).getByLabelText("ID do cliente"), "warehouse-app");
    await press("Conectar");
    await type(within(flow()).getByLabelText("Chave secreta do cliente"), "fake-app-secret");
    await press("Abrir de novo");
    expect(calls(state, "customConnectors.setOwnClient").map((c) => c.args[1])).toMatchObject([
      { clientSecret: undefined },
      { clientId: "warehouse-app", clientSecret: "[redacted]" },
    ]);
    expect(left).toHaveLength(2);
  });
});

describe("back from the service's page without connecting", () => {
  const gone = { serverUrl: META, name: "Meta Ads", defId: "meta-ads" };

  test("with the workspace's own app: check that app, at its steps, without leaving again", async () => {
    rememberSignIn({ ...gone, ifRefused: "own_app" });
    const { api, asked } = await world();
    await api.customConnectors.setOwnClient(ORG_ID, { serverUrl: META, clientId: "1234567890", scopes: "" });
    const said = "Meta Ads não conectou. Se a página mostrou um erro, confira o endereço e o ID no seu app de lá.";
    expect(toasts()).toEqual([`${said}Conferir o app`]);
    await toastAction("Conferir o app");
    await settle(6);
    expect(asked).toEqual([]);
    expect(left).toEqual([]);
    expect(flow().textContent).toContain(said);
    expect(steps()).toEqual({
      open: "Cole o ID do app",
      done: ["Crie um app na Meta (concluído)", "Dê este endereço ao app (concluído)"],
    });
    expect(within(flow()).getByRole("textbox", { name: "Cole o ID do app" })).toHaveProperty("value", "1234567890");
    expect(button("Continuar no Meta Ads")).toBeTruthy();
  });

  test.each([
    ["the workspace's own app, for who can't change it", "own_app" as const, true],
    ["a client with no way through the computer", undefined, false],
  ])("%s: only the same sign-in again", async (_, ifRefused, member) => {
    rememberSignIn({ ...gone, ...(ifRefused ? { ifRefused } : {}) });
    const { asked } = await world({ member });
    expect(toasts()).toEqual(["Meta Ads não conectou.Tentar de novo"]);
    await toastAction("Tentar de novo");
    await settle(6);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.viaComputer).toBeUndefined();
  });
});

describe("any other server by its address", () => {
  test("who manages connectors gets the steps in general words, and a key under the advanced settings", async () => {
    const { state } = await world();
    await byAddress(OTHER);
    expect(flow().textContent).toContain(`mcp.warehouse-operations.example.com ${WHY}`);
    expect(steps().open).toBe("Crie um app em mcp.warehouse-operations.example.com");
    expect(noButton(COMPUTER)).toBeNull();
    await advanced();
    const ways = within(within(flow()).getByRole("radiogroup", { name: "Como entrar" })).getAllByRole("radio");
    expect(ways.map((w) => w.textContent)).toEqual(["Chave de API", "App OAuth próprio"]);
    await press("Cole o ID do cliente do app");
    await type(within(flow()).getByLabelText("ID do cliente"), "warehouse-app");
    await type(within(flow()).getByLabelText("Chave secreta do cliente"), "fake-app-secret");
    // Its host can be longer than a button: the main one doesn't carry it.
    await press("Conectar");
    expect(calls(state, "customConnectors.setOwnClient")[0]?.args[1]).toMatchObject({
      serverUrl: OTHER,
      clientId: "warehouse-app",
      clientSecret: "[redacted]",
    });
  });

  test("anyone else asks an admin by the address, with a key as the quiet way", async () => {
    const { state } = await world({ member: true });
    await byAddress(OTHER);
    expect(within(flow()).queryByLabelText("Chave de API")).toBeNull();
    await press("Pedir a um admin");
    expect(calls(state, "notifications.askAdmins")[0]?.args[1]).toEqual({ what: "connector", connector: OTHER });
    await click(within(flow()).getByText("Conectar com uma chave de API"));
    await settle(2);
    expect(within(flow()).getByLabelText("Chave de API")).toBeTruthy();
    expect(button("Conectar")).toBeTruthy();
    // Another address is another server: nothing the last one answered stays.
    await type(within(flow()).getByLabelText("Endereço do servidor MCP"), "https://mcp.other.example.com/mcp");
    await settle(2);
    expect(flow().textContent).not.toContain(WHY);
    expect(noButton("Pedir a um admin")).toBeNull();
  });

  test("its request headers show with the key, the one way in that carries them", async () => {
    await world();
    await byAddress(OTHER);
    await advanced();
    expect(flow().textContent).not.toContain("Cabeçalhos da requisição");
    await click(within(flow()).getByRole("radio", { name: "Chave de API" }));
    await settle(2);
    expect(flow().textContent).toContain("Cabeçalhos da requisição");
  });

  test("anyone else whose sign-in through the computer didn't work is told so, then asks an admin", async () => {
    const { api } = await world({ member: true });
    api.customConnectors.connect = async () => ({
      status: "oauth",
      authorizeUrl: "https://auth.example.com/authorize",
      via: "computer",
      pendingId: "pending-member",
    });
    await byAddress(OTHER);
    await press("Conectar");
    await press("Não deu certo");
    expect(flow().textContent).toContain(
      "Entrar pelo seu computador não funcionou. Um admin pode conectar mcp.warehouse-operations.example.com com um app do próprio workspace.",
    );
    expect(button("Pedir a um admin")).toBeTruthy();
  });

  test("Meta's address typed by hand gets Meta's own steps", async () => {
    await world();
    await byAddress(META);
    expect(steps().open).toBe("Crie um app na Meta");
  });
});
